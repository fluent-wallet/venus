import { AUTH_REASON } from '@core/modules/auth/reasons';
import type { AddressValidationService, TransactionService } from '@core/services';
import { parseEvmRpcTransactionRequest } from '@core/services/transaction';
import { z } from 'zod';
import { getDappInfo } from '../dapp';
import { invalidParamsError, RpcRequestError } from '../errors';
import type { RequestApproval, RpcAccount, RpcMethod, RpcRequestInfo } from '../types';
import type { ApprovedEthereumOperation, EthereumTransactionApproval } from './approvals';

type Dependencies<Info extends RpcRequestInfo> = {
  getAuthorizedAccount: (info: Info, requestedAddress: string) => Promise<RpcAccount>;
  transactions: Pick<TransactionService, 'sendDappTransaction' | 'isPendingTxsFull'>;
  addressValidation: Pick<AddressValidationService, 'isContractAddress'>;
};

const quantity = z.string().regex(/^0x[0-9a-fA-F]+$/);

export function createTransactionMethods<Info extends RpcRequestInfo>({
  getAuthorizedAccount,
  transactions,
  addressValidation,
}: Dependencies<Info>): readonly RpcMethod<Info>[] {
  async function sendTransaction(params: unknown, info: Info, requestApproval: RequestApproval): Promise<string> {
    const requestParams = params == null ? params : JSON.parse(JSON.stringify(params));
    const transaction = parseEvmRpcTransactionRequest(requestParams);
    const connection = await getAuthorizedAccount(info, transaction.from);
    const { address, network } = connection;
    const chainId = Array.isArray(requestParams) ? requestParams[0]?.chainId : undefined;
    if (chainId !== undefined && (!quantity.safeParse(chainId).success || BigInt(chainId) !== BigInt(network.chainId))) {
      throw new RpcRequestError(invalidParamsError);
    }

    const [pendingLimitReached, isContract] = await Promise.all([
      transactions.isPendingTxsFull({ addressId: address.addressId }),
      transaction.to && transaction.data && transaction.data !== '0x'
        ? addressValidation.isContractAddress({ networkType: network.networkType, chainId: network.chainId, addressValue: transaction.to })
        : Promise.resolve(!transaction.to),
    ]);
    const request: EthereumTransactionApproval = {
      ...connection,
      origin: info.origin,
      metadata: info.metadata,
      type: 'transaction',
      method: 'eth_sendTransaction',
      authReason: AUTH_REASON.SIGN_TX,
      params: requestParams,
      pendingLimitReached,
      isContract,
    };

    return requestApproval({
      request,
      onApprove: async (data) => {
        const { signer, transaction: edits, signal } = data as ApprovedEthereumOperation;
        const approvedTransaction = parseEvmRpcTransactionRequest([{ ...transaction, ...edits }]);
        return transactions.sendDappTransaction({
          addressId: address.addressId,
          request: approvedTransaction,
          dapp: getDappInfo(request),
          signer,
          signal,
        });
      },
    });
  }

  return [['eth_sendTransaction', sendTransaction]];
}
