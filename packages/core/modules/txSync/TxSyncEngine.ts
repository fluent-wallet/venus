import { ExecutedStatus, type Receipt, TxStatus } from '@core/database/models/Tx/type';
import { ProcessErrorType } from '@core/utils/eth';
import type { ExecutedTransaction, TrackedTransaction, TxSyncDriver } from './TxSyncDriver';

export type NonceGroup = {
  nonce: number;
  // Newest first, including originals hidden by a speed-up or cancellation.
  transactions: TrackedTransaction[];
  hiddenTxIds: Set<string>;
};

export type TxSyncUpdate = {
  txId: string;
  status: TxStatus;
  hiddenByReplacement?: boolean;
  executedStatus?: ExecutedStatus;
  receipt?: Receipt;
  executedAt?: Date | null;
  err?: string | null;
  errorType?: ProcessErrorType;
  resentAt?: Date;
};

export async function syncNonceGroup(driver: TxSyncDriver, address: string, group: NonceGroup): Promise<TxSyncUpdate[]> {
  const { nonce, transactions } = group;
  const executed = await driver.getExecutedTransaction(transactions);
  if (executed) return applyExecution(group, executed);

  const { latest, finalized, pending = latest } = await driver.getAccountNonces(address);
  if (nonce < latest) return transactions.map(({ txId }) => replaced(txId, nonce < finalized));
  if (nonce > pending) return [];

  const states = await driver.getPendingStates(transactions);
  return transactions.map(({ txId }, index) => {
    if (group.hiddenTxIds.size > 0 && index !== 0) {
      return { txId, status: TxStatus.TEMP_REPLACED, hiddenByReplacement: true };
    }
    return { txId, status: states[index] === 'missing' ? TxStatus.DISCARDED : TxStatus.PENDING, hiddenByReplacement: false };
  });
}

function replaced(txId: string, finalized: boolean): TxSyncUpdate {
  return finalized ? { txId, status: TxStatus.REPLACED, errorType: ProcessErrorType.replacedByAnotherTx } : { txId, status: TxStatus.TEMP_REPLACED };
}

function applyExecution({ transactions, hiddenTxIds }: NonceGroup, executed: ExecutedTransaction): TxSyncUpdate[] {
  const finalized = executed.status === TxStatus.FINALIZED;
  const failed = executed.executedStatus === ExecutedStatus.FAILED;
  return transactions.map(({ txId }) => {
    if (txId !== executed.txId) {
      return { ...replaced(txId, finalized), hiddenByReplacement: finalized || hiddenTxIds.size > 0 };
    }
    return {
      ...executed,
      err: failed ? (executed.err ?? 'tx failed') : null,
      errorType: failed ? ProcessErrorType.executeFailed : undefined,
      hiddenByReplacement: false,
    };
  });
}
