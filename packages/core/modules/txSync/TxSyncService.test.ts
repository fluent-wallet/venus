import 'reflect-metadata';

import type { Database } from '@core/database';
import type { Tx } from '@core/database/models/Tx';
import { TxSource, TxStatus } from '@core/database/models/Tx/type';
import type { TxExtra } from '@core/database/models/TxExtra';
import type { TxPayload } from '@core/database/models/TxPayload';
import TableName from '@core/database/TableName';
import { type CoreEventMap, InMemoryEventBus } from '@core/modules/eventBus';
import { createTestAccount, seedNetwork } from '@core/testUtils/fixtures';
import { mockDatabase } from '@core/testUtils/mocks';
import { StubChainProvider } from '@core/testUtils/mocks/chainProviders';
import { Q } from '@nozbe/watermelondb';
import { TxSyncService } from './TxSyncService';

describe('TxSyncService', () => {
  let database: Database;
  const transactionService = { isResendBlocked: () => false };

  const createTxRecord = async (params: {
    address: Awaited<ReturnType<typeof createTestAccount>>['address'];
    network: Awaited<ReturnType<typeof createTestAccount>>['network'];
    nonce: number;
    status: TxStatus;
    hash: string;
    raw?: string;
    sendAt?: Date;
    epochHeight?: string;
  }): Promise<Tx> => {
    const { address, network, nonce, status, hash } = params;
    const addressValue = await address.getValue();

    let tx!: Tx;
    await database.write(async () => {
      const payload = await database.get<TxPayload>(TableName.TxPayload).create((record) => {
        record.from = addressValue;
        record.to = '0x0000000000000000000000000000000000000001';
        record.value = '0x1';
        record.data = '0x';
        record.nonce = nonce;
        record.chainId = network.chainId;
        record.epochHeight = params.epochHeight ?? null;
      });

      const extra = await database.get<TxExtra>(TableName.TxExtra).create((record) => {
        record.ok = true;
        record.simple = true;
        record.contractInteraction = false;
        record.token20 = false;
        record.tokenNft = false;
        record.sendAction = null;
        record.method = 'transfer';
      });

      tx = await database.get<Tx>(TableName.Tx).create((record) => {
        record.address.set(address);
        record.txPayload.set(payload);
        record.txExtra.set(extra);
        record.hash = hash;
        record.raw = params.raw ?? '0xraw';
        record.status = status;
        record.executedStatus = null;
        record.sendAt = params.sendAt ?? new Date(1_700_000_000_000 - nonce * 1_000);
        record.source = TxSource.SELF;
        record.method = 'transfer';
      });
    });

    return tx;
  };

  beforeEach(() => {
    database = mockDatabase();
  });

  it('finalizes the earlier transaction across a nonce gap and notifies only its network', async () => {
    const core = await seedNetwork(database, { definitionKey: 'Conflux Testnet', selected: false });
    const { address, network } = await createTestAccount(database, core);
    const key = { addressId: address.id, networkId: network.id };
    const tx = await createTxRecord({ address, network, nonce: 1, status: TxStatus.EXECUTED, hash: '0xearlier' });
    const future = await createTxRecord({ address, network, nonce: 3, status: TxStatus.PENDING, hash: '0xfuture' });

    const otherChain = await seedNetwork(database, { definitionKey: 'Ethereum Mainnet', selected: true });
    const otherAccount = await createTestAccount(database, { ...otherChain, selected: false });
    const otherTx = await createTxRecord({ ...otherAccount, nonce: 1, status: TxStatus.PENDING, hash: '0xother_chain' });
    expect(otherChain.network.chainId).toBe(network.chainId);

    const eventBus = new InMemoryEventBus<CoreEventMap>();
    const service = new TxSyncService({ db: database, now: Date.now, eventBus, transactionService });
    const activeKeys = await service.scanActiveKeys();
    expect(activeKeys).toHaveLength(2);
    expect(activeKeys).toEqual(
      expect.arrayContaining([
        { key, nextPollKind: 'high' },
        { key: { addressId: otherAccount.address.id, networkId: otherChain.network.id }, nextPollKind: 'high' },
      ]),
    );

    const provider = new StubChainProvider(network);
    jest.spyOn(provider.rpc, 'batch').mockImplementation(async (requests) =>
      requests.map(({ method, params }) => {
        if (method === 'cfx_getNextNonce') return '0x2';
        if (method === 'cfx_getTransactionReceipt' && Array.isArray(params)) {
          return params[0] === tx.hash ? { outcomeStatus: '0x0', epochNumber: '0xa' } : null;
        }
        throw new Error(method);
      }),
    );
    jest.spyOn(provider.rpc, 'request').mockResolvedValue({ latestFinalized: '0xa' });

    const finalized = database.get<Tx>(TableName.Tx).query(Q.where('status', TxStatus.FINALIZED));
    const updates: CoreEventMap['tx/updated'][] = [];
    let finalizedIdsAtUpdate: Promise<string[]> | undefined;
    eventBus.on('tx/updated', (event) => {
      updates.push(event);
      finalizedIdsAtUpdate = finalized.fetchIds();
    });

    await service.refreshKey({ ...key, provider });
    expect(updates).toMatchObject([{ key, txIds: [tx.id] }]);
    await expect(finalizedIdsAtUpdate).resolves.toEqual([tx.id]);
    expect(otherTx.status).toBe(TxStatus.PENDING);
    expect(future.status).toBe(TxStatus.PENDING);
  });

  it('resends only the latest EVM submission once the nonce gap closes, even if the original was saved last', async () => {
    const seeded = await seedNetwork(database, { definitionKey: 'Conflux eSpace' });
    const { address, network } = await createTestAccount(database, seeded);
    const tx = { address, network, nonce: 7, status: TxStatus.PENDING };
    const latest = await createTxRecord({ ...tx, hash: '0xbbb', raw: '0x22', sendAt: new Date(2000) });
    await createTxRecord({ ...tx, hash: '0xaaa', raw: '0x11', sendAt: new Date(1000) });

    const provider = new StubChainProvider(network);
    const service = new TxSyncService({ db: database, now: Date.now, transactionService });
    const refresh = () => service.refreshKey({ addressId: address.id, networkId: network.id, provider });
    let pending = '0x6';
    let latestInPool = false;
    jest.spyOn(provider.rpc, 'batch').mockImplementation(async (requests) =>
      requests.map(({ method, params }) => {
        if (method === 'eth_getTransactionReceipt') return null;
        if (method === 'eth_getTransactionCount' && Array.isArray(params)) return params[1] === 'pending' ? pending : '0x6';
        if (method === 'eth_getTransactionByHash' && Array.isArray(params)) return latestInPool && params[0] === latest.hash ? {} : null;
        throw new Error(method);
      }),
    );
    const send = jest.spyOn(provider.rpc, 'request').mockResolvedValue(latest.hash);

    await refresh();
    pending = '0x8';
    latestInPool = true;
    await refresh();
    expect(send).not.toHaveBeenCalled();

    pending = '0x7';
    latestInPool = false;
    await refresh();
    expect(send.mock.calls).toEqual([['eth_sendRawTransaction', ['0x22']]]);
    expect(latest.resendCount).toBe(1);
  });

  it('only resends a missing Core Space transaction while its epoch is valid', async () => {
    const { address, network } = await createTestAccount(database);
    const tx = await createTxRecord({ address, network, nonce: 1, status: TxStatus.PENDING, hash: '0xtx', epochHeight: '0x0' });
    const provider = new StubChainProvider(network);
    const service = new TxSyncService({ db: database, now: Date.now, transactionService });
    const refresh = () => service.refreshKey({ addressId: address.id, networkId: network.id, provider });

    let skipped = false;
    let currentEpoch = '0x64';
    jest.spyOn(provider.rpc, 'batch').mockImplementation(async (requests) =>
      requests.map(({ method }) => {
        if (method === 'cfx_getNextNonce') return '0x1';
        if (method === 'cfx_getTransactionReceipt') return null;
        if (method === 'cfx_getTransactionByHash') return { status: skipped ? '0x2' : null };
        throw new Error(method);
      }),
    );
    const sent: unknown[] = [];
    jest.spyOn(provider.rpc, 'request').mockImplementation(async (method, params) => {
      if (method === 'cfx_epochNumber') return currentEpoch;
      if (method === 'cfx_sendRawTransaction') {
        sent.push(params);
        return tx.hash;
      }
      throw new Error(method);
    });

    await refresh();
    expect(sent).toEqual([]);
    skipped = true;
    await refresh();
    expect(tx.resendCount).toBe(1);
    currentEpoch = '0x186a1';
    await refresh();
    expect(tx.status).toBe(TxStatus.DISCARDED);
    expect(sent).toEqual([['0xraw']]);
  });
});
