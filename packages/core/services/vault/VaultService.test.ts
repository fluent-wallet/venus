import 'reflect-metadata';
import { ChainRegistry } from '@core/chains';
import type { Database } from '@core/database';
import type { AccountGroup } from '@core/database/models/AccountGroup';
import type { Address } from '@core/database/models/Address';
import type { AddressBook } from '@core/database/models/AddressBook';
import { AddressType } from '@core/database/models/AddressBook';
import { findNetworkByCaip2ChainId } from '@core/database/models/Network/find';
import type { Signature } from '@core/database/models/Signature';
import { SignType } from '@core/database/models/Signature/type';
import type { Tx } from '@core/database/models/Tx';
import { TxSource, TxStatus } from '@core/database/models/Tx/type';
import type { TxExtra } from '@core/database/models/TxExtra';
import type { TxPayload } from '@core/database/models/TxPayload';
import { VaultType } from '@core/database/models/Vault/VaultType';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import { createTestAccount, seedNetwork } from '@core/testUtils/fixtures';
import { createStrictTestCryptoTool, MOCK_HARDWARE_PUBLIC_KEY, mockDatabase } from '@core/testUtils/mocks';
import type { CryptoTool } from '@core/types/crypto';
import { DEFAULT_CFX_HDPATH, Networks } from '@core/utils/consts';
import { getNthAccountOfHDKey } from '@core/utils/hdkey';
import { Container } from 'inversify';
import { AddressService } from '../address/AddressService';
import { AccountPermissionService } from '../connection/AccountPermissionService';
import { SiteConnectionService } from '../connection/SiteConnectionService';
import { HardwareWalletService } from '../hardware/HardwareWalletService';
import { NetworkService } from '../network/NetworkService';
import { VaultService } from './VaultService';

const TEST_PASSWORD = 'test-password';
const FIXED_MNEMONIC = 'test test test test test test test test test test test junk';

describe('VaultService', () => {
  let container: Container;
  let database: Database;
  let service: VaultService;
  let hardwareWalletService: { connectAndList: jest.Mock };

  beforeEach(() => {
    container = new Container({ defaultScope: 'Transient' });
    database = mockDatabase();

    container.bind(CORE_IDENTIFIERS.DB).toConstantValue(database);
    container.bind<CryptoTool>(CORE_IDENTIFIERS.CRYPTO_TOOL).toConstantValue(createStrictTestCryptoTool());
    hardwareWalletService = {
      connectAndList: jest.fn(async () => {
        throw new Error('connectAndList should not be called in this test.');
      }),
    };
    container.bind(HardwareWalletService).toConstantValue(hardwareWalletService as unknown as HardwareWalletService);
    container.bind(ChainRegistry).toSelf().inSingletonScope();
    container.bind(AddressService).toSelf();
    container.bind(AccountPermissionService).toSelf();
    container.bind(NetworkService).toSelf();
    container.bind(SiteConnectionService).toSelf();
    container.bind(VaultService).toSelf();

    service = container.get(VaultService);
  });

  afterEach(() => {
    container.unbindAll();
  });

  const fetchFirstAddress = async () => {
    const records = await database.get<Address>(TableName.Address).query().fetch();
    if (!records[0]) {
      throw new Error('No address found');
    }
    return records[0];
  };

  const fetchFirstAddressByGroup = async (accountGroupId: string) => {
    const group = await database.get<AccountGroup>(TableName.AccountGroup).find(accountGroupId);
    const accounts = await group.accounts.fetch();
    const firstAccount = accounts[0];
    if (!firstAccount) {
      throw new Error('No account found');
    }
    const addresses = await firstAccount.addresses.fetch();
    if (!addresses[0]) {
      throw new Error('No address found');
    }
    return addresses[0];
  };

  it('creates HD vault and handles mnemonic/private key', async () => {
    await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), selected: true });
    for (const definitionKey of Object.keys(Networks) as Array<keyof typeof Networks>) {
      if (definitionKey !== 'Conflux Testnet') await seedNetwork(database, { definitionKey, selected: false, chainRegistry: container.get(ChainRegistry) });
    }

    // Create vault
    const vault = await service.createHDVault({ mnemonic: FIXED_MNEMONIC, password: TEST_PASSWORD });
    expect(vault.type).toBe(VaultType.HierarchicalDeterministic);
    expect(vault.isBackup).toBe(true);

    // Get mnemonic
    const mnemonic = await service.getMnemonic(vault.id, TEST_PASSWORD);
    expect(mnemonic).toBe(FIXED_MNEMONIC);

    // Derive private key
    const address = await fetchFirstAddress();
    const network = (await findNetworkByCaip2ChainId(database, address.caip2ChainId))!;

    const expected = await getNthAccountOfHDKey({
      mnemonic: FIXED_MNEMONIC,
      hdPath: DEFAULT_CFX_HDPATH,
      nth: 0,
    });

    const privateKey = await service.getPrivateKey(vault.id, address.id, TEST_PASSWORD);
    expect(privateKey).toBe(expected.privateKey);
    expect(address).toMatchObject({ caip2ChainId: network.caip2ChainId, derivationPath: expected.derivationPath });
    const addresses = await database.get<Address>(TableName.Address).query().fetch();
    expect(addresses).toHaveLength(6);
    const evmAddresses = addresses.filter((address) => address.caip2ChainId.startsWith('eip155:'));
    expect(new Set(evmAddresses.map((address) => address.address)).size).toBe(1);
    expect(new Set(evmAddresses.map((address) => address.derivationPath))).toEqual(new Set(["m/44'/60'/0'/0/0"]));
    expect(addresses.find((address) => address.caip2ChainId === 'conflux:cfx')?.address.startsWith('cfx:')).toBe(true);
    expect(addresses.find((address) => address.caip2ChainId === 'conflux:cfxtest')?.address.startsWith('cfxtest:')).toBe(true);
  });

  it('handles PrivateKey vault', async () => {
    await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), selected: true });
    const privateKey = '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const vault = await service.createPrivateKeyVault({
      privateKey,
      password: TEST_PASSWORD,
    });

    const address = await fetchFirstAddress();
    const decrypted = await service.getPrivateKey(vault.id, address.id, TEST_PASSWORD);
    expect(decrypted).toBe(privateKey);
    expect(address.derivationPath).toBeNull();
  });

  it('validates vault operations', async () => {
    // No networks configured
    await expect(service.createHDVault({ mnemonic: FIXED_MNEMONIC, password: TEST_PASSWORD })).rejects.toThrow('No networks configured');

    // Setup network for remaining tests
    await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), selected: true });
    const hdVault = await service.createHDVault({ mnemonic: FIXED_MNEMONIC, password: TEST_PASSWORD });

    // Wrong password
    await expect(service.getMnemonic(hdVault.id, 'wrong-password')).rejects.toThrow('Invalid password');

    // Non-HD vault mnemonic access
    const privateKeyVault = await service.createPrivateKeyVault({
      privateKey: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      password: TEST_PASSWORD,
    });
    await expect(service.getMnemonic(privateKeyVault.id, TEST_PASSWORD)).rejects.toThrow('only available for HD vaults');

    // Cross-vault private key access
    const otherPkVault = await service.createPrivateKeyVault({
      privateKey: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      password: TEST_PASSWORD,
    });
    const otherPkAddress = await fetchFirstAddressByGroup(otherPkVault.accountGroupId);
    await expect(service.getPrivateKey(hdVault.id, otherPkAddress.id, TEST_PASSWORD)).rejects.toThrow('does not belong to the provided vault');

    // Hardware wallet private key export
    const bsimVault = await service.createBSIMVault({
      accounts: [{ index: 0, publicKey: MOCK_HARDWARE_PUBLIC_KEY, derivationPath: "m/44'/60'/0'/0/2" }],
    });
    const bsimAddress = await fetchFirstAddressByGroup(bsimVault.accountGroupId);
    await expect(service.getPrivateKey(bsimVault.id, bsimAddress.id, TEST_PASSWORD)).rejects.toThrow(/does not expose a private key/i);
  });
  it('handles vault and account naming', async () => {
    await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), selected: true });

    const [vault1, vault2] = await Promise.all([
      service.createHDVault({ mnemonic: FIXED_MNEMONIC, password: TEST_PASSWORD }),
      service.createHDVault({ mnemonic: FIXED_MNEMONIC, password: TEST_PASSWORD, accountNickname: 'My Custom Account' }),
    ]);
    const group1 = await database.get<AccountGroup>(TableName.AccountGroup).find(vault1.accountGroupId);
    const accounts1 = await group1.accounts.fetch();

    expect(group1.nickname).toBe('Seed Phrase - 1');
    expect(accounts1[0].nickname).toBe('Account - 1');
    expect(accounts1[0].selected).toBe(true);

    const group2 = await database.get<AccountGroup>(TableName.AccountGroup).find(vault2.accountGroupId);
    const accounts2 = await group2.accounts.fetch();

    expect(group2.nickname).toBe('Seed Phrase - 2');
    expect(accounts2[0].nickname).toBe('My Custom Account');
    expect(accounts2[0].selected).toBe(false);
  });

  it('creates BSIM vault with multiple accounts', async () => {
    await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), selected: true });

    const accountsInput = [
      { index: 0, publicKey: MOCK_HARDWARE_PUBLIC_KEY, derivationPath: "m/44'/60'/0'/0/2" },
      { index: 5, publicKey: MOCK_HARDWARE_PUBLIC_KEY, derivationPath: "m/44'/60'/0'/0/7" },
    ];

    const vault = await service.createBSIMVault({ accounts: accountsInput, hardwareDeviceId: 'icc-123' });
    expect(vault.type).toBe(VaultType.BSIM);
    expect(vault.hardwareDeviceId).toBe('icc-123');
    const group = await database.get<AccountGroup>(TableName.AccountGroup).find(vault.accountGroupId);
    const accounts = await group.accounts.fetch();
    const sorted = [...accounts].sort((a, b) => a.index - b.index);

    expect(sorted).toHaveLength(2);
    expect(sorted[0].nickname).toBe('Account - 1');
    expect(sorted[0].index).toBe(0);
    expect(sorted[1].nickname).toBe('Account - 6');
    expect(sorted[1].index).toBe(5);
    expect(sorted[0].selected).toBe(true);
    expect(sorted[1].selected).toBe(false);

    const firstAddress = await fetchFirstAddress();
    await expect(service.getPrivateKey(vault.id, firstAddress.id, TEST_PASSWORD)).rejects.toThrow(/does not expose/i);
  });

  it('imports only the first BSIM account when accounts are omitted', async () => {
    await expect(service.createBSIMVault({ accounts: [] })).rejects.toThrow('BSIM vault requires at least one account.');

    await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), selected: true });

    hardwareWalletService.connectAndList.mockResolvedValue({
      accounts: [
        { index: 5, address: '0x763d0F4D817e65ec6ac7224AeA281F1282Edc3B7', publicKey: MOCK_HARDWARE_PUBLIC_KEY, derivationPath: "m/44'/60'/0'/0/9" },
        { index: 0, address: '0x50bb3047BA3E60Ca750728de9F737085F2Ac2aCD', publicKey: MOCK_HARDWARE_PUBLIC_KEY, derivationPath: "m/44'/60'/0'/0/2" },
      ],
      deviceId: 'icc-xyz',
    });

    const vault = await service.createBSIMVault({ connectOptions: { deviceIdentifier: 'ignored-for-apdu' } });
    const group = await database.get<AccountGroup>(TableName.AccountGroup).find(vault.accountGroupId);
    const accounts = await group.accounts.fetch();

    expect(hardwareWalletService.connectAndList).toHaveBeenCalledTimes(1);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.index).toBe(0);
    expect(accounts[0]?.selected).toBe(true);
    const address = await fetchFirstAddressByGroup(vault.accountGroupId);
    expect(address.derivationPath).toBe("m/44'/60'/0'/0/2");
  });

  it('creates PublicAddress vault and blocks private key export', async () => {
    await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), definitionKey: 'Ethereum Mainnet', selected: true });
    await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), definitionKey: 'Conflux Testnet', selected: false });

    const watchAddress = '0x50bb3047BA3E60Ca750728de9F737085F2Ac2aCD';
    const vault = await service.createPublicAddressVault({ caip2ChainId: 'eip155:1', address: watchAddress });

    expect(vault.type).toBe(VaultType.PublicAddress);
    const group = await database.get<AccountGroup>(TableName.AccountGroup).find(vault.accountGroupId);
    const accounts = await group.accounts.fetch();
    expect(accounts[0]?.nickname).toBe('Watch Account - 1');

    const address = await fetchFirstAddress();
    expect(address).toMatchObject({ caip2ChainId: 'eip155:1', address: watchAddress, derivationPath: null });
    expect(await database.get<Address>(TableName.Address).query().fetchCount()).toBe(1);
    await expect(service.getPrivateKey(vault.id, address.id, TEST_PASSWORD)).rejects.toThrow(/does not expose/i);
  });

  it('clears site networks only when the last authorized account is removed', async () => {
    const seed = await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), definitionKey: 'Conflux eSpace' });
    const first = await createTestAccount(database, seed);
    const second = await createTestAccount(database, { ...seed, selected: false, address: '0x0000000000000000000000000000000000000002' });
    const sites = container.get(SiteConnectionService);
    const origin = 'https://example.com';
    const { caip2ChainId, networkType } = seed.network;
    await sites.approveConnection({
      origin,
      networkType,
      accounts: [first, second].map(({ account, address }) => ({ accountId: account.id, addressId: address.id })),
      caip2ChainIds: [caip2ChainId],
      selectedAddressId: first.address.id,
      selectedCaip2ChainId: caip2ChainId,
    });

    await service.deleteVault(first.vault.id);
    await expect(sites.getDisplayedConnection(origin)).resolves.toMatchObject({ accountId: null, address: null });
    await expect(sites.getAuthorizedAddresses(origin, caip2ChainId)).resolves.toMatchObject([{ accountId: second.account.id }]);

    await service.deleteVault(second.vault.id);
    for (const table of [TableName.SiteConnection, TableName.SiteNetwork, TableName.SiteChainPermission]) {
      await expect(database.get(table).query().fetchCount()).resolves.toBe(0);
    }
  });

  it('deletes vaults with related account records in a single batch', async () => {
    const { network } = await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), definitionKey: 'Ethereum Mainnet', selected: true });

    const vault = await service.createPublicAddressVault({ caip2ChainId: network.caip2ChainId, address: '0x50bb3047BA3E60Ca750728de9F737085F2Ac2aCD' });
    const address = await fetchFirstAddressByGroup(vault.accountGroupId);
    const grant = { accountId: address.account.id, addressId: address.id, address: address.address, caip2ChainId: address.caip2ChainId };
    await container.get(AccountPermissionService).grant('wc:deleted-account-session', [grant], network.networkType);

    await database.write(async () => {
      const txPayload = await database.get<TxPayload>(TableName.TxPayload).create((record) => {
        record.type = 'legacy';
        record.accessList = null;
        record.maxFeePerGas = null;
        record.maxPriorityFeePerGas = null;
        record.from = address.address;
        record.to = '0x0000000000000000000000000000000000000001';
        record.gasPrice = '1';
        record.gasLimit = '21000';
        record.storageLimit = null;
        record.data = '0x';
        record.value = '1';
        record.nonce = 0;
        record.chainId = network.chainId;
        record.epochHeight = null;
      });

      const txExtra = await database.get<TxExtra>(TableName.TxExtra).create((record) => {
        record.ok = true;
        record.contractCreation = false;
        record.simple = true;
        record.sendAction = null;
        record.contractInteraction = false;
        record.token20 = false;
        record.tokenNft = false;
        record.address = address.address;
        record.method = 'transfer';
      });

      const tx = await database.get<Tx>(TableName.Tx).create((record) => {
        record.raw = null;
        record.hash = '0xhash';
        record.status = TxStatus.PENDING;
        record.executedStatus = null;
        record.receipt = null;
        record.executedAt = null;
        record.errorType = null;
        record.err = null;
        record.sendAt = new Date();
        record.resendAt = null;
        record.resendCount = 0;
        record.pollingCount = 0;
        record.confirmedNumber = 0;
        record.isTempReplacedByInner = false;
        record.source = TxSource.SELF;
        record.method = 'transfer';
        record.address.set(address);
        record.txExtra.set(txExtra);
        record.txPayload.set(txPayload);
      });

      await database.get<Signature>(TableName.Signature).create((record) => {
        record.signType = SignType.TX;
        record.message = '0x';
        record.dapp = { origin: 'https://example.com', name: 'Example', icon: null };
        record.address.set(address);
        record.tx.set(tx);
      });

      await database.get<AddressBook>(TableName.AddressBook).create((record) => {
        record.name = 'Friend';
        record.addressValue = '0x0000000000000000000000000000000000000002';
        record.type = AddressType.EOA;
        record.account.set(address);
        record.network.set(network);
      });
    });

    await expect(service.deleteVault(vault.id)).resolves.toBeUndefined();

    await expect(database.get(TableName.Vault).find(vault.id)).rejects.toThrow();
    await expect(database.get(TableName.AccountGroup).find(vault.accountGroupId)).rejects.toThrow();
    await expect(database.get(TableName.Account).query().fetch()).resolves.toHaveLength(0);
    await expect(database.get(TableName.Address).query().fetch()).resolves.toHaveLength(0);
    await expect(database.get(TableName.DappAccountPermission).query().fetch()).resolves.toHaveLength(0);
    await expect(database.get(TableName.Tx).query().fetch()).resolves.toHaveLength(0);
    await expect(database.get(TableName.TxPayload).query().fetch()).resolves.toHaveLength(0);
    await expect(database.get(TableName.TxExtra).query().fetch()).resolves.toHaveLength(0);
    await expect(database.get(TableName.Signature).query().fetch()).resolves.toHaveLength(0);
    await expect(database.get(TableName.AddressBook).query().fetch()).resolves.toHaveLength(0);
  });

  it('deduplicates imports by secret value within the same vault type', async () => {
    await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), selected: true });

    await service.createHDVault({ mnemonic: FIXED_MNEMONIC, password: TEST_PASSWORD });
    await expect(service.hasExistingSecretImport({ mnemonic: FIXED_MNEMONIC, password: TEST_PASSWORD })).resolves.toBe(true);

    const privateKey = '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    await service.createPrivateKeyVault({ privateKey, password: TEST_PASSWORD });
    await expect(service.hasExistingSecretImport({ privateKey, password: TEST_PASSWORD })).resolves.toBe(true);
  });

  it('does not treat address overlap across vault types as a duplicate import', async () => {
    await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), selected: true });

    const firstHdAccount = await getNthAccountOfHDKey({
      mnemonic: FIXED_MNEMONIC,
      hdPath: DEFAULT_CFX_HDPATH,
      nth: 0,
    });

    await service.createPrivateKeyVault({ privateKey: firstHdAccount.privateKey, password: TEST_PASSWORD });

    await expect(service.hasExistingSecretImport({ mnemonic: FIXED_MNEMONIC, password: TEST_PASSWORD })).resolves.toBe(false);
  });

  it('verifies password against existing vault secrets', async () => {
    await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), selected: true });
    await service.createHDVault({ mnemonic: FIXED_MNEMONIC, password: TEST_PASSWORD });

    await expect(service.verifyPassword(TEST_PASSWORD)).resolves.toBe(true);
    await expect(service.verifyPassword('wrong-password')).resolves.toBe(false);
  });

  it('verifies password for BSIM-only vaults using legacy encrypted marker', async () => {
    await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), selected: true });

    await service.createBSIMVault({
      accounts: [{ index: 0, publicKey: MOCK_HARDWARE_PUBLIC_KEY, derivationPath: "m/44'/60'/0'/0/2" }],
      password: TEST_PASSWORD,
    });

    await expect(service.verifyPassword(TEST_PASSWORD)).resolves.toBe(true);
    await expect(service.verifyPassword('wrong-password')).resolves.toBe(false);
  });

  it('prefers HD/PK secrets over BSIM marker when verifying password', async () => {
    await seedNetwork(database, { chainRegistry: container.get(ChainRegistry), selected: true });

    await service.createHDVault({ mnemonic: FIXED_MNEMONIC, password: 'hd-pass' });
    await service.createBSIMVault({
      accounts: [{ index: 0, publicKey: MOCK_HARDWARE_PUBLIC_KEY, derivationPath: "m/44'/60'/0'/0/2" }],
      password: 'bsim-pass',
    });

    await expect(service.verifyPassword('hd-pass')).resolves.toBe(true);
    await expect(service.verifyPassword('bsim-pass')).resolves.toBe(false);
  });
});
