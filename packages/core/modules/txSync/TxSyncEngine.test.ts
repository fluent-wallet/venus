import 'reflect-metadata';

import { ExecutedStatus, TxStatus } from '@core/database/models/Tx/type';
import { StubChainProvider } from '@core/testUtils/mocks/chainProviders';
import { NetworkType } from '@core/types';
import { ProcessErrorType } from '@core/utils/eth';
import { createTxSyncDriver } from './TxSyncDriver';
import { syncNonceGroup } from './TxSyncEngine';

describe('syncNonceGroup', () => {
  const group = {
    nonce: 7,
    hiddenTxIds: new Set(['original']),
    transactions: [
      { txId: 'cancel', hash: '0xbbb' },
      { txId: 'original', hash: '0xaaa' },
    ],
  };

  it('keeps both hashes until the failed execution that consumed the nonce is final', async () => {
    const provider = new StubChainProvider({ networkType: NetworkType.Ethereum, chainId: '0x1' });
    const driver = createTxSyncDriver(provider);
    let safe = '0xf';
    let finalized = '0xf';
    jest.spyOn(provider.rpc, 'batch').mockImplementation(async (requests) =>
      requests.map(({ method, params }) => {
        const [value] = Array.isArray(params) ? params : [];
        if (method === 'eth_getTransactionReceipt') return value === '0xaaa' ? { status: '0x0', blockNumber: '0x10' } : null;
        if (method === 'eth_getBlockByNumber') return { number: value === 'safe' ? safe : finalized };
        throw new Error(method);
      }),
    );

    const refresh = () => syncNonceGroup(driver, '0xaddr', group);
    expect(await refresh()).toMatchObject([
      { txId: 'cancel', status: TxStatus.TEMP_REPLACED },
      { txId: 'original', status: TxStatus.EXECUTED, executedStatus: ExecutedStatus.FAILED },
    ]);
    safe = '0x10';
    expect((await refresh())[1].status).toBe(TxStatus.CONFIRMED);

    finalized = '0x10';
    expect(await refresh()).toMatchObject([
      { txId: 'cancel', status: TxStatus.REPLACED, hiddenByReplacement: true },
      { txId: 'original', status: TxStatus.FINALIZED, errorType: ProcessErrorType.executeFailed },
    ]);
  });

  it('waits for a finalized nonce before declaring an unknown replacement permanent', async () => {
    const provider = new StubChainProvider({ networkType: NetworkType.Ethereum, chainId: '0x1' });
    const driver = createTxSyncDriver(provider);
    let finalized = '0x7';
    jest.spyOn(provider.rpc, 'batch').mockImplementation(async (requests) =>
      requests.map(({ method, params }) => {
        if (method === 'eth_getTransactionReceipt') return null;
        if (method === 'eth_getTransactionCount' && Array.isArray(params)) return params[1] === 'finalized' ? finalized : '0x8';
        throw new Error(method);
      }),
    );

    const refresh = () => syncNonceGroup(driver, '0xaddr', group);
    expect((await refresh()).map((tx) => tx.status)).toEqual([TxStatus.TEMP_REPLACED, TxStatus.TEMP_REPLACED]);
    finalized = '0x8';
    expect((await refresh()).map((tx) => tx.status)).toEqual([TxStatus.REPLACED, TxStatus.REPLACED]);
  });
});
