import { ExecutedStatus } from '@core/database/models/Tx/type';
import type { IChainRpc } from '@core/types';
import type { Rpc as EvmReceipt } from 'ox/TransactionReceipt';
import { EVM_RPC, getConfirmationStatus, getExecutionTime } from './rpc';
import type { ExecutedTransaction, PendingState, TrackedTransaction, TxSyncDriver } from './TxSyncDriver';

export class EvmTxSyncDriver implements TxSyncDriver {
  constructor(private readonly rpc: IChainRpc) {}

  async getExecutedTransaction(transactions: TrackedTransaction[]): Promise<ExecutedTransaction | null> {
    const receipts = await this.rpc.batch<EvmReceipt | null>(transactions.map(({ hash }) => ({ method: EVM_RPC.getTransactionReceipt, params: [hash] })));
    const index = receipts.findIndex((r) => r?.status === '0x1' || r?.status === '0x0');
    const receipt = receipts[index];
    if (!receipt) return null;

    const [blocks, executedAt] = await Promise.all([
      this.rpc.batch<{ number: string } | null>([
        { method: EVM_RPC.getBlockByNumber, params: ['safe', false] },
        { method: EVM_RPC.getBlockByNumber, params: ['finalized', false] },
      ]),
      getExecutionTime(this.rpc, EVM_RPC.getBlockByHash, receipt.blockHash),
    ]);

    return {
      txId: transactions[index].txId,
      status: getConfirmationStatus(receipt.blockNumber, blocks[0]?.number, blocks[1]?.number),
      executedStatus: receipt.status === '0x1' ? ExecutedStatus.SUCCEEDED : ExecutedStatus.FAILED,
      executedAt,
      receipt: {
        cumulativeGasUsed: receipt.cumulativeGasUsed ?? null,
        effectiveGasPrice: receipt.effectiveGasPrice ?? null,
        type: receipt.type ?? '0x0',
        blockHash: receipt.blockHash ?? null,
        transactionIndex: receipt.transactionIndex ?? null,
        blockNumber: receipt.blockNumber ?? null,
        gasUsed: receipt.gasUsed ?? null,
        contractCreated: receipt.contractAddress ?? null,
      },
    };
  }

  async getAccountNonces(address: string) {
    const [latest, finalized, pending] = await this.rpc.batch<string>([
      { method: EVM_RPC.getTransactionCount, params: [address, 'latest'] },
      { method: EVM_RPC.getTransactionCount, params: [address, 'finalized'] },
      { method: EVM_RPC.getTransactionCount, params: [address, 'pending'] },
    ]);
    return { latest: BigInt(latest), finalized: BigInt(finalized), pending: BigInt(pending) };
  }

  async getPendingStates(transactions: TrackedTransaction[]): Promise<PendingState[]> {
    const results = await this.rpc.batch(transactions.map(({ hash }) => ({ method: EVM_RPC.getTransactionByHash, params: [hash] })));
    return results.map((tx) => (tx === null ? 'missing' : 'pending'));
  }

  sendRawTransaction(raw: string): Promise<string> {
    return this.rpc.request<string>(EVM_RPC.sendRawTransaction, [raw]);
  }
}
