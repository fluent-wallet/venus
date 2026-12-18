import { TxStatus } from '@core/database/models/Tx/type';
import type { IChainRpc } from '@core/types';

export const EVM_RPC = {
  getTransactionByHash: 'eth_getTransactionByHash',
  getTransactionReceipt: 'eth_getTransactionReceipt',
  getBlockByHash: 'eth_getBlockByHash',
  getBlockByNumber: 'eth_getBlockByNumber',
  getTransactionCount: 'eth_getTransactionCount',
  sendRawTransaction: 'eth_sendRawTransaction',
} as const;

export const CFX_RPC = {
  getTransactionByHash: 'cfx_getTransactionByHash',
  getTransactionReceipt: 'cfx_getTransactionReceipt',
  getBlockByHash: 'cfx_getBlockByHash',
  getStatus: 'cfx_getStatus',
  getNextNonce: 'cfx_getNextNonce',
  epochNumber: 'cfx_epochNumber',
  sendRawTransaction: 'cfx_sendRawTransaction',
} as const;

export function getConfirmationStatus(height?: string | null, confirmed?: string | null, finalized?: string | null) {
  if (height == null) return TxStatus.EXECUTED;
  const block = BigInt(height);
  if (finalized != null && block <= BigInt(finalized)) return TxStatus.FINALIZED;
  if (confirmed != null && block <= BigInt(confirmed)) return TxStatus.CONFIRMED;
  return TxStatus.EXECUTED;
}

export async function getExecutionTime(rpc: IChainRpc, method: string, blockHash?: string | null): Promise<Date | null> {
  if (!blockHash) return null;
  const block = await rpc.request<{ timestamp: string } | null>(method, [blockHash, false]);
  if (!block?.timestamp) return null;
  const seconds = Number(block.timestamp);
  return Number.isFinite(seconds) ? new Date(seconds * 1000) : null;
}
