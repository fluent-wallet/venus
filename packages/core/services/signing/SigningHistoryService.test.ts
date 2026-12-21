import 'reflect-metadata';

import type { Database } from '@core/database';
import type { Address } from '@core/database/models/Address';
import type { Signature } from '@core/database/models/Signature';
import { SignatureFilterOption, SignType } from '@core/database/models/Signature/type';
import type { Tx } from '@core/database/models/Tx';
import { TxSource, TxStatus } from '@core/database/models/Tx/type';
import type { TxExtra } from '@core/database/models/TxExtra';
import type { TxPayload } from '@core/database/models/TxPayload';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import { type CoreEventMap, InMemoryEventBus } from '@core/modules/eventBus';
import type { Logger } from '@core/runtime/types';
import { createTestAccount, seedNetwork } from '@core/testUtils/fixtures';
import { createSilentLogger, mockDatabase } from '@core/testUtils/mocks';
import { Container } from 'inversify';
import { SigningHistoryService } from './SigningHistoryService';

describe('SigningHistoryService', () => {
  let container: Container;
  let database: Database;
  let logger: Logger;
  let eventBus: InMemoryEventBus<CoreEventMap>;

  const getService = () => container.get(SigningHistoryService);

  const createTx = async (params: { addressId: string; method?: string; extraMethod?: string | null; data?: string | null }): Promise<Tx> => {
    const { addressId, method = 'transfer', extraMethod = 'transfer', data = '0x' } = params;
    const address = await database.get<Address>(TableName.Address).find(addressId);
    const addressValue = await address.getValue();

    const payload = database.get<TxPayload>(TableName.TxPayload).prepareCreate((record) => {
      record.type = '2';
      record.accessList = null;
      record.maxFeePerGas = null;
      record.maxPriorityFeePerGas = null;
      record.from = addressValue;
      record.to = '0x0000000000000000000000000000000000000001';
      record.gasPrice = null;
      record.gasLimit = '21000';
      record.storageLimit = null;
      record.data = data;
      record.value = '0x1';
      record.nonce = 1;
      record.chainId = '1';
      record.epochHeight = null;
    });

    const extra = database.get<TxExtra>(TableName.TxExtra).prepareCreate((record) => {
      record.ok = false;
      record.contractCreation = false;
      record.simple = true;
      record.sendAction = null;
      record.contractInteraction = false;
      record.token20 = false;
      record.tokenNft = false;
      record.address = payload.to;
      record.method = extraMethod;
    });

    const tx = database.get<Tx>(TableName.Tx).prepareCreate((record) => {
      record.raw = '0xraw';
      record.hash = '0xtx';
      record.status = TxStatus.PENDING;
      record.executedStatus = null;
      record.receipt = null;
      record.executedAt = null;
      record.errorType = null;
      record.err = null;
      record.sendAt = new Date();
      record.resendAt = null;
      record.resendCount = null;
      record.pollingCount = null;
      record.confirmedNumber = null;
      record.isTempReplacedByInner = null;
      record.source = TxSource.SELF;
      record.method = method;
      record.address.set(address);
      record.txExtra.set(extra);
      record.txPayload.set(payload);
    });

    await database.write(async () => {
      await database.batch(payload, extra, tx);
    });

    return tx;
  };

  beforeEach(() => {
    container = new Container({ defaultScope: 'Transient' });
    database = mockDatabase();
    logger = createSilentLogger();
    jest.spyOn(logger, 'warn');
    eventBus = new InMemoryEventBus<CoreEventMap>({ assertSerializable: true });

    container.bind<Database>(CORE_IDENTIFIERS.DB).toConstantValue(database);
    container.bind(CORE_IDENTIFIERS.EVENT_BUS).toConstantValue(eventBus);
    container.bind(CORE_IDENTIFIERS.LOGGER).toConstantValue(logger);
    container.bind(SigningHistoryService).toSelf();
  });

  afterEach(() => {
    container.unbindAll();
    jest.clearAllMocks();
  });

  it('saves local message history and publishes a change after saving', async () => {
    const { network, assetRule } = await seedNetwork(database, { definitionKey: 'Ethereum Sepolia', selected: true });
    const { address } = await createTestAccount(database, { network, assetRule });
    const changedEvents: CoreEventMap['signature/changed'][] = [];

    eventBus.on('signature/changed', (payload) => changedEvents.push(payload));

    const signatureId = await getService().add({
      addressId: address.id,
      signType: SignType.STR,
      message: 'hello',
      dapp: { origin: 'https://example.com', name: 'Example', icon: null },
    });

    const record = await database.get<Signature>(TableName.Signature).find(signatureId);

    expect(record.signType).toBe(SignType.STR);
    expect(record.message).toBe('hello');
    expect(record.address.id).toBe(address.id);
    expect(record.dapp).toEqual({ origin: 'https://example.com', name: 'Example', icon: null });
    expect((await getService().list({ addressId: address.id }))[0].dapp).toEqual(record.dapp);
    expect(changedEvents).toEqual([
      {
        addressId: address.id,
        signatureId,
        reason: 'created',
      },
    ]);
  });

  it('classifies transaction history by signing type before a transaction is linked', async () => {
    const { address } = await createTestAccount(database);

    const signatureId = await getService().add({
      addressId: address.id,
      signType: SignType.TX,
    });

    const record = await database.get<Signature>(TableName.Signature).find(signatureId);

    expect(record.signType).toBe(SignType.TX);
    expect(record.message).toBeNull();
    const messageId = await getService().add({ addressId: address.id, signType: SignType.STR, message: 'hello' });

    expect(await getService().count({ addressId: address.id, filter: SignatureFilterOption.Transactions })).toBe(1);
    expect(await getService().count({ addressId: address.id, filter: SignatureFilterOption.Message })).toBe(1);
    expect((await getService().list({ addressId: address.id, filter: SignatureFilterOption.Transactions })).map((entry) => entry.id)).toEqual([signatureId]);
    expect((await getService().list({ addressId: address.id, filter: SignatureFilterOption.Message })).map((entry) => entry.id)).toEqual([messageId]);
  });

  it('logs a failed transaction link without rejecting the caller', async () => {
    await expect(getService().linkTransaction({ signatureId: 'missing', txId: 'tx' })).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith('SigningHistoryService:transaction-link-failed', {
      signatureId: 'missing',
      txId: 'tx',
      error: expect.any(Error),
    });
  });

  it('emits tx-linked event after linking a tx to a tx signature record', async () => {
    const { address } = await createTestAccount(database);
    const changedEvents: CoreEventMap['signature/changed'][] = [];
    const readsAfterEmit: Array<Promise<void>> = [];

    eventBus.on('signature/changed', (payload) => {
      changedEvents.push(payload);
      readsAfterEmit.push(
        (async () => {
          const signature = await database.get<Signature>(TableName.Signature).find(payload.signatureId);
          expect(signature.tx.id).toBeDefined();
          expect(signature.tx.id).toBe(payload.txId);
        })(),
      );
    });

    const signatureId = await getService().add({
      addressId: address.id,
      signType: SignType.TX,
    });
    const tx = await createTx({ addressId: address.id });

    expect(changedEvents).toEqual([]);

    await getService().linkTransaction({ signatureId, txId: tx.id });

    await Promise.all(readsAfterEmit);

    expect(changedEvents).toEqual([
      {
        addressId: address.id,
        signatureId,
        reason: 'tx-linked',
        txId: tx.id,
      },
    ]);
  });
});
