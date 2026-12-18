import 'reflect-metadata';

import { ChainRegistry } from '@core/chains';
import { createChainProvider } from '@core/chains/createChainProvider';
import { EndpointManager } from '@core/chains/EndpointManager';
import { iface777 } from '@core/contracts';
import type { Database } from '@core/database';
import type { Address } from '@core/database/models/Address';
import { AssetSource, type Asset as DbAsset, AssetType as DbAssetType } from '@core/database/models/Asset';
import type { AssetRule } from '@core/database/models/AssetRule';
import type { Network } from '@core/database/models/Network';
import type { Signature } from '@core/database/models/Signature';
import { SignType } from '@core/database/models/Signature/type';
import type { Tx } from '@core/database/models/Tx';
import { TxStatus as DbTxStatus, ExecutedStatus, TxSource } from '@core/database/models/Tx/type';
import type { TxExtra } from '@core/database/models/TxExtra';
import type { TxPayload } from '@core/database/models/TxPayload';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import { CHAIN_PROVIDER_NOT_FOUND, TX_BROADCAST_FAILED, TX_INVALID_PARAMS } from '@core/errors';
import type { CoreEventMap, EventBus } from '@core/modules/eventBus';
import { InMemoryEventBus } from '@core/modules/eventBus';
import { TxSyncService } from '@core/modules/txSync/TxSyncService';
import type { RuntimeConfig } from '@core/runtime/types';
import { AssetDiscoveryRegistry, AssetService } from '@core/services/asset';
import { NetworkService } from '@core/services/network/NetworkService';
import { SigningService } from '@core/services/signing';
import { HardwareSigner } from '@core/signers';
import { createTestAccount, seedNetwork } from '@core/testUtils/fixtures';
import { createMockHardwareWallet, createSilentLogger, DEFAULT_PRIVATE_KEY, mockDatabase } from '@core/testUtils/mocks';
import { createMockConfluxRpc, StubChainProvider } from '@core/testUtils/mocks/chainProviders';
import { AssetType, type EvmRpcTransactionRequest, type IChainRpc, type ISigner, TX_EXECUTION_STATUS, TX_LIFECYCLE_STATUS } from '@core/types';
import { MAX_EPOCH_NUMBER_OFFSET_IN_CORE } from '@core/utils/consts';
import { Q } from '@nozbe/watermelondb';
import type { Address as Base32Address } from 'cive';
import { base32AddressToHex, hexAddressToBase32 } from 'cive/utils';
import { Transaction } from 'ethers';
import { Container } from 'inversify';
import { ChainStatusService } from '../chain/ChainStatusService';
import { SigningHistoryService } from '../signing/SigningHistoryService';
import { TransactionService } from './TransactionService';
import type { SendERC20Input, SendTransactionInput } from './types';

async function createDbTx(params: {
  database: Database;
  address: Address;
  status: DbTxStatus;
  executedStatus?: ExecutedStatus | null;
  from: string;
  to: string;
  hash: string;
  sendAt: Date;
  nonce?: number;
  gasPrice?: string | null;
  type?: string | null;
  accessList?: TxPayload['accessList'];
  maxFeePerGas?: string | null;
  maxPriorityFeePerGas?: string | null;
  sendAction?: 'SpeedUp' | 'Cancel' | null;
  source?: TxSource;
  method?: string;
  data?: string;
  value?: string;
  extraMethod?: string | null;
  asset?: DbAsset | null;
}) {
  const {
    database,
    address,
    status,
    executedStatus = null,
    from,
    to,
    hash,
    sendAt,
    nonce = 1,
    gasPrice = '0x1',
    type = null,
    accessList = null,
    maxFeePerGas = null,
    maxPriorityFeePerGas = null,
    sendAction = null,
    source = TxSource.SELF,
    method = 'transfer',
    data = '0x',
    value = '0x1',
    extraMethod = null,
    asset = null,
  } = params;

  let tx: Tx;

  await database.write(async () => {
    const payload = await database.get<TxPayload>(TableName.TxPayload).create((record) => {
      record.from = from;
      record.to = to;
      record.value = value;
      record.data = data;
      record.nonce = nonce;
      record.chainId = '0x1';
      record.gasPrice = gasPrice;
      record.type = type;
      record.accessList = accessList;
      record.maxFeePerGas = maxFeePerGas;
      record.maxPriorityFeePerGas = maxPriorityFeePerGas;
    });

    const extra = await database.get<TxExtra>(TableName.TxExtra).create((record) => {
      record.ok = true;
      record.simple = true;
      record.contractInteraction = false;
      record.token20 = false;
      record.tokenNft = false;
      record.sendAction = sendAction;
      record.method = extraMethod;
    });

    tx = await database.get<Tx>(TableName.Tx).create((record) => {
      record.address.set(address);
      record.txPayload.set(payload);
      record.txExtra.set(extra);
      record.hash = hash;
      record.raw = '0xraw';
      record.status = status;
      record.executedStatus = executedStatus;
      record.sendAt = sendAt;
      record.source = source;
      record.method = method;
      if (asset) {
        record.asset.set(asset);
      }
    });
  });

  return tx!;
}

async function seedNativeAsset(params: { database: Database; network: Network; assetRule: AssetRule }) {
  const { database, network, assetRule } = params;
  return database.write(async () =>
    database.get<DbAsset>(TableName.Asset).create((record) => {
      record.network.set(network);
      record.assetRule.set(assetRule);
      record.type = DbAssetType.Native;
      record.contractAddress = null;
      record.name = 'Native';
      record.symbol = 'NATIVE';
      record.decimals = 18;
      record.icon = null;
      record.priceInUSDT = null;
      record.source = AssetSource.Official;
    }),
  );
}

class FakeSigningService {
  getSigner = jest.fn(async (_accountId: string, _addressId: string): Promise<ISigner> => {
    return {
      type: 'software',
      getPrivateKey: () => DEFAULT_PRIVATE_KEY,
    };
  });
}

describe('TransactionService', () => {
  let container: Container;
  let database: Database;
  let chainRegistry: ChainRegistry;
  let signingService: FakeSigningService;
  let eventBus: EventBus<CoreEventMap>;
  let runtimeConfig: RuntimeConfig;
  let service: TransactionService;

  beforeEach(() => {
    container = new Container({ defaultScope: 'Transient' });
    database = mockDatabase();
    chainRegistry = new ChainRegistry();
    signingService = new FakeSigningService();
    runtimeConfig = { wallet: { pendingCountLimit: 5 } };

    eventBus = new InMemoryEventBus<CoreEventMap>({ logger: createSilentLogger(), assertSerializable: true });
    container.bind(CORE_IDENTIFIERS.EVENT_BUS).toConstantValue(eventBus);
    container.bind(CORE_IDENTIFIERS.DB).toConstantValue(database);
    container.bind(CORE_IDENTIFIERS.CONFIG).toConstantValue(runtimeConfig);
    container.bind(ChainRegistry).toConstantValue(chainRegistry);
    container.bind(AssetDiscoveryRegistry).toConstantValue(new AssetDiscoveryRegistry());
    container.bind(AssetService).toSelf();

    container.bind(ChainStatusService).toSelf();
    container.bind(SigningHistoryService).toSelf();
    container.bind(NetworkService).toSelf();

    container.bind(SigningService).toConstantValue(signingService as unknown as SigningService);
    container.bind(TransactionService).toSelf();

    service = container.get(TransactionService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    container.unbindAll();
  });

  const setupHardwareTransaction = async () => {
    const { network, assetRule } = await seedNetwork(database, { definitionKey: 'Ethereum Sepolia' });
    const { account, address } = await createTestAccount(database, { network, assetRule });
    await seedNativeAsset({ database, network, assetRule });

    const provider = new StubChainProvider({ chainId: network.chainId, networkType: network.networkType });
    chainRegistry.register(provider);

    const adapter = createMockHardwareWallet();
    signingService.getSigner.mockResolvedValue(new HardwareSigner({ wallet: adapter, derivationPath: "m/44'/60'/0'/0/0", chainType: network.networkType }));

    return { account, address, network, provider, adapter };
  };

  it('sends native transaction and creates Tx records', async () => {
    const createdEvents: CoreEventMap['tx/created'][] = [];
    eventBus.on('tx/created', (payload) => createdEvents.push(payload));
    const { account, address, network, assetRule } = await createTestAccount(database);

    const provider = new StubChainProvider({
      chainId: network.chainId,
      networkType: network.networkType,
    });
    chainRegistry.register(provider);

    await seedNativeAsset({ database, network, assetRule });

    const { network: homepageNetwork } = await seedNetwork(database, { definitionKey: 'Ethereum Mainnet' });
    runtimeConfig.networks = { availableCaip2ChainIds: [homepageNetwork.caip2ChainId] };
    await container.get(NetworkService).switchNetwork(homepageNetwork.id);

    const input: SendTransactionInput = {
      addressId: address.id,
      to: '0x0000000000000000000000000000000000000001',
      amount: '1.23',
      assetType: AssetType.Native,
      assetDecimals: 18,
    };

    const hash = await service.sendNative(input);
    expect(hash).toBe('0xhash');

    const txs = await database.get<Tx>(TableName.Tx).query().fetch();
    expect(txs).toHaveLength(1);
    const tx = txs[0];

    const signatures = await database.get<Signature>(TableName.Signature).query().fetch();
    expect(signatures).toHaveLength(1);
    expect(signatures[0].signType).toBe(SignType.TX);
    expect(signatures[0].tx.id).toBe(tx.id);
    expect(tx.hash).toBe(hash);
    expect(tx.status).toBe(DbTxStatus.PENDING);
    expect(tx.method).toBe('transfer');

    const txPayload = await tx.txPayload.fetch();
    expect(txPayload.from).toBe(await address.getValue());
    expect(txPayload.to).toBe(input.to);
    expect(txPayload.chainId).toBe(network.chainId);

    const txExtra = await tx.txExtra.fetch();
    expect(txExtra.simple).toBe(true);
    expect(txExtra.token20).toBe(false);
    expect(txExtra.contractInteraction).toBe(false);

    const asset = await tx.getAsset();
    expect(asset?.type).toBe(DbAssetType.Native);

    expect(signingService.getSigner).toHaveBeenCalledWith(account.id, address.id);

    expect(createdEvents).toHaveLength(1);
    expect(createdEvents[0]).toEqual({
      key: { addressId: address.id, networkId: network.id },
      txId: tx.id,
    });
    await expect(service.getTransactionDetail(tx.id)).resolves.toMatchObject({ network: { id: network.id }, payload: { chainId: network.chainId } });
    await expect(service.getSpeedUpTxContext(tx.id)).resolves.toMatchObject({ networkId: network.id, addressId: address.id });
  });

  it('maps executedStatus=FAILED to failed even when db status is EXECUTED', async () => {
    const { address } = await createTestAccount(database);

    await createDbTx({
      database,
      address,
      status: DbTxStatus.EXECUTED,
      executedStatus: ExecutedStatus.FAILED,
      from: '0x0000000000000000000000000000000000000001',
      to: '0x0000000000000000000000000000000000000002',
      hash: '0xhash_failed',
      sendAt: new Date(),
      method: 'transfer',
    });

    const activity = await service.listActivityTransactions({ addressId: address.id, status: 'finished' });
    expect(activity).toHaveLength(1);
    expect(activity[0].state).toEqual({
      lifecycle: TX_LIFECYCLE_STATUS.Executed,
      execution: TX_EXECUTION_STATUS.Failed,
    });
  });

  it('includes native asset price in transaction detail snapshot', async () => {
    const { address, network, assetRule } = await createTestAccount(database);

    const nativeAsset = await database.write(async () =>
      database.get<DbAsset>(TableName.Asset).create((record) => {
        record.network.set(network);
        record.assetRule.set(assetRule);
        record.type = DbAssetType.Native;
        record.contractAddress = null;
        record.name = 'CFX';
        record.symbol = 'CFX';
        record.decimals = 18;
        record.icon = null;
        record.priceInUSDT = '0.24';
        record.source = AssetSource.Official;
      }),
    );

    const tx = await createDbTx({
      database,
      address,
      status: DbTxStatus.PENDING,
      from: await address.getValue(),
      to: '0x0000000000000000000000000000000000000002',
      hash: '0xhash_detail_native_price',
      sendAt: new Date(),
      method: 'transfer',
      asset: nativeAsset,
    });

    const detail = await service.getTransactionDetail(tx.id);

    expect(detail?.nativeAsset?.symbol).toBe('CFX');
    expect(detail?.nativeAsset?.priceInUSDT).toBe('0.24');
  });

  it('dedupes activity list by nonce (keeps latest pending tx for the same nonce)', async () => {
    const seeded = await seedNetwork(database, { definitionKey: 'Conflux eSpace' });
    const { address } = await createTestAccount(database, { network: seeded.network, assetRule: seeded.assetRule });

    await createDbTx({
      database,
      address,
      status: DbTxStatus.PENDING,
      from: '0x0000000000000000000000000000000000000001',
      to: '0x0000000000000000000000000000000000000002',
      hash: '0xhash_origin',
      nonce: 7,
      sendAt: new Date(Date.now() - 10_000),
      method: 'transfer',
    });

    await createDbTx({
      database,
      address,
      status: DbTxStatus.PENDING,
      from: '0x0000000000000000000000000000000000000001',
      to: '0x0000000000000000000000000000000000000002',
      hash: '0xhash_replacement',
      nonce: 7,
      sendAt: new Date(Date.now() - 1_000),
      method: 'transfer',
    });

    const list = await service.listActivityTransactions({ addressId: address.id, status: 'pending' });
    expect(list).toHaveLength(1);
    expect(list[0].hash).toBe('0xhash_replacement');
  });

  it('shows the speed-up while pending and restores the original transaction if it wins', async () => {
    const seeded = await seedNetwork(database, { definitionKey: 'Conflux eSpace' });
    const { address, network } = await createTestAccount(database, seeded);

    const provider = new StubChainProvider({
      chainId: network.chainId,
      networkType: network.networkType,
    });
    chainRegistry.register(provider);

    const origin = await createDbTx({
      database,
      address,
      status: DbTxStatus.PENDING,
      from: await address.getValue(),
      to: '0x0000000000000000000000000000000000000002',
      hash: '0xhash_origin_speedup',
      type: '1',
      accessList: [{ address: '0x0000000000000000000000000000000000000002', storageKeys: [`0x${'00'.repeat(32)}`] }],
      nonce: 1,
      gasPrice: '0x1',
      sendAt: new Date(),
      source: TxSource.SELF,
      method: 'transfer',
    });

    await service.speedUpTx({
      txId: origin.id,
      action: 'SpeedUp',
      feeOverrides: { gasPrice: '0x2' },
      nonce: 1,
    });

    const pending = await service.listActivityTransactions({ addressId: address.id, status: 'pending' });
    expect(pending).toHaveLength(1);
    const [replacement] = pending;
    expect(replacement).toMatchObject({
      hash: '0xhash',
      sendAction: 'SpeedUp',
      payload: { nonce: 1, type: '1', accessList: (await origin.txPayload.fetch()).accessList },
    });
    expect(origin.raw).toBeNull();

    const sync = new TxSyncService({ db: database, now: Date.now, transactionService: service });
    jest.spyOn(provider.rpc, 'batch').mockImplementation(async (requests) =>
      requests.map(({ method, params }) => {
        if (method === 'eth_getBlockByNumber') return { number: '0x10' };
        if (method === 'eth_getTransactionReceipt' && Array.isArray(params)) {
          return params[0] === origin.hash ? { status: '0x1', blockNumber: '0x10' } : null;
        }
        throw new Error(method);
      }),
    );
    await sync.refreshKey({ addressId: address.id, networkId: network.id, provider });

    const history = await service.listActivityTransactions({ addressId: address.id });
    expect(history).toMatchObject([{ id: origin.id, state: { lifecycle: TX_LIFECYCLE_STATUS.Finalized } }]);
    expect((await service.getTransactionDetail(replacement.id))?.state.lifecycle).toBe(TX_LIFECYCLE_STATUS.Replaced);
  });

  it('keeps tracking the original without resending it when an accepted cancellation cannot be saved', async () => {
    const seeded = await seedNetwork(database, { definitionKey: 'Conflux eSpace' });
    const { address, network } = await createTestAccount(database, seeded);
    const provider = new StubChainProvider(network);
    chainRegistry.register(provider);
    const origin = await createDbTx({
      database,
      address,
      status: DbTxStatus.PENDING,
      from: address.address,
      to: '0x0000000000000000000000000000000000000002',
      hash: '0xoriginal',
      sendAt: new Date(),
    });

    const sync = new TxSyncService({ db: database, now: Date.now, transactionService: service });
    const refresh = () => sync.refreshKey({ addressId: address.id, networkId: network.id, provider });
    const request = jest.spyOn(provider.rpc, 'request').mockResolvedValue(origin.hash);
    jest
      .spyOn(provider.rpc, 'batch')
      .mockImplementation(async (requests) => requests.map(({ method }) => (method === 'eth_getTransactionCount' ? '0x1' : null)));

    // Poll after broadcast but before the cancellation is visible in history.
    jest.spyOn(network.nativeAssetQuery, 'fetch').mockImplementationOnce(async () => {
      await refresh();
      throw new Error('Cannot load the asset for cancellation history');
    });
    await service.speedUpTx({ txId: origin.id, action: 'Cancel', nonce: 1, feeOverrides: { gasPrice: '0x2' } });
    await refresh();

    expect(request).not.toHaveBeenCalledWith('eth_sendRawTransaction', expect.anything());
    expect(await database.get<Tx>(TableName.Tx).query(Q.where('id', origin.id), Q.where('raw', null)).fetchCount()).toBe(1);
    expect(await service.listActivityTransactions({ addressId: address.id, status: 'pending' })).toMatchObject([{ id: origin.id }]);
  });

  it('dispatches hardware signing start/success events when signer is hardware', async () => {
    const started: CoreEventMap['hardware-sign/started'][] = [];
    const succeeded: CoreEventMap['hardware-sign/succeeded'][] = [];
    eventBus.on('hardware-sign/started', (payload) => started.push(payload));
    eventBus.on('hardware-sign/succeeded', (payload) => succeeded.push(payload));

    const { account, address, network } = await setupHardwareTransaction();
    const input: SendTransactionInput = {
      addressId: address.id,
      to: '0x0000000000000000000000000000000000000001',
      amount: '1.23',
      assetType: AssetType.Native,
      assetDecimals: 18,
    };

    await service.sendNative(input);

    expect(started).toHaveLength(1);
    expect(succeeded).toHaveLength(1);
    expect(started[0]).toMatchObject({ accountId: account.id, addressId: address.id, networkId: network.id });
    expect(typeof started[0].requestId).toBe('string');
    expect(succeeded[0]).toMatchObject({ requestId: started[0].requestId, txHash: '0xhash', rawTransaction: '0xraw' });
  });

  it('reports hardware failures and preserves the error for wallet and dapp transactions', async () => {
    const started: CoreEventMap['hardware-sign/started'][] = [];
    const failed: CoreEventMap['hardware-sign/failed'][] = [];
    eventBus.on('hardware-sign/started', (payload) => started.push(payload));
    eventBus.on('hardware-sign/failed', (payload) => failed.push(payload));

    const { account, address, network, adapter } = await setupHardwareTransaction();
    const error = Object.assign(new Error('boom'), { code: 'HARDWARE_UNAVAILABLE', details: { reason: 'card_missing' } });
    adapter.sign.mockRejectedValue(error);

    await expect(
      service.sendNative({
        addressId: address.id,
        to: '0x0000000000000000000000000000000000000001',
        amount: '1.23',
        assetType: AssetType.Native,
        assetDecimals: 18,
      }),
    ).rejects.toBe(error);
    await expect(
      service.sendDappTransaction({
        addressId: address.id,
        request: {
          from: address.address,
          to: '0x0000000000000000000000000000000000000001',
          value: '0x1',
        },
      }),
    ).rejects.toBe(error);

    expect(started).toHaveLength(2);
    expect(failed).toHaveLength(2);
    for (let index = 0; index < failed.length; index += 1) {
      expect(failed[index]).toMatchObject({
        requestId: started[index].requestId,
        accountId: account.id,
        addressId: address.id,
        networkId: network.id,
        error: { code: 'HARDWARE_UNAVAILABLE', reason: 'card_missing' },
      });
    }
    expect(await database.get<Tx>(TableName.Tx).query().fetchCount()).toBe(0);
  });

  it('uses the node gas estimate and EIP-1559 pricing for an EVM native transfer', async () => {
    const { network, assetRule } = await seedNetwork(database, { definitionKey: 'Conflux eSpace' });
    const { address } = await createTestAccount(database, { network, assetRule });

    const request: IChainRpc['request'] = async <T = unknown>(method: string): Promise<T> => {
      if (method === 'eth_gasPrice') return '0x1' as T;
      if (method === 'eth_getBlockByNumber') return { baseFeePerGas: '0x1' } as T;
      if (method === 'eth_estimateGas') return '0x5248' as T;
      throw new Error(`unexpected method: ${method}`);
    };
    const batch: IChainRpc['batch'] = async <T = unknown>(): Promise<T[]> => [];

    chainRegistry.register(new StubChainProvider({ chainId: network.chainId, networkType: network.networkType, rpc: { request, batch } }));

    const estimate = await service.estimateGasPricing({
      addressId: address.id,
      withNonce: false,
      tx: {
        from: await address.getValue(),
        to: '0x0000000000000000000000000000000000000001',
        value: '0x0',
        data: '0x',
      },
    });

    expect(estimate.gasLimit).toBe('0x5248');
    expect(estimate.pricing.kind).toBe('eip1559');
    expect(estimate.pricing.levels.medium.gasCost).toMatch(/^0x/);
    expect(estimate.nonce).toBeUndefined();
  });

  it('keeps Core Space gas and storage estimates compatible with the legacy signer even when blocks have a base fee', async () => {
    const { network, assetRule } = await seedNetwork(database, { definitionKey: 'Conflux Testnet' });
    const { address } = await createTestAccount(database, { network, assetRule });

    const request: IChainRpc['request'] = async <T = unknown>(method: string): Promise<T> => {
      if (method === 'cfx_gasPrice') return '0x1' as T;
      if (method === 'cfx_getBlockByEpochNumber') return { baseFeePerGas: '0x1' } as T;
      if (method === 'cfx_estimateGasAndCollateral') return { gasLimit: '0x6000', storageCollateralized: '0x40' } as T;
      throw new Error(`unexpected method: ${method}`);
    };
    const batch: IChainRpc['batch'] = async <T = unknown>(): Promise<T[]> => [];

    chainRegistry.register(new StubChainProvider({ chainId: network.chainId, networkType: network.networkType, rpc: { request, batch } }));

    const estimate = await service.estimateGasPricing({
      addressId: address.id,
      withNonce: false,
      tx: {
        from: await address.getValue(),
        to: 'cfx:aaejuaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa0sfbnjm2zz',
        value: '0x0',
        data: '0x',
      },
    });

    expect(estimate.gasLimit).toBe('0x6000');
    expect(estimate.storageLimit).toBe('0x40');
    expect(estimate.pricing.kind).toBe('legacy');
    expect(estimate.pricing.levels.medium.gasCost).toMatch(/^0x/);
    expect(estimate.nonce).toBeUndefined();
  });

  it('dispatches hardware signing abort event when caller aborts via signal', async () => {
    const started: CoreEventMap['hardware-sign/started'][] = [];
    const aborted: CoreEventMap['hardware-sign/aborted'][] = [];
    eventBus.on('hardware-sign/started', (payload) => started.push(payload));
    eventBus.on('hardware-sign/aborted', (payload) => aborted.push(payload));

    const { address, adapter } = await setupHardwareTransaction();
    const controller = new AbortController();
    adapter.sign.mockImplementation(async () => {
      controller.abort();
      throw Object.assign(new Error('aborted'), { code: 'CANCEL' });
    });

    await expect(
      service.sendNative({
        addressId: address.id,
        to: '0x0000000000000000000000000000000000000001',
        amount: '1.23',
        assetType: AssetType.Native,
        assetDecimals: 18,
        signal: controller.signal,
      }),
    ).rejects.toThrow('aborted');

    expect(started).toHaveLength(1);
    expect(aborted).toHaveLength(1);
    expect(aborted[0].requestId).toBe(started[0].requestId);
  });

  it('sends ERC20 transaction via sendERC20 and marks token20 in TxExtra', async () => {
    const { account, address, network } = await createTestAccount(database);

    const provider = new StubChainProvider({
      chainId: network.chainId,
      networkType: network.networkType,
    });
    chainRegistry.register(provider);

    const contractAddress = '0x00000000000000000000000000000000000000ff';

    const input: SendERC20Input = {
      addressId: address.id,
      contractAddress,
      to: '0x0000000000000000000000000000000000000002',
      amount: '5.0',
      assetDecimals: 18,
    };

    const hash = await service.sendERC20(input);

    const txs = await database.get<Tx>(TableName.Tx).query().fetch();
    expect(txs).toHaveLength(1);
    const tx = txs[0];
    expect(tx).toMatchObject({ hash, status: DbTxStatus.PENDING, method: 'transfer' });

    const txExtra = await tx.txExtra.fetch();
    expect(txExtra.token20).toBe(true);
    expect(txExtra.simple).toBe(false);
    expect(txExtra.method).toBe('transfer');

    const txPayload = await tx.txPayload.fetch();

    expect(txPayload.to).toBe(contractAddress);

    expect(signingService.getSigner).toHaveBeenCalledWith(account.id, address.id);
  });

  it('persists self-transfer method for native and nft sends', async () => {
    const { address, network, assetRule } = await createTestAccount(database);

    const provider = new StubChainProvider({
      chainId: network.chainId,
      networkType: network.networkType,
    });
    chainRegistry.register(provider);

    await database.write(async () => {
      await database.batch(
        database.get<DbAsset>(TableName.Asset).prepareCreate((record) => {
          record.network.set(network);
          record.assetRule.set(assetRule);
          record.type = DbAssetType.ERC721;
          record.contractAddress = '0x00000000000000000000000000000000000007e1';
          record.name = 'NFT 721';
          record.symbol = 'NFT721';
          record.decimals = 0;
          record.icon = null;
          record.priceInUSDT = null;
          record.source = AssetSource.Official;
        }),
        database.get<DbAsset>(TableName.Asset).prepareCreate((record) => {
          record.network.set(network);
          record.assetRule.set(assetRule);
          record.type = DbAssetType.ERC1155;
          record.contractAddress = '0x0000000000000000000000000000000000001155';
          record.name = 'NFT 1155';
          record.symbol = 'NFT1155';
          record.decimals = 0;
          record.icon = null;
          record.priceInUSDT = null;
          record.source = AssetSource.Official;
        }),
      );
    });

    await service.sendNative({
      addressId: address.id,
      to: '0x0000000000000000000000000000000000000002',
      amount: '1',
      assetType: AssetType.Native,
      assetDecimals: 18,
    });

    await service.sendNative({
      addressId: address.id,
      to: '0x0000000000000000000000000000000000000003',
      amount: '1',
      assetType: AssetType.ERC721,
      assetDecimals: 0,
      contractAddress: '0x00000000000000000000000000000000000007e1',
      nftTokenId: '7',
    });

    await service.sendNative({
      addressId: address.id,
      to: '0x0000000000000000000000000000000000000004',
      amount: '2',
      assetType: AssetType.ERC1155,
      assetDecimals: 0,
      contractAddress: '0x0000000000000000000000000000000000001155',
      nftTokenId: '11',
    });

    const txs = await database.get<Tx>(TableName.Tx).query(Q.sortBy('created_at', Q.asc)).fetch();
    expect(txs.map((tx) => tx.method)).toEqual(['transfer', 'transferFrom', 'safeTransferFrom']);
  });

  it('persists SEND_FAILED tx and emits tx/created when broadcastTransaction throws', async () => {
    const createdEvents: CoreEventMap['tx/created'][] = [];
    eventBus.on('tx/created', (payload) => createdEvents.push(payload));
    const { address, network, assetRule } = await createTestAccount(database);

    const provider = new StubChainProvider({
      chainId: network.chainId,
      networkType: network.networkType,
    });
    chainRegistry.register(provider);

    await seedNativeAsset({ database, network, assetRule });

    jest.spyOn(provider, 'broadcastTransaction').mockRejectedValue(new Error('network error'));

    const input: SendTransactionInput = {
      addressId: address.id,
      to: '0x0000000000000000000000000000000000000001',
      amount: '1',
      assetType: AssetType.Native,
      assetDecimals: 18,
    };

    await expect(service.sendNative(input)).rejects.toThrow('network error');

    const txs = await database.get<Tx>(TableName.Tx).query().fetch();
    expect(txs).toHaveLength(1);
    const tx = txs[0];
    const signatures = await database.get<Signature>(TableName.Signature).query().fetch();
    expect(signatures).toHaveLength(1);
    expect(signatures[0].signType).toBe(SignType.TX);
    expect(signatures[0].tx.id).toBe(tx.id);

    expect(tx.status).toBe(DbTxStatus.SEND_FAILED);
    expect(tx.err).toContain('network error');
    expect(createdEvents).toHaveLength(1);
    expect(createdEvents[0]).toEqual({
      key: { addressId: address.id, networkId: network.id },
      txId: tx.id,
    });
  });

  it('listTransactions filters by status and respects limit', async () => {
    const { address } = await createTestAccount(database, { selected: true });
    await createDbTx({
      database,
      address,
      status: DbTxStatus.WAITTING,
      from: await address.getValue(),
      to: '0xreceiver1',
      hash: '0xhash_pending',
      sendAt: new Date('2025-11-01T00:00:00Z'),
    });
    await createDbTx({
      database,
      address,
      status: DbTxStatus.CONFIRMED,
      from: '0xsender',
      to: await address.getValue(),
      hash: '0xhash_finished',
      sendAt: new Date('2025-11-02T00:00:00Z'),
    });

    const pending = await service.listTransactions({ addressId: address.id, status: 'pending' });
    expect(pending).toHaveLength(1);
    expect(pending[0].hash).toBe('0xhash_pending');

    const finished = await service.listTransactions({ addressId: address.id, status: 'finished' });
    expect(finished).toHaveLength(1);
    expect(finished[0].hash).toBe('0xhash_finished');

    const limited = await service.listTransactions({ addressId: address.id, status: 'all', limit: 1 });
    expect(limited).toHaveLength(1);
    expect(limited[0].hash).toBe('0xhash_finished');
  });
  it('getTransactionById returns null when tx does not exist', async () => {
    const { address } = await createTestAccount(database, { selected: true });
    const tx = await createDbTx({
      database,
      address,
      status: DbTxStatus.PENDING,
      from: await address.getValue(),
      to: '0xreceiver',
      hash: '0xhash_found',
      sendAt: new Date(),
    });

    const found = await service.getTransactionById(tx.id);
    expect(found?.hash).toBe('0xhash_found');

    const missing = await service.getTransactionById('non-existent');
    expect(missing).toBeNull();
  });

  it('getRecentlyAddresses dedupes peers and marks local accounts', async () => {
    const owner = await createTestAccount(database, { selected: true });
    const { network } = owner;
    container.get(ChainRegistry).register(new StubChainProvider({ chainId: network.chainId, networkType: network.networkType }));

    const peerBase32 = 'cfxtest:aajvcejvcejvcejvcejvcejvcejvcejvceph1kch74';
    const localPeer = await createTestAccount(database, {
      network,
      assetRule: owner.assetRule,
      selected: false,
      address: peerBase32,
    });

    const ownerAddress = owner.address;
    const localPeerValue = await localPeer.address.getValue();
    const ownerHex = base32AddressToHex({ address: ownerAddress.address as Base32Address });
    const peerHex = base32AddressToHex({ address: localPeerValue as Base32Address });
    const externalHex = '0x1222222222222222222222222222222222222222';
    const mainnet = await seedNetwork(database, { definitionKey: 'Conflux Mainnet' });
    await createTestAccount(database, {
      ...mainnet,
      address: hexAddressToBase32({ hexAddress: externalHex, networkId: mainnet.network.netId }),
      selected: false,
    });
    const ethereum = await seedNetwork(database, { definitionKey: 'Ethereum Mainnet' });
    await createTestAccount(database, { ...ethereum, address: externalHex, selected: false });

    await createDbTx({
      database,
      address: ownerAddress,
      status: DbTxStatus.CONFIRMED,
      from: hexAddressToBase32({ hexAddress: ownerHex, networkId: network.netId, verbose: true }),
      to: externalHex,
      hash: '0xhash_out',
      sendAt: new Date('2025-11-01T00:00:00Z'),
    });

    await createDbTx({
      database,
      address: ownerAddress,
      status: DbTxStatus.CONFIRMED,
      from: peerHex,
      to: await ownerAddress.getValue(),
      hash: '0xhash_in',
      sendAt: new Date('2024-04-01T00:00:00Z'),
    });

    await createDbTx({
      database,
      address: ownerAddress,
      status: DbTxStatus.CONFIRMED,
      from: hexAddressToBase32({ hexAddress: peerHex, networkId: network.netId, verbose: true }),
      to: ownerAddress.address,
      hash: '0xhash_in_older',
      sendAt: new Date('2024-03-01T00:00:00Z'),
    });

    const peers = await service.getRecentlyAddresses(ownerAddress.id, 5);
    expect(peers).toHaveLength(2);

    const inbound = peers.find((item) => item.direction === 'inbound');
    expect(inbound).toBeDefined();
    expect(inbound!.addressValue).toBe(localPeerValue);
    expect(inbound!.isLocalAccount).toBe(true);

    const outbound = peers.find((item) => item.direction === 'outbound');
    expect(outbound).toBeDefined();
    expect(outbound!.addressValue).toBe(externalHex);
    expect(outbound!.isLocalAccount).toBe(false);

    expect(peers[0].lastUsedAt).toBeGreaterThanOrEqual(peers[1].lastUsedAt);
  });

  it('shares EVM nonces across sends and fills the gap left by a rejected broadcast', async () => {
    const { network, assetRule } = await seedNetwork(database, { definitionKey: 'Conflux eSpace' });
    const endpoints = new EndpointManager();
    endpoints.setEndpoint(network.id, 'https://rpc.example');
    const provider = createChainProvider(network, endpoints);
    chainRegistry.register(provider);
    const from = provider.getAddressFromPrivateKey(DEFAULT_PRIVATE_KEY);
    const { address } = await createTestAccount(database, { network, assetRule, address: from });
    jest.spyOn(provider, 'getNonce').mockResolvedValue(7);
    jest.spyOn(provider, 'estimateFee').mockResolvedValue({ chainType: network.networkType, gasLimit: '0x5208', gasPrice: '0x1', estimatedTotal: '0x5208' });
    const firstBroadcast = Promise.withResolvers<never>();
    const broadcast = jest
      .spyOn(provider, 'broadcastTransaction')
      .mockReturnValueOnce(firstBroadcast.promise)
      .mockImplementation(async (tx) => tx.hash);

    const to = '0x0000000000000000000000000000000000000001';
    const addressId = address.id;
    const send = () => service.sendNative({ addressId, to, amount: '1', assetType: AssetType.Native, assetDecimals: 18 });
    const concurrent = [send(), service.sendDappTransaction({ addressId, request: { from, to } })];
    await Promise.race(concurrent);
    firstBroadcast.reject(new Error('rejected'));
    await Promise.allSettled(concurrent);

    await send();
    await send();
    expect(broadcast.mock.calls.map(([tx]) => Transaction.from(tx.rawTransaction).nonce)).toEqual([7, 8, 7, 9]);
  });

  it('releases a pending Core Space nonce only after its epoch expires', async () => {
    const { network, address } = await createTestAccount(database);
    const provider = new StubChainProvider(network);
    chainRegistry.register(provider);
    const rpc = createMockConfluxRpc();
    jest.spyOn(provider.rpc, 'request').mockImplementation(rpc.request);

    const addressId = address.id;
    const to = address.address;
    const quoteAt = (epoch: bigint) => {
      rpc.responses.cfx_epochNumber = `0x${epoch.toString(16)}`;
      return service.estimateGasPricing({ addressId, tx: { to } });
    };

    await service.sendNative({ addressId, to, amount: '1', assetType: AssetType.Native, assetDecimals: 18 });
    await expect(quoteAt(MAX_EPOCH_NUMBER_OFFSET_IN_CORE)).resolves.toMatchObject({ nonce: 1 });
    await expect(quoteAt(MAX_EPOCH_NUMBER_OFFSET_IN_CORE + 1n)).resolves.toMatchObject({ nonce: 0 });
  });

  it('records the submitted DApp transaction and its source even if the nonce RPC is unavailable', async () => {
    const createdEvents: CoreEventMap['tx/created'][] = [];
    eventBus.on('tx/created', (payload) => createdEvents.push(payload));

    const { network: evmNetwork, assetRule } = await seedNetwork(database, { definitionKey: 'eSpace Testnet', selected: true });
    const { address } = await createTestAccount(database, { network: evmNetwork, assetRule });

    const provider = new StubChainProvider({
      chainId: evmNetwork.chainId,
      networkType: evmNetwork.networkType,
    });
    chainRegistry.register(provider);

    const request: EvmRpcTransactionRequest = {
      from: address.address,
      to: '0x0000000000000000000000000000000000000001',
      data: '0x',
      value: '0x2',
      gas: '0x7530',
      gasPrice: '0x1',
      nonce: '0x1',
      type: '0x1',
      accessList: [{ address: '0x0000000000000000000000000000000000000001', storageKeys: [`0x${'00'.repeat(32)}`] }],
    };

    const dapp = {
      origin: 'https://example.app',
      name: 'Example',
      icon: null,
    };
    const signer: ISigner = { type: 'software', getPrivateKey: () => DEFAULT_PRIVATE_KEY };
    jest.spyOn(provider, 'getNonce').mockRejectedValue(new Error('nonce unavailable'));
    const result = await service.sendDappTransaction({ addressId: address.id, request, dapp, signer });
    expect(result).toBe('0xhash');
    expect(signingService.getSigner).not.toHaveBeenCalled();

    const txs = await database.get<Tx>(TableName.Tx).query().fetch();
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ source: TxSource.DAPP, status: DbTxStatus.PENDING, hash: result });

    const signatures = await database.get<Signature>(TableName.Signature).query().fetch();
    expect(signatures).toHaveLength(1);
    expect(signatures[0].signType).toBe(SignType.TX);
    expect(signatures[0].tx.id).toBe(txs[0].id);
    expect(txs[0].dapp).toEqual(dapp);

    const payload = await txs[0].txPayload.fetch();
    expect(payload.from).toBe(address.address);
    expect(payload.to).toBe(request.to);
    expect(payload.value).toBe(request.value);
    expect(payload.gasLimit).toBe(request.gas);
    expect(payload.nonce).toBe(1);
    expect(payload.type).toBe('1');
    expect(payload.accessList).toEqual(request.accessList);

    expect(createdEvents).toHaveLength(1);
    expect(createdEvents[0]).toEqual({
      key: { addressId: address.id, networkId: evmNetwork.id },
      txId: txs[0].id,
    });
  });

  it('shows the original DApp approval amount once the token is added', async () => {
    const { network: evmNetwork, assetRule } = await seedNetwork(database, { definitionKey: 'eSpace Testnet', selected: true });
    const { address } = await createTestAccount(database, { network: evmNetwork, assetRule });

    const provider = new StubChainProvider({
      chainId: evmNetwork.chainId,
      networkType: evmNetwork.networkType,
    });
    chainRegistry.register(provider);

    const contract = '0x00000000000000000000000000000000000000aa';
    const approveData = iface777.encodeFunctionData('approve', ['0x0000000000000000000000000000000000000009', 42n]);
    await service.sendDappTransaction({
      addressId: address.id,
      request: {
        from: address.address,
        to: contract,
        data: approveData,
        value: '0x0',
        gas: '0x5208',
        gasPrice: '0x1',
        nonce: '0x1',
        type: '0x0',
      } as any,
    });

    const [before] = await service.listActivityTransactions({ addressId: address.id });
    expect(before).toMatchObject({ method: 'approve', display: { value: null } });

    await container.get(AssetService).addCustomToken({ addressId: address.id, contractAddress: contract, decimals: 6 });
    const [after] = await service.listActivityTransactions({ addressId: address.id });
    expect(after).toMatchObject({ id: before.id, asset: { decimals: 6 }, display: { value: '42' } });
  });

  it('keeps explicit 1559 dapp requests in 1559 fee mode when estimate returns both fee models', async () => {
    const { network: evmNetwork, assetRule } = await seedNetwork(database, { definitionKey: 'eSpace Testnet', selected: true });
    const { address } = await createTestAccount(database, { network: evmNetwork, assetRule });

    const provider = new StubChainProvider({
      chainId: evmNetwork.chainId,
      networkType: evmNetwork.networkType,
    });
    jest.spyOn(provider, 'estimateFee').mockResolvedValue({
      chainType: provider.networkType,
      estimatedTotal: '0x999',
      gasLimit: '0xffff',
      gasPrice: '0x777',
      maxFeePerGas: '0x888',
      maxPriorityFeePerGas: '0x999',
    });
    chainRegistry.register(provider);

    const request = {
      from: address.address,
      to: '0x0000000000000000000000000000000000000001',
      data: '0xdeadbeef',
      value: '0x2',
      gas: '0x5208',
      gasPrice: '0x1',
      maxFeePerGas: '0x10',
      maxPriorityFeePerGas: '0x5',
      nonce: '0x7',
      type: '0x2',
    } as any;

    await service.sendDappTransaction({ addressId: address.id, request });

    const [tx] = await database.get<Tx>(TableName.Tx).query().fetch();
    const payload = await tx.txPayload.fetch();
    expect(payload).toMatchObject({
      data: request.data,
      value: request.value,
      gasLimit: request.gas,
      gasPrice: '',
      maxFeePerGas: request.maxFeePerGas,
      maxPriorityFeePerGas: request.maxPriorityFeePerGas,
      nonce: 7,
      type: '2',
    });
  });

  it('canonicalizes legacy dapp requests after estimate merges 1559 fields', async () => {
    const { network: evmNetwork, assetRule } = await seedNetwork(database, { definitionKey: 'eSpace Testnet', selected: true });
    const { address } = await createTestAccount(database, { network: evmNetwork, assetRule });

    const provider = new StubChainProvider({
      chainId: evmNetwork.chainId,
      networkType: evmNetwork.networkType,
    });
    jest.spyOn(provider, 'estimateFee').mockResolvedValue({
      chainType: provider.networkType,
      estimatedTotal: '0x999',
      gasLimit: '0xffff',
      gasPrice: '0x777',
      maxFeePerGas: '0x888',
      maxPriorityFeePerGas: '0x999',
    });
    chainRegistry.register(provider);

    const request = {
      from: address.address,
      to: '0x0000000000000000000000000000000000000001',
      data: '0xdeadbeef',
      value: '0x2',
      gas: '0x5208',
      gasPrice: '0x1',
      nonce: '0x7',
      type: '0x0',
    } as any;

    await service.sendDappTransaction({ addressId: address.id, request });

    const [tx] = await database.get<Tx>(TableName.Tx).query().fetch();
    const payload = await tx.txPayload.fetch();
    expect(payload).toMatchObject({
      data: request.data,
      value: request.value,
      gasLimit: request.gas,
      gasPrice: request.gasPrice,
      maxFeePerGas: null,
      maxPriorityFeePerGas: null,
      nonce: 7,
      type: '0',
    });
  });

  it('preserves a rejected DApp broadcast and links both signatures when the same raw transaction later succeeds', async () => {
    const { network, assetRule } = await seedNetwork(database, { definitionKey: 'eSpace Testnet' });
    const { address } = await createTestAccount(database, { network, assetRule });
    const provider = new StubChainProvider({ chainId: network.chainId, networkType: network.networkType });
    jest.spyOn(provider, 'broadcastTransaction').mockRejectedValueOnce(new Error('boom'));
    chainRegistry.register(provider);

    const request: EvmRpcTransactionRequest = {
      from: address.address,
      to: '0x0000000000000000000000000000000000000001',
      value: '0x2',
      gas: '0x5208',
      gasPrice: '0x1',
      nonce: '0x0',
    };
    const dapp = { origin: 'https://example.app', name: 'Example', icon: null };
    const send = () => service.sendDappTransaction({ addressId: address.id, request, dapp });
    const transactions = database.get<Tx>(TableName.Tx);

    await expect(send()).rejects.toMatchObject({ code: TX_BROADCAST_FAILED });
    const [failed] = await transactions.query().fetch();
    expect(failed).toMatchObject({ source: TxSource.DAPP, status: DbTxStatus.SEND_FAILED, err: 'boom', dapp });

    const hash = await send();
    expect(await transactions.query().fetch()).toMatchObject([{ id: failed.id, hash, status: DbTxStatus.PENDING, err: null, dapp }]);
    const signatures = await database.get<Signature>(TableName.Signature).query().fetch();
    expect(signatures.map((signature) => signature.tx.id)).toEqual([failed.id, failed.id]);
  });

  it('throws CHAIN_PROVIDER_NOT_FOUND when dapp provider missing', async () => {
    const { network: evmNetwork, assetRule } = await seedNetwork(database, { definitionKey: 'eSpace Testnet', selected: true });
    const { address } = await createTestAccount(database, { network: evmNetwork, assetRule });

    const request = {
      from: address.address,
      to: '0x0000000000000000000000000000000000000001',
      data: '0x',
      value: '0x2',
      gas: '0x5208',
    } as any;

    await expect(service.sendDappTransaction({ addressId: address.id, request })).rejects.toMatchObject({ code: CHAIN_PROVIDER_NOT_FOUND });
  });

  it('cancels a pending tx by sending a self-tx with same nonce', async () => {
    const { network: evmNetwork, assetRule } = await seedNetwork(database, { definitionKey: 'Conflux eSpace', selected: true });
    const { address } = await createTestAccount(database, { network: evmNetwork, assetRule });

    const provider = new StubChainProvider({ chainId: evmNetwork.chainId, networkType: evmNetwork.networkType });
    chainRegistry.register(provider);

    const origin = await createDbTx({
      database,
      address,
      status: DbTxStatus.PENDING,
      from: address.address,
      to: '0x0000000000000000000000000000000000000001',
      hash: '0xorig',
      sendAt: new Date(),
      nonce: 0,
      gasPrice: '0x1',
    });

    const hash = await service.speedUpTx({
      txId: origin.id,
      action: 'Cancel',
      feeOverrides: { gasPrice: '0x2' },
      nonce: 0,
    });

    const [created] = await database.get<Tx>(TableName.Tx).query(Q.where('hash', hash)).fetch();
    const payload = await created.txPayload.fetch();
    const extra = await created.txExtra.fetch();

    expect(extra.sendAction).toBe('Cancel');
    expect(created.source).toBe(TxSource.SELF);
    expect(created.method).toBe('transfer');
    expect(payload.nonce).toBe(0);
    expect(payload.to).toBe(address.address);
    expect(payload.value).toBe('0x0');
    expect(payload.data).toBe('0x');
  });

  it('forces replacement action to Cancel when origin is already a cancel tx', async () => {
    const { network: evmNetwork, assetRule } = await seedNetwork(database, { definitionKey: 'Conflux eSpace', selected: true });
    const { address } = await createTestAccount(database, { network: evmNetwork, assetRule });

    const provider = new StubChainProvider({ chainId: evmNetwork.chainId, networkType: evmNetwork.networkType });
    chainRegistry.register(provider);

    const origin = await createDbTx({
      database,
      address,
      status: DbTxStatus.PENDING,
      from: address.address,
      to: address.address,
      hash: '0xorig',
      sendAt: new Date(),
      nonce: 0,
      gasPrice: '0x1',
      sendAction: 'Cancel',
    });

    const hash = await service.speedUpTx({
      txId: origin.id,
      action: 'SpeedUp',
      feeOverrides: { gasPrice: '0x2' },
      nonce: 0,
    });

    const [created] = await database.get<Tx>(TableName.Tx).query(Q.where('hash', hash)).fetch();
    const extra = await created.txExtra.fetch();
    expect(extra.sendAction).toBe('Cancel');
  });

  it('rejects replacement if fee is not bumped', async () => {
    const { network: evmNetwork, assetRule } = await seedNetwork(database, { definitionKey: 'Conflux eSpace', selected: true });
    const { address } = await createTestAccount(database, { network: evmNetwork, assetRule });

    const provider = new StubChainProvider({ chainId: evmNetwork.chainId, networkType: evmNetwork.networkType });
    chainRegistry.register(provider);

    const origin = await createDbTx({
      database,
      address,
      status: DbTxStatus.PENDING,
      from: address.address,
      to: '0x0000000000000000000000000000000000000001',
      hash: '0xorig',
      sendAt: new Date(),
      nonce: 0,
      gasPrice: '0x2',
    });

    await expect(
      service.speedUpTx({
        txId: origin.id,
        action: 'SpeedUp',
        feeOverrides: { gasPrice: '0x2' },
        nonce: 0,
      }),
    ).rejects.toMatchObject({ code: TX_INVALID_PARAMS });
  });

  it('checks pending tx count limit from runtime config', async () => {
    const { address } = await createTestAccount(database);

    // 2 pending-count statuses (WAITTING + PENDING)
    await createDbTx({
      database,
      address,
      status: DbTxStatus.PENDING,
      from: '0x0000000000000000000000000000000000000001',
      to: '0x0000000000000000000000000000000000000002',
      hash: '0xhash1',
      sendAt: new Date(),
    });
    await createDbTx({
      database,
      address,
      status: DbTxStatus.WAITTING,
      from: '0x0000000000000000000000000000000000000001',
      to: '0x0000000000000000000000000000000000000002',
      hash: '0xhash2',
      sendAt: new Date(),
    });

    runtimeConfig.wallet = { pendingCountLimit: 2 };
    await expect(service.isPendingTxsFull({ addressId: address.id })).resolves.toBe(true);

    runtimeConfig.wallet = { pendingCountLimit: 3 };
    await expect(service.isPendingTxsFull({ addressId: address.id })).resolves.toBe(false);
  });
});
