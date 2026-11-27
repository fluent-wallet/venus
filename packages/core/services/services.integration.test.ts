import 'reflect-metadata';

import { ChainRegistry } from '@core/chains';
import type { Database } from '@core/database';
import type { Account } from '@core/database/models/Account';
import type { AccountGroup } from '@core/database/models/AccountGroup';
import type { Address } from '@core/database/models/Address';
import type { Asset as DbAsset } from '@core/database/models/Asset';
import { AssetSource, AssetType as DbAssetType } from '@core/database/models/Asset';
import { findNetworkByCaip2ChainId } from '@core/database/models/Network/find';
import type { Tx } from '@core/database/models/Tx';
import { VaultType } from '@core/database/models/Vault/VaultType';
import TableName from '@core/database/TableName';
import { mockDatabase } from '@core/database/testUtils/mockDatabases';
import { CORE_IDENTIFIERS } from '@core/di';
import { HARDWARE_WALLET_TYPES } from '@core/hardware/bsim/constants';
import { HardwareWalletRegistry } from '@core/hardware/HardwareWalletRegistry';
import {
  AccountService,
  AddressService,
  AssetService,
  registerServices,
  type SendTransactionInput,
  SigningService,
  TransactionService,
  VaultService,
} from '@core/services';
import { seedNetwork } from '@core/testUtils/fixtures';
import { createMockHardwareWallet, createStrictTestCryptoTool, MOCK_HARDWARE_PUBLIC_KEY } from '@core/testUtils/mocks';
import { DEFAULT_HEX_ADDRESS, StubChainProvider } from '@core/testUtils/mocks/chainProviders';
import { AssetType, TX_EXECUTION_STATUS, TX_LIFECYCLE_STATUS } from '@core/types';
import type { CryptoTool } from '@core/types/crypto';
import { toAccountAddress } from '@core/utils/account';
import { DEFAULT_CFX_HDPATH, NetworkType } from '@core/utils/consts';
import { getNthAccountOfHDKey } from '@core/utils/hdkey';
import { hexAddressToBase32 } from 'cive/utils';
import { Container } from 'inversify';

const TEST_PASSWORD = 'test-password';
const FIXED_MNEMONIC = 'test test test test test test test test test test test junk';

describe('Service integration', () => {
  let container: Container;
  let database: Database;

  beforeEach(async () => {
    container = new Container({ defaultScope: 'Singleton' });
    database = mockDatabase();

    container.bind<Database>(CORE_IDENTIFIERS.DB).toConstantValue(database);
    container.bind<CryptoTool>(CORE_IDENTIFIERS.CRYPTO_TOOL).toConstantValue(createStrictTestCryptoTool());
    container.bind(CORE_IDENTIFIERS.AUTH).toConstantValue({ getPassword: async () => TEST_PASSWORD } as any);
    registerServices(container);

    await seedNetwork(database, { selected: true, chainRegistry: container.get(ChainRegistry) });
  });

  afterEach(() => {
    container.unbindAll();
  });

  it('creates HD vault, selects current account and derives address correctly', async () => {
    const vaultService = container.get(VaultService);
    const accountService = container.get(AccountService);

    const vault = await vaultService.createHDVault({
      mnemonic: FIXED_MNEMONIC,
      password: TEST_PASSWORD,
    });

    expect(vault.type).toBe(VaultType.HierarchicalDeterministic);
    expect(vault.isBackup).toBe(true);

    const currentAccount = await accountService.getCurrentAccount();
    expect(currentAccount).not.toBeNull();

    const account = currentAccount!;
    expect(account.vaultType).toBe(VaultType.HierarchicalDeterministic);
    expect(account.accountGroupId).toBe(vault.accountGroupId);
    expect(account.selected).toBe(true);

    const accounts = await database.get<Account>(TableName.Account).query().fetch();
    expect(accounts).toHaveLength(1);
    const dbAccount = accounts[0];

    const groups = await database.get<AccountGroup>(TableName.AccountGroup).query().fetch();
    expect(groups).toHaveLength(1);
    const dbGroup = groups[0];

    expect(dbAccount.accountGroup.id).toBe(dbGroup.id);
    expect(dbAccount.index).toBe(0);

    const addresses = await database.get<Address>(TableName.Address).query().fetch();
    expect(addresses).toHaveLength(1);
    const dbAddress = addresses[0];

    const network = (await findNetworkByCaip2ChainId(database, dbAddress.caip2ChainId))!;

    const { hexAddress } = await getNthAccountOfHDKey({
      mnemonic: FIXED_MNEMONIC,
      hdPath: DEFAULT_CFX_HDPATH,
      nth: 0,
    });

    expect(dbAddress.address).toBe(hexAddressToBase32({ hexAddress: toAccountAddress(hexAddress) as `0x${string}`, networkId: network.netId }));

    const addressService = container.get(AddressService);
    const publicAddress = {
      accountId: dbAccount.id,
      addressId: dbAddress.id,
      caip2ChainId: network.caip2ChainId,
      address: dbAddress.address,
    };
    await expect(addressService.getAddressById(dbAddress.id)).resolves.toEqual(publicAddress);
    await expect(addressService.getAddressesByAccountAndChain({ accountId: dbAccount.id, caip2ChainId: network.caip2ChainId })).resolves.toEqual([
      publicAddress,
    ]);
    await expect(addressService.getAddressByAccountAndChain({ accountId: dbAccount.id, caip2ChainId: network.caip2ChainId })).resolves.toEqual(publicAddress);
    await expect(addressService.getAddressesByAccountsAndChain({ accountIds: [dbAccount.id], caip2ChainId: network.caip2ChainId })).resolves.toEqual([
      publicAddress,
    ]);
    await expect(addressService.getAddressByAccountAndChain({ accountId: dbAccount.id, caip2ChainId: 'eip155:999' })).resolves.toBeNull();

    const chain = container.get(ChainRegistry).getByCaip2ChainId(network.caip2ChainId)!;
    const saved = await chain.deriveMnemonicAccount(FIXED_MNEMONIC, 7);

    await database.write(async () => {
      await dbAddress.update((record) => {
        record.address = saved.address;
        record.derivationPath = saved.derivationPath;
      });
    });

    const preview = await accountService.previewHdAccounts({
      accountGroupId: dbGroup.id,
      caip2ChainId: network.caip2ChainId,
      indexes: [0, 1, 2],
      mnemonic: FIXED_MNEMONIC,
    });

    expect(preview[0]).toEqual({ index: 0, ...saved });
    expect(await database.get<Account>(TableName.Account).query().fetchCount()).toBe(1);

    const [created] = await accountService.createHdAccountsByIndexes({ accountGroupId: dbGroup.id, mnemonic: FIXED_MNEMONIC, indexes: [1] });
    const [createdAddress] = await addressService.getAddressesByAccountAndChain({ accountId: created.id, caip2ChainId: network.caip2ChainId });

    expect(createdAddress.address).toBe(preview[1].address);

    const visible = await accountService.applyGroupVisibleIndexes({ accountGroupId: dbGroup.id, visibleIndexes: [2, 0], mnemonic: FIXED_MNEMONIC });
    const [secondAddress] = await addressService.getAddressesByAccountAndChain({ accountId: visible[1].id, caip2ChainId: network.caip2ChainId });
    const secondRecord = await database.get<Address>(TableName.Address).find(secondAddress.addressId);

    expect(visible.map((item) => item.index)).toEqual([0, 2]);
    expect(secondAddress.address).toBe(preview[2].address);
    expect(secondRecord.derivationPath).toBe(preview[2].derivationPath);
    expect((await database.get<Account>(TableName.Account).find(created.id)).hidden).toBe(true);

    const assetRule = await dbAddress.assetRule.fetch();
    await database.write(() =>
      database.get<Address>(TableName.Address).create((record) => {
        record.account.set(dbAccount);
        record.assetRule.set(assetRule);
        record.caip2ChainId = network.caip2ChainId;
        record.address = preview[1].address;
        record.derivationPath = preview[1].derivationPath;
      }),
    );

    await expect(addressService.getAddressesByAccountsAndChain({ accountIds: [dbAccount.id], caip2ChainId: network.caip2ChainId })).resolves.toHaveLength(2);
    await expect(addressService.getAddressByAccountAndChain({ accountId: dbAccount.id, caip2ChainId: network.caip2ChainId })).rejects.toThrow(
      'An explicit address is required',
    );
  });

  it('builds, signs and broadcasts a native transaction end-to-end', async () => {
    const vaultService = container.get(VaultService);
    const txService = container.get(TransactionService);
    const signingService = container.get(SigningService);
    const chainRegistry = container.get(ChainRegistry);

    // 1. Create HD vault
    await vaultService.createHDVault({
      mnemonic: FIXED_MNEMONIC,
      password: TEST_PASSWORD,
    });

    const accounts = await database.get<Account>(TableName.Account).query().fetch();
    expect(accounts).toHaveLength(1);
    const dbAccount = accounts[0];

    const addresses = await database.get<Address>(TableName.Address).query().fetch();
    expect(addresses).toHaveLength(1);
    const dbAddress = addresses[0];

    const network = (await findNetworkByCaip2ChainId(database, dbAddress.caip2ChainId))!;

    // 2. Register a StubChainProvider in ChainRegistry
    const provider = new StubChainProvider({
      chainId: network.chainId,
      networkType: network.networkType,
    });
    chainRegistry.clear();
    chainRegistry.register(provider);

    // 3. Ensure SigningService can resolve a signer for this account/address
    const signer = await signingService.getSigner(dbAccount.id, dbAddress.id);
    expect(signer.type).toBe('software');

    // 4. Build input and send native transaction through TransactionService
    const input: SendTransactionInput = {
      addressId: dbAddress.id,
      to: '0x0000000000000000000000000000000000000001',
      amount: '1.0',
      assetType: AssetType.Native,
      assetDecimals: 18,
    };

    const result = await txService.sendNative(input);

    // 5. Validate returned ITransaction view
    expect(result.networkId).toBe(network.id);
    expect(result.state).toEqual({
      lifecycle: TX_LIFECYCLE_STATUS.Pending,
      execution: TX_EXECUTION_STATUS.Unknown,
    });
    expect(result.hash).toBe('0xhash'); // from StubChainProvider
    expect(result.from).toBe(await dbAddress.getValue());
    expect(result.to).toBe(input.to);

    // 6. Validate Tx record in database
    const txs = await database.get<Tx>(TableName.Tx).query().fetch();
    expect(txs).toHaveLength(1);
    const tx = txs[0];

    expect(tx.hash).toBe('0xhash');

    const txPayload = await tx.txPayload.fetch();
    expect(txPayload.from).toBe(await dbAddress.getValue());
    expect(txPayload.to).toBe(input.to);
    expect(txPayload.chainId).toBe(network.chainId);
  });

  it('sends native transaction via hardware signer for BSIM vaults', async () => {
    const vaultService = container.get(VaultService);
    const txService = container.get(TransactionService);
    const chainRegistry = container.get(ChainRegistry);
    const hardwareRegistry = container.get(HardwareWalletRegistry);

    const mockAdapter = createMockHardwareWallet();

    mockAdapter.listAccounts.mockResolvedValueOnce([
      {
        index: 0,
        chainType: NetworkType.Ethereum,
        address: DEFAULT_HEX_ADDRESS,
        publicKey: MOCK_HARDWARE_PUBLIC_KEY,
        derivationPath: "m/44'/60'/0'/0/7",
      },
    ]);

    hardwareRegistry.register(HARDWARE_WALLET_TYPES.BSIM, 'mock-device', mockAdapter);

    const { network: targetNetwork } = await seedNetwork(database, { definitionKey: 'Ethereum Sepolia', selected: false, chainRegistry });

    const vault = await vaultService.createBSIMVault({
      connectOptions: { transport: 'ble', deviceIdentifier: 'mock-device' },
    });

    expect(vault.hardwareDeviceId).toBe('mock-device');
    await vaultService.createBSIMVault({
      accounts: [{ index: 0, publicKey: MOCK_HARDWARE_PUBLIC_KEY, derivationPath: "m/44'/60'/0'/0/2" }],
      hardwareDeviceId: 'mock-device',
    });

    const [targetAccount] = await container.get(AccountService).getAccountsByGroup(vault.accountGroupId);
    const targetAddress = await container
      .get(AddressService)
      .getAddressByAccountAndChain({ accountId: targetAccount.id, caip2ChainId: targetNetwork.caip2ChainId });
    expect(targetAddress).not.toBeNull();

    const provider = new StubChainProvider({
      chainId: targetNetwork.chainId,
      networkType: targetNetwork.networkType,
    });
    chainRegistry.clear();
    chainRegistry.register(provider);

    const input: SendTransactionInput = {
      addressId: targetAddress!.addressId,
      to: '0x0000000000000000000000000000000000000002',
      amount: '0.5',
      assetType: AssetType.Native,
      assetDecimals: 18,
    };

    const result = await txService.sendNative(input);

    expect(result.hash).toBe('0xhash');
    expect(mockAdapter.sign).toHaveBeenCalledWith(expect.objectContaining({ derivationPath: "m/44'/60'/0'/0/7" }));
    expect(mockAdapter.deriveAccount).not.toHaveBeenCalled();
  });

  it('queries asset balances via AssetService and ChainRegistry', async () => {
    const vaultService = container.get(VaultService);
    const assetService = container.get(AssetService);
    const chainRegistry = container.get(ChainRegistry);

    // 1. Create HD vault so we have one address bound to the seeded network
    await vaultService.createHDVault({
      mnemonic: FIXED_MNEMONIC,
      password: TEST_PASSWORD,
    });

    const addresses = await database.get<Address>(TableName.Address).query().fetch();
    expect(addresses).toHaveLength(1);
    const dbAddress = addresses[0];

    const network = (await findNetworkByCaip2ChainId(database, dbAddress.caip2ChainId))!;
    const assetRule = await dbAddress.assetRule.fetch();

    // 2. Create one native asset and one ERC20 asset for this asset rule
    const tokenContract = 'cfxtest:mockerc20token000000000000000000000000';

    await database.write(async () => {
      await database.get<DbAsset>(TableName.Asset).create((record) => {
        record.assetRule.set(assetRule);
        record.network.set(network);
        record.type = DbAssetType.Native;
        record.contractAddress = '';
        record.name = 'Native';
        record.symbol = 'NATIVE';
        record.decimals = 18;
        record.icon = null;
        record.source = AssetSource.Official;
        record.priceInUSDT = '1';
      });

      await database.get<DbAsset>(TableName.Asset).create((record) => {
        record.assetRule.set(assetRule);
        record.network.set(network);
        record.type = DbAssetType.ERC20;
        record.contractAddress = tokenContract;
        record.name = 'MockToken';
        record.symbol = 'MCK';
        record.decimals = 18;
        record.icon = null;
        record.source = AssetSource.Custom;
        record.priceInUSDT = null;
      });
    });

    // 3. Register StubChainProvider and seed balances
    const provider = new StubChainProvider({
      chainId: network.chainId,
      networkType: network.networkType,
    });

    const addressValue = await dbAddress.getValue();
    provider.setNativeBalance(addressValue, '0xde0b6b3a7640000'); // 1.0 with 18 decimals
    provider.setTokenBalance(tokenContract, '0x1bc16d674ec80000'); // 2.0 with 18 decimals

    chainRegistry.clear();
    chainRegistry.register(provider);

    // 4. Query assets via AssetService
    const assets = await assetService.getAssetsByAddress(dbAddress.id);

    expect(assets).toHaveLength(2);
    const native = assets.find((item) => item.type === DbAssetType.Native);
    const token = assets.find((item) => item.type === DbAssetType.ERC20);

    expect(native).toBeDefined();
    expect(token).toBeDefined();

    // Native asset: 1 * price 1 = 1
    expect(native!.balance).toBe('1');
    expect(native!.formattedBalance).toBe('1');
    expect(native!.priceValue).toBe('1');

    // Token asset: 2, no price
    expect(token!.balance).toBe('2');
    expect(token!.formattedBalance).toBe('2');
    expect(token!.priceValue).toBeNull();
  });
});
