import type { ExecutedStatus, Receipt, TxStatus } from '@core/database/models/Tx/type';
import { type IChainProvider, NetworkType } from '@core/types';
import { CfxTxSyncDriver } from './CfxTxSyncDriver';
import { EvmTxSyncDriver } from './EvmTxSyncDriver';

export type TrackedTransaction = {
  txId: string;
  hash: string;
};

export type ExecutedTransaction = {
  txId: string;
  status: TxStatus.EXECUTED | TxStatus.CONFIRMED | TxStatus.FINALIZED;
  executedStatus: ExecutedStatus;
  receipt: Receipt;
  executedAt: Date | null;
  err?: string | null;
};

export type PendingState = 'pending' | 'missing';

export interface TxSyncDriver {
  getExecutedTransaction(transactions: TrackedTransaction[]): Promise<ExecutedTransaction | null>;
  getAccountNonces(address: string): Promise<{ latest: bigint; finalized: bigint; pending?: bigint }>;
  getPendingStates(transactions: TrackedTransaction[]): Promise<PendingState[]>;
  canResend?(epochHeight: string | null): Promise<boolean>;
  sendRawTransaction(raw: string): Promise<string>;
}

export function createTxSyncDriver(provider: IChainProvider): TxSyncDriver {
  switch (provider.networkType) {
    case NetworkType.Ethereum:
      return new EvmTxSyncDriver(provider.rpc);
    case NetworkType.Conflux:
      return new CfxTxSyncDriver(provider.rpc);
    default:
      throw new Error(`TxSyncDriver: unsupported networkType: ${String(provider.networkType)}`);
  }
}
