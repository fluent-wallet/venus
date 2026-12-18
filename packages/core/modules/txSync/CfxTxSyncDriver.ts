import { ExecutedStatus } from '@core/database/models/Tx/type';
import type { IChainRpc } from '@core/types';
import { MAX_EPOCH_NUMBER_OFFSET_IN_CORE } from '@core/utils/consts';
import { CFX_RPC, getConfirmationStatus, getExecutionTime } from './rpc';
import type { ExecutedTransaction, PendingState, TrackedTransaction, TxSyncDriver } from './TxSyncDriver';

export class CfxTxSyncDriver implements TxSyncDriver {
  constructor(private readonly rpc: IChainRpc) {}

  async getExecutedTransaction(transactions: TrackedTransaction[]): Promise<ExecutedTransaction | null> {
    const receipts = await this.rpc.batch<CFX.cfx_getTransactionReceiptResponse | null>(
      transactions.map(({ hash }) => ({ method: CFX_RPC.getTransactionReceipt, params: [hash] })),
    );
    // A skipped transaction (0x2) does not consume the nonce.
    const index = receipts.findIndex((r) => r?.outcomeStatus === '0x0' || r?.outcomeStatus === '0x1');
    const receipt = receipts[index];
    if (!receipt) return null;

    const [chain, executedAt] = await Promise.all([
      this.rpc.request<CFX.cfx_getStatusResponse>(CFX_RPC.getStatus, []),
      getExecutionTime(this.rpc, CFX_RPC.getBlockByHash, receipt.blockHash),
    ]);

    return {
      txId: transactions[index].txId,
      status: getConfirmationStatus(receipt.epochNumber, chain.latestConfirmed, chain.latestFinalized),
      executedStatus: receipt.outcomeStatus === '0x0' ? ExecutedStatus.SUCCEEDED : ExecutedStatus.FAILED,
      executedAt,
      err: receipt.txExecErrorMsg,
      receipt: {
        type: receipt.type ?? '0x0',
        blockHash: receipt.blockHash ?? null,
        transactionIndex: receipt.index ?? null,
        blockNumber: receipt.epochNumber ?? null,
        gasUsed: receipt.gasUsed ?? null,
        gasFee: receipt.gasFee ?? null,
        effectiveGasPrice: receipt.effectiveGasPrice ?? null,
        storageCollateralized: receipt.storageCollateralized ?? null,
        gasCoveredBySponsor: receipt.gasCoveredBySponsor ?? null,
        storageCoveredBySponsor: receipt.storageCoveredBySponsor ?? null,
        storageReleased: receipt.storageReleased?.length ? receipt.storageReleased : undefined,
        contractCreated: receipt.contractCreated ?? null,
      },
    };
  }

  async getAccountNonces(address: string) {
    const [latest, finalized] = await this.rpc.batch<string>([
      { method: CFX_RPC.getNextNonce, params: [address, 'latest_state'] },
      { method: CFX_RPC.getNextNonce, params: [address, 'latest_finalized'] },
    ]);
    return { latest: BigInt(latest), finalized: BigInt(finalized) };
  }

  async getPendingStates(transactions: TrackedTransaction[]): Promise<PendingState[]> {
    const results = await this.rpc.batch<CFX.cfx_getTransactionByHashResponse | null>(
      transactions.map(({ hash }) => ({ method: CFX_RPC.getTransactionByHash, params: [hash] })),
    );
    // A transaction in the pool or packed but not executed has a null status.
    return results.map((tx) => (tx === null || tx.status === '0x2' ? 'missing' : 'pending'));
  }

  async canResend(epochHeight: string | null): Promise<boolean> {
    if (!epochHeight) return false;
    const current = await this.rpc.request<string>(CFX_RPC.epochNumber, ['latest_state']);
    const distance = BigInt(current) - BigInt(epochHeight);
    return distance >= -MAX_EPOCH_NUMBER_OFFSET_IN_CORE && distance <= MAX_EPOCH_NUMBER_OFFSET_IN_CORE;
  }

  sendRawTransaction(raw: string): Promise<string> {
    return this.rpc.request<string>(CFX_RPC.sendRawTransaction, [raw]);
  }
}
