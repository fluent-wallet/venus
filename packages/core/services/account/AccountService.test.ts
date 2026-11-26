import 'reflect-metadata';
import { ChainRegistry } from '@core/chains';
import type { Database } from '@core/database';
import type { Account } from '@core/database/models/Account';
import type { Address } from '@core/database/models/Address';
import type { AssetRule } from '@core/database/models/AssetRule';
import type { Network } from '@core/database/models/Network';
import { VaultType } from '@core/database/models/Vault/VaultType';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import { HARDWARE_WALLET_TYPES } from '@core/hardware/bsim/constants';
import { HardwareWalletRegistry } from '@core/hardware/HardwareWalletRegistry';
import { type CoreEventMap, InMemoryEventBus } from '@core/modules/eventBus';
import { AddressService } from '@core/services/address';
import { createTestAccount, seedNetwork } from '@core/testUtils/fixtures';
import { createMockHardwareWallet, createPassthroughTestCryptoTool, DEFAULT_HEX_ADDRESS, MOCK_HARDWARE_PUBLIC_KEY, mockDatabase } from '@core/testUtils/mocks';
import { NetworkType } from '@core/types';
import type { CryptoTool } from '@core/types/crypto';
import { Container } from 'inversify';
import { HardwareWalletService, registerServices, VaultService } from '..';
import { AccountService } from './AccountService';

describe('AccountService', () => {
  let container: Container;
  let database: Database;
  let service: AccountService;
  let eventBus: InMemoryEventBus<CoreEventMap>;
  let network: Network | undefined;
  let assetRule: AssetRule | undefined;

  beforeEach(async () => {
    container = new Container({ defaultScope: 'Transient' });
    database = mockDatabase();
    eventBus = new InMemoryEventBus<CoreEventMap>();

    const seeded = await seedNetwork(database, { selected: true });
    network = seeded.network;
    assetRule = seeded.assetRule;

    container.bind<Database>(CORE_IDENTIFIERS.DB).toConstantValue(database);
    container.bind(CORE_IDENTIFIERS.EVENT_BUS).toConstantValue(eventBus);
    container.bind<CryptoTool>(CORE_IDENTIFIERS.CRYPTO_TOOL).toConstantValue(createPassthroughTestCryptoTool());
    container.bind(CORE_IDENTIFIERS.AUTH).toConstantValue({ getPassword: async () => 'test-password' } as any);
    container.bind(HardwareWalletService).toConstantValue({
      listBsimAccounts: jest.fn(async () => []),
    } as unknown as HardwareWalletService);

    container.bind(ChainRegistry).toSelf();
    container.bind(AddressService).toSelf();
    container.bind(AccountService).toSelf();
    service = container.get(AccountService);
  });

  afterEach(() => {
    container.unbindAll();
    network = undefined;
    assetRule = undefined;
  });

  it('retrieves the currently selected account', async () => {
    await expect(service.getCurrentAccount()).resolves.toBeNull();

    const { account: created } = await createTestAccount(database, {
      nickname: 'Primary',
      selected: true,
      network,
      assetRule,
    });

    const account = await service.getCurrentAccount();

    expect(account).not.toBeNull();
    expect(account?.id).toBe(created.id);
    expect(account?.nickname).toBe('Primary');
    expect(account).not.toHaveProperty('address');
    expect(account).not.toHaveProperty('currentAddressId');
    expect(account?.isHardwareWallet).toBe(false);
    expect(account?.accountGroupId).toBe(created.accountGroup.id);
    expect(account?.index).toBe(created.index);
    expect(account?.vaultType).toBe(VaultType.HierarchicalDeterministic);
    expect(account?.balance).toBe('0');
    expect(account?.formattedBalance).toBe('0.00');
    expect(account?.selected).toBe(true);

    await database.write(() =>
      network!.update((record) => {
        record.selected = false;
      }),
    );

    await expect(service.getAccountById(created.id)).resolves.toEqual(account);
  });

  it('serializes account switches and emits each committed selection once', async () => {
    const { account: first } = await createTestAccount(database, {
      nickname: 'First',
      selected: true,
      network,
      assetRule,
    });
    const { account: second } = await createTestAccount(database, {
      nickname: 'Second',
      selected: false,
      network,
      assetRule,
    });

    const { account: third } = await createTestAccount(database, { nickname: 'Third', selected: false, network, assetRule });
    const events: CoreEventMap['account/current-changed'][] = [];
    eventBus.on('account/current-changed', (payload) => {
      events.push(payload);
    });

    await Promise.all([service.switchAccount(second.id), service.switchAccount(third.id), service.switchAccount(third.id)]);

    const firstRecord = await database.get<Account>(TableName.Account).find(first.id);
    const secondRecord = await database.get<Account>(TableName.Account).find(second.id);

    expect(firstRecord.selected).toBe(false);
    expect(secondRecord.selected).toBe(false);
    expect(third.selected).toBe(true);
    expect(events.map(({ account }) => [account.id, account.selected])).toEqual([
      [second.id, true],
      [third.id, true],
    ]);
  });

  it('finds account by id or returns null', async () => {
    const { account } = await createTestAccount(database, { network, assetRule });
    const found = await service.getAccountById(account.id);
    expect(found?.id).toBe(account.id);

    const missing = await service.getAccountById('non-existent');
    expect(missing).toBeNull();
  });

  it('lists accounts with optional hidden filter', async () => {
    await createTestAccount(database, { nickname: 'Visible', hidden: false, network, assetRule });
    await createTestAccount(database, { nickname: 'Hidden', hidden: true, network, assetRule });

    const visibleOnly = await service.listAccounts();
    expect(visibleOnly).toHaveLength(1);
    expect(visibleOnly[0].nickname).toBe('Visible');

    const includeHidden = await service.listAccounts({ includeHidden: true });
    expect(includeHidden).toHaveLength(2);
  });

  it('retrieves group accounts in order with visibility filtering and missing addresses', async () => {
    const { accountGroup } = await createTestAccount(database, { nickname: 'GroupMember', index: 2, network, assetRule });
    await database.write(async () => {
      for (const [index, nickname, hidden] of [
        [0, 'Earlier', false],
        [1, 'Hidden', true],
      ] as const) {
        await database.get<Account>(TableName.Account).create((record) => {
          record.nickname = nickname;
          record.index = index;
          record.hidden = hidden;
          record.selected = false;
          record.accountGroup.set(accountGroup);
        });
      }
    });
    await createTestAccount(database, { nickname: 'OtherGroup', network, assetRule });

    const result = await service.getAccountsByGroup(accountGroup.id);
    expect(result.map((account) => account.nickname)).toEqual(['Earlier', 'GroupMember']);
    expect(result.every((account) => !('address' in account) && !('currentAddressId' in account))).toBe(true);

    const includeHidden = await service.getAccountsByGroup(accountGroup.id, { includeHidden: true });
    expect(includeHidden.map((account) => account.nickname)).toEqual(['Earlier', 'Hidden', 'GroupMember']);
  });

  it('updates account nickname with trimming', async () => {
    const { account } = await createTestAccount(database, { nickname: 'Old', network, assetRule });

    const updated = await service.updateAccountNickName(account.id, '  NewName  ');
    expect(updated.nickname).toBe('NewName');

    const record = await database.get<Account>(TableName.Account).find(account.id);
    expect(record.nickname).toBe('NewName');
  });

  it('toggles account hidden flag when group still has visible accounts', async () => {
    const { account, accountGroup } = await createTestAccount(database, { hidden: false, network, assetRule });

    await database.write(async () => {
      await database.get<Account>(TableName.Account).create((record) => {
        record.nickname = 'Sibling';
        record.index = account.index + 1;
        record.hidden = false;
        record.selected = false;
        record.accountGroup.set(accountGroup);
      });
    });

    const updated = await service.setAccountHidden(account.id, true);
    expect(updated.hidden).toBe(true);

    const record = await database.get<Account>(TableName.Account).find(account.id);
    expect(record.hidden).toBe(true);
  });

  it('rejects hiding accounts that are not part of a grouped vault', async () => {
    const { account } = await createTestAccount(database, {
      hidden: false,
      selected: false,
      network,
      assetRule,
      vaultType: VaultType.PrivateKey,
    });

    await expect(service.setAccountHidden(account.id, true)).rejects.toThrow('Accounts that are not part of a Group cannot be hidden.');
    await expect(service.batchSetVisibility([{ accountId: account.id, hidden: true }])).rejects.toThrow(
      'Accounts that are not part of a Group cannot be hidden.',
    );
  });

  it('batch updates account visibility', async () => {
    await expect(service.batchSetVisibility([])).resolves.toEqual([]);

    const first = await createTestAccount(database, { nickname: 'A', hidden: false, network, assetRule });

    let secondAccount!: Account;
    await database.write(async () => {
      secondAccount = await database.get<Account>(TableName.Account).create((record) => {
        record.nickname = 'B';
        record.index = first.account.index + 1;
        record.hidden = true;
        record.selected = false;
        record.accountGroup.set(first.accountGroup);
      });
    });

    const result = await service.batchSetVisibility([
      { accountId: first.account.id, hidden: true },
      { accountId: secondAccount.id, hidden: false },
    ]);

    expect(result).toHaveLength(2);

    const firstRecord = await database.get<Account>(TableName.Account).find(first.account.id);
    const secondRecord = await database.get<Account>(TableName.Account).find(secondAccount.id);
    expect(firstRecord.hidden).toBe(true);
    expect(secondRecord.hidden).toBe(false);
  });

  it('keeps a visible account across single, batch and concurrent changes', async () => {
    const { account, accountGroup } = await createTestAccount(database, { hidden: false, network, assetRule });
    await expect(service.setAccountHidden(account.id, true)).rejects.toThrow('Keep at least one account.');
    await expect(service.batchSetVisibility([{ accountId: account.id, hidden: true }])).rejects.toThrow('Keep at least one account.');

    const sibling = await database.write(() =>
      database.get<Account>(TableName.Account).create((record) => {
        record.nickname = 'Sibling';
        record.index = account.index + 1;
        record.hidden = false;
        record.selected = false;
        record.accountGroup.set(accountGroup);
      }),
    );

    const results = await Promise.allSettled([
      service.batchSetVisibility([{ accountId: account.id, hidden: true }]),
      service.batchSetVisibility([{ accountId: sibling.id, hidden: true }]),
    ]);

    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
    expect(await accountGroup.visibleAccounts.fetchCount()).toBe(1);
  });
});

describe('AccountService hardware accounts', () => {
  let container: Container;
  let database: Database;

  beforeEach(async () => {
    container = new Container({ defaultScope: 'Singleton' });
    database = mockDatabase();

    container.bind<Database>(CORE_IDENTIFIERS.DB).toConstantValue(database);
    container.bind(CORE_IDENTIFIERS.CRYPTO_TOOL).toConstantValue(createPassthroughTestCryptoTool());
    container.bind(CORE_IDENTIFIERS.AUTH).toConstantValue({ getPassword: async () => 'test-password' } as any);

    registerServices(container);

    await seedNetwork(database, { selected: true, chainRegistry: container.get(ChainRegistry) });
  });

  afterEach(() => {
    container.unbindAll();
  });

  it('imports existing BSIM accounts without generating device keys or changing selection', async () => {
    const vaultService = container.get(VaultService);
    const accountService = container.get(AccountService);
    const hardwareRegistry = container.get(HardwareWalletRegistry);

    const adapter = createMockHardwareWallet();

    const deviceAccounts = Array.from({ length: 4 }, (_, index) => ({
      index,
      chainType: NetworkType.Ethereum,
      address: DEFAULT_HEX_ADDRESS,
      publicKey: MOCK_HARDWARE_PUBLIC_KEY,
      derivationPath: `m/44'/60'/0'/0/${index + 2}`,
    }));

    adapter.listAccounts.mockResolvedValue(deviceAccounts);

    hardwareRegistry.register(HARDWARE_WALLET_TYPES.BSIM, 'mock-device', adapter);

    const vault = await vaultService.createBSIMVault({
      accounts: [{ index: 0, publicKey: MOCK_HARDWARE_PUBLIC_KEY, derivationPath: "m/44'/60'/0'/0/2" }],
      hardwareDeviceId: 'mock-device',
    });

    await accountService.importBsimAccounts({ accountGroupId: vault.accountGroupId, indexes: [2] });

    const [imported, repeated] = await Promise.all([
      accountService.importBsimAccounts({ accountGroupId: vault.accountGroupId, indexes: [0, 1, 2] }),
      accountService.importBsimAccounts({ accountGroupId: vault.accountGroupId, indexes: [0, 1, 2] }),
    ]);

    expect(imported.map((account) => account.index)).toEqual([0, 1, 2]);
    expect(repeated.map((account) => account.id)).toEqual(imported.map((account) => account.id));
    expect(await database.get<Address>(TableName.Address).query().fetchCount()).toBe(3);
    const existing = await accountService.importBsimAccounts({ accountGroupId: vault.accountGroupId, indexes: [2, 0, 1] });
    expect(existing.map((account) => account.id)).toEqual(imported.map((account) => account.id));

    const [network] = await database.get<Network>(TableName.Network).query().fetch();
    const previewParams = { accountGroupId: vault.accountGroupId, caip2ChainId: network.caip2ChainId };
    const connectCount = adapter.connect.mock.calls.length;

    const previews = await accountService.listBsimAccounts(previewParams);
    const preview = previews[3];

    expect(previews.map((item) => item.index)).toEqual([0, 1, 2, 3]);
    expect(adapter.connect).toHaveBeenCalledTimes(connectCount + 1);
    expect(preview.derivationPath).toBe("m/44'/60'/0'/0/5");
    expect(await database.get<Account>(TableName.Account).query().fetchCount()).toBe(3);

    await expect(accountService.importBsimAccounts({ accountGroupId: vault.accountGroupId, indexes: [3, 4] })).rejects.toThrow(
      'BSIM account 4 does not exist on the device.',
    );
    expect(await database.get<Account>(TableName.Account).query().fetchCount()).toBe(3);

    adapter.listAccounts.mockRejectedValueOnce(new Error('Device unavailable.'));

    await expect(accountService.applyGroupVisibleIndexes({ accountGroupId: vault.accountGroupId, visibleIndexes: [0, 3] })).rejects.toThrow(
      'Device unavailable.',
    );
    expect((await database.get<Account>(TableName.Account).query().fetch()).every((account) => !account.hidden)).toBe(true);

    const visible = await accountService.applyGroupVisibleIndexes({ accountGroupId: vault.accountGroupId, visibleIndexes: [0, 3] });
    const [savedAddress] = await container.get(AddressService).getAddressesByAccountAndChain({ accountId: visible[1].id, caip2ChainId: network.caip2ChainId });
    const savedRecord = await database.get<Address>(TableName.Address).find(savedAddress.addressId);

    expect(visible.map((account) => account.index)).toEqual([0, 3]);
    expect(savedAddress.address).toBe(preview.address);
    expect(savedRecord.derivationPath).toBe(preview.derivationPath);

    const all = await database.get<Account>(TableName.Account).query().fetch();

    const selectedCount = all.filter((account) => account.selected).length;
    expect(selectedCount).toBe(1);

    const newOnes = all.filter((account) => account.index > 0);
    expect(newOnes.every((account) => account.selected === false)).toBe(true);
    expect(newOnes.sort((a, b) => a.index - b.index).map((account) => account.nickname)).toEqual(['Account - 2', 'Account - 3', 'Account - 4']);
    for (const account of newOnes) {
      const addresses = await account.addresses.fetch();
      expect(addresses.map((address) => address.derivationPath)).toEqual([`m/44'/60'/0'/0/${account.index + 2}`]);
    }

    expect(adapter.deriveAccount).not.toHaveBeenCalled();
  });
});
