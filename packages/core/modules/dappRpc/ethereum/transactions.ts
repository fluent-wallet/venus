import { AUTH_REASON } from '@core/modules/auth/reasons';
import type { AddressValidationService, TransactionService } from '@core/services';
import { getDappInfo } from '../dapp';
import { invalidParamsError, RpcRequestError } from '../errors';
import type { RequestApproval, RpcAccount, RpcMethod, RpcRequestInfo } from '../types';
import type { ApprovedEthereumTransaction, EthereumTransactionApproval } from './approvals';
import { parseTransactionParams } from './transactionParams';

type Dependencies<Info extends RpcRequestInfo> = {
  getAuthorizedAccount: (info: Info, requestedAddress: string) => Promise<RpcAccount>;
  transactions: Pick<TransactionService, 'sendDappTransaction' | 'isPendingTxsFull'>;
  addressValidation: Pick<AddressValidationService, 'isContractAddress'>;
};

const invalidTransactionParams = (message: string) => new RpcRequestError({ code: invalidParamsError.code, message });

export function createTransactionMethods<Info extends RpcRequestInfo>({
  getAuthorizedAccount,
  transactions,
  addressValidation,
}: Dependencies<Info>): readonly RpcMethod<Info>[] {
  async function sendTransaction(params: unknown, info: Info, requestApproval: RequestApproval): Promise<string> {
    if (!Array.isArray(params)) throw invalidTransactionParams('Invalid parameters: expected an array');
    const { transaction, chainId } = parseTransactionParams(params[0]);

    const connection = await getAuthorizedAccount(info, transaction.from);
    const { address, network } = connection;
    if (chainId !== undefined) {
      const expected = BigInt(network.chainId);
      if (BigInt(chainId) !== expected) {
        throw invalidTransactionParams(
          `Invalid transaction params: chainId must match the network client, got: ${chainId}, expected: 0x${expected.toString(16)}`,
        );
      }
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
      transaction,
      pendingLimitReached,
      isContract,
    };

    return requestApproval({
      request,
      onApprove: ({ signer, transaction: confirmed, signal }: ApprovedEthereumTransaction) =>
        transactions.sendDappTransaction({
          addressId: address.addressId,
          request: confirmed,
          dapp: getDappInfo(request),
          signer,
          signal,
        }),
    });
  }

  return [['eth_sendTransaction', sendTransaction]];
}
