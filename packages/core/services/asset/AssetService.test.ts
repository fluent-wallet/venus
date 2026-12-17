import 'reflect-metadata';
import { ChainRegistry } from '@core/chains';
import { iface777 } from '@core/contracts';
import type { Database } from '@core/database';
import type { Address } from '@core/database/models/Address';
import type { Asset } from '@core/database/models/Asset';
import { AssetSource, AssetType } from '@core/database/models/Asset';
import type { Network } from '@core/database/models/Network';
import TableName from '@core/database/TableName';
import { mockDatabase } from '@core/database/testUtils/mockDatabases';
import { CORE_IDENTIFIERS } from '@core/di';
import { NetworkService } from '@core/services/network/NetworkService';
import { createTestAccount, DEFAULT_ACCOUNTS_FIXTURE_HEX, seedNetwork } from '@core/testUtils/fixtures';
import { StubChainProvider } from '@core/testUtils/mocks/chainProviders';
import type { Hex } from '@core/types';
import { hexAddressToBase32 } from 'cive/utils';
import { Container } from 'inversify';
import { AssetService } from './AssetService';
import { AssetDiscoveryRegistry } from './discovery/AssetDiscoveryRegistry';

describe('AssetService', () => {
  let container: Container;
  let database: Database;
  let registry: ChainRegistry;
  let service: AssetService;
  let provider: StubChainProvider;
  let discoveryRegistry: { discoverFungibleAssets: jest.Mock };
  let network: Network;
  let address: Address;
  let nativeAsset: Asset;
  let tokenAsset: Asset;
  const tokenContract = 'cfxtest:acepe88unk7fvs18436178up33hb4zkuf62a9dk1gv';

  beforeEach(async () => {
    container = new Container({ defaultScope: 'Transient' });
    database = mockDatabase();
    registry = new ChainRegistry();
    discoveryRegistry = {
      discoverFungibleAssets: jest.fn().mockResolvedValue(null),
    };

    container.bind<Database>(CORE_IDENTIFIERS.DB).toConstantValue(database);
    container.bind(ChainRegistry).toConstantValue(registry);
    container.bind(AssetDiscoveryRegistry).toConstantValue(discoveryRegistry as unknown as AssetDiscoveryRegistry);
    container.bind(NetworkService).toSelf();
    container.bind(AssetService).toSelf();

    const seeded = await seedNetwork(database, { definitionKey: 'Conflux Testnet', selected: true });
    network = seeded.network;

    const { address: createdAddress } = await createTestAccount(database, {
      network,
      assetRule: seeded.assetRule,
      selected: true,
      address: hexAddressToBase32({ hexAddress: DEFAULT_ACCOUNTS_FIXTURE_HEX, networkId: network.netId }),
    });
    address = createdAddress;

    const addressValue = await address.getValue();

    await database.write(async () => {
      nativeAsset = await database.get<Asset>(TableName.Asset).create((record) => {
        record.assetRule.set(seeded.assetRule);
        record.network.set(network);
        record.type = AssetType.Native;
        record.contractAddress = '';
        record.name = 'Conflux';
        record.symbol = 'CFX';
        record.decimals = 18;
        record.icon = 'local-native-icon';
        record.source = AssetSource.Official;
        record.priceInUSDT = '1';
      });

      tokenAsset = await database.get<Asset>(TableName.Asset).create((record) => {
        record.assetRule.set(seeded.assetRule);
        record.network.set(network);
        record.type = AssetType.ERC20;
        record.contractAddress = tokenContract;
        record.name = 'MockToken';
        record.symbol = 'MCK';
        record.decimals = 18;
        record.icon = null;
        record.source = AssetSource.Custom;
        record.priceInUSDT = null;
      });
    });

    provider = new StubChainProvider({ chainId: network.chainId, networkType: network.networkType });
    provider.setNativeBalance(addressValue, '0xde0b6b3a7640000'); // 1
    provider.setTokenBalance(tokenContract, '0x1bc16d674ec80000'); // 2

    registry.register(provider);

    service = container.get(AssetService);
  });

  afterEach(() => {
    container.unbindAll();
  });

  it('returns assets with normalized balances for an address', async () => {
    const readBalancesSpy = jest.spyOn(provider, 'readFungibleAssetBalances');
    const assets = await service.getAssetsByAddress(address.id);

    expect(assets).toHaveLength(2);
    const native = assets.find((item) => item.type === AssetType.Native);
    const token = assets.find((item) => item.type === AssetType.ERC20);

    expect(native?.balance).toBe('1');
    expect(native?.formattedBalance).toBe('1');
    expect(native?.priceValue).toBe('1');
    expect(native?.name).toBe('CFX');
    expect(nativeAsset.name).toBe('Conflux');

    expect(token?.balance).toBe('2');
    expect(token?.formattedBalance).toBe('2');
    expect(token?.priceValue).toBeNull();
    expect(readBalancesSpy).toHaveBeenCalledTimes(1);
    expect(readBalancesSpy).toHaveBeenCalledWith(
      await address.getValue(),
      expect.arrayContaining([{ assetType: 'Native' }, { assetType: 'ERC20', contractAddress: tokenContract }]),
    );
    expect(readBalancesSpy.mock.calls[0]?.[1]).toHaveLength(2);
    expect(discoveryRegistry.discoverFungibleAssets).toHaveBeenCalledWith(expect.objectContaining({ address: address.address }));
    const { network: mainnet } = await seedNetwork(database, { definitionKey: 'Conflux Mainnet', selected: false });
    container.bind(CORE_IDENTIFIERS.CONFIG).toConstantValue({ networks: { availableCaip2ChainIds: [mainnet.caip2ChainId] } });
    await container.get(NetworkService).switchNetwork(mainnet.id);
    await expect(service.getAssetsByAddress(address.id)).resolves.toEqual(assets);
    await expect(service.getAssetBalance(address.id, tokenAsset.id)).resolves.toBe('2');
  });

  it('labels discovered native CFX without renaming ERC20 assets with the same symbol', async () => {
    const { network: discoveryNetwork, assetRule } = await seedNetwork(database, { definitionKey: 'Conflux eSpace', selected: false });
    const { address: discoveryAddress } = await createTestAccount(database, { network: discoveryNetwork, assetRule, selected: false });
    registry.register(new StubChainProvider({ chainId: discoveryNetwork.chainId, networkType: discoveryNetwork.networkType }));
    discoveryRegistry.discoverFungibleAssets.mockResolvedValue([
      {
        type: AssetType.Native,
        contractAddress: null,
        name: 'Conflux',
        symbol: 'CFX',
        decimals: 18,
        icon: null,
        priceInUSDT: null,
        balanceBaseUnits: '1000000000000000000',
      },
      {
        type: AssetType.ERC20,
        contractAddress: '0x1111111111111111111111111111111111111111',
        name: 'Conflux Token',
        symbol: 'CFX',
        decimals: 18,
        icon: null,
        priceInUSDT: null,
        balanceBaseUnits: '2000000000000000000',
      },
    ]);

    const assets = await service.getAssetsByAddress(discoveryAddress.id);
    expect(assets.find((asset) => asset.type === AssetType.Native)?.name).toBe('CFX');
    expect(assets.find((asset) => asset.type === AssetType.ERC20)?.name).toBe('Conflux Token');
  });

  it('imports a token and distinguishes unavailable decimals from zero on subsequent reads', async () => {
    const nameData = iface777.encodeFunctionData('name', []) as Hex;
    const symbolData = iface777.encodeFunctionData('symbol', []) as Hex;
    const decimalsData = iface777.encodeFunctionData('decimals', []) as Hex;

    const newTokenContract = 'cfxtest:achs3nehae0j6ksvy1bhrffsh1rtfrw1f6w1kzv46t';

    provider.setCallResponse(newTokenContract, nameData, iface777.encodeFunctionResult('name', ['MockToken']) as Hex);
    provider.setCallResponse(newTokenContract, symbolData, iface777.encodeFunctionResult('symbol', ['MCK']) as Hex);
    provider.setCallResponse(newTokenContract, decimalsData, iface777.encodeFunctionResult('decimals', [18]) as Hex);

    const input = { addressId: address.id, contractAddress: newTokenContract };
    const result = await service.addCustomToken(input);

    expect(result.name).toBe('MockToken');
    expect(result.symbol).toBe('MCK');
    expect(result.decimals).toBe(18);

    provider.setTokenBalance(newTokenContract, '0x2a');
    provider.setCallResponse(newTokenContract, decimalsData, '0x');
    const readBalancesSpy = jest.spyOn(provider, 'readFungibleAssetBalances');
    jest.spyOn(provider, 'batchCall').mockRejectedValueOnce(new Error('Batch unavailable'));
    await expect(service.getErc20TokenInfo(input)).resolves.toEqual({
      name: 'MockToken',
      symbol: 'MCK',
      decimals: null,
      balance: '42',
    });
    expect(readBalancesSpy).toHaveBeenCalledWith(address.address, [{ assetType: 'ERC20', contractAddress: newTokenContract }]);

    provider.setCallResponse(newTokenContract, symbolData, '0x');
    provider.setCallResponse(newTokenContract, decimalsData, iface777.encodeFunctionResult('decimals', [0]) as Hex);
    await expect(service.getErc20TokenInfo(input)).resolves.toMatchObject({ symbol: null, decimals: 0 });
  });

  it('prevents duplicate custom tokens during concurrent additions', async () => {
    const contractAddress = 'cfxtest:achs3nehae0j6ksvy1bhrffsh1rtfrw1f6w1kzv46t';
    const results = await Promise.allSettled([
      service.addCustomToken({ addressId: address.id, contractAddress }),
      service.addCustomToken({ addressId: address.id, contractAddress }),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const assets = await (await address.assetRule.fetch()).assets.fetch();
    expect(assets.filter((asset) => asset.contractAddress === contractAddress)).toHaveLength(1);

    await expect(
      service.addCustomToken({
        addressId: address.id,
        contractAddress: tokenContract,
      }),
    ).rejects.toThrow('Token already exists in this asset rule.');
  });

  it('creates missing tracked ERC20 assets from discovery results and avoids duplicate inserts', async () => {
    const { network: ethNetwork, assetRule } = await seedNetwork(database, {
      definitionKey: 'Ethereum Sepolia',
      selected: false,
    });
    const { address: ethAddress } = await createTestAccount(database, {
      network: ethNetwork,
      assetRule,
      selected: false,
    });

    registry.register(
      new StubChainProvider({
        chainId: ethNetwork.chainId,
        networkType: ethNetwork.networkType,
      }),
    );

    const observedContract = '0x1111111111111111111111111111111111111111';
    discoveryRegistry.discoverFungibleAssets.mockResolvedValue([
      {
        type: AssetType.Native,
        contractAddress: null,
        name: 'Ether',
        symbol: 'ETH',
        decimals: 18,
        icon: null,
        priceInUSDT: null,
        balanceBaseUnits: '0',
      },
      {
        type: AssetType.ERC20,
        contractAddress: observedContract.toLowerCase(),
        name: 'Observed Token',
        symbol: 'OBS',
        decimals: 18,
        icon: 'observed-icon',
        priceInUSDT: '1.23',
        balanceBaseUnits: '42000000000000000000',
      },
    ]);

    const firstAssets = await service.getAssetsByAddress(ethAddress.id);
    expect(firstAssets.find((asset) => asset.type === AssetType.Native)?.name).toBe('Ether');
    const firstObserved = firstAssets.find((asset) => asset.contractAddress?.toLowerCase() === observedContract.toLowerCase());

    expect(firstObserved).toBeDefined();
    expect(firstObserved?.id.startsWith('discovered:')).toBe(false);
    expect(firstObserved?.source).toBeNull();

    const assetsAfterFirstRead = await assetRule.assets.fetch();
    const storedAfterFirstRead = assetsAfterFirstRead.filter((asset) => asset.contractAddress?.toLowerCase() === observedContract.toLowerCase());

    expect(storedAfterFirstRead).toHaveLength(1);
    expect(storedAfterFirstRead[0].name).toBe('Observed Token');
    expect(storedAfterFirstRead[0].symbol).toBe('OBS');
    expect(storedAfterFirstRead[0].source).toBeNull();

    const secondAssets = await service.getAssetsByAddress(ethAddress.id);
    const secondObserved = secondAssets.find((asset) => asset.contractAddress?.toLowerCase() === observedContract.toLowerCase());
    const assetsAfterSecondRead = await assetRule.assets.fetch();
    const storedAfterSecondRead = assetsAfterSecondRead.filter((asset) => asset.contractAddress?.toLowerCase() === observedContract.toLowerCase());

    expect(secondObserved?.id).toBe(firstObserved?.id);
    expect(storedAfterSecondRead).toHaveLength(1);
  });

  it('does not create tracked ERC20 assets from zero-balance discovery results', async () => {
    const { network: ethNetwork, assetRule } = await seedNetwork(database, {
      definitionKey: 'Ethereum Sepolia',
      selected: false,
    });
    const { address: ethAddress } = await createTestAccount(database, {
      network: ethNetwork,
      assetRule,
      selected: false,
    });

    registry.register(
      new StubChainProvider({
        chainId: ethNetwork.chainId,
        networkType: ethNetwork.networkType,
      }),
    );

    const observedContract = '0x2222222222222222222222222222222222222222';
    discoveryRegistry.discoverFungibleAssets.mockResolvedValue([
      {
        type: AssetType.ERC20,
        contractAddress: observedContract,
        name: 'Zero Token',
        symbol: 'ZERO',
        decimals: 18,
        icon: null,
        priceInUSDT: null,
        balanceBaseUnits: '0',
      },
    ]);

    const assets = await service.getAssetsByAddress(ethAddress.id);
    const observed = assets.find((asset) => asset.contractAddress?.toLowerCase() === observedContract.toLowerCase());
    const storedAssets = await assetRule.assets.fetch();
    const stored = storedAssets.filter((asset) => asset.contractAddress?.toLowerCase() === observedContract.toLowerCase());

    expect(observed).toBeDefined();
    expect(observed?.id.startsWith('discovered:')).toBe(true);
    expect(stored).toHaveLength(0);
  });
});
