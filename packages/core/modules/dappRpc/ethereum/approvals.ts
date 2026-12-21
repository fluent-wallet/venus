import { APPROVAL_NOT_FOUND, CoreError } from '@core/errors';
import type { AuthReason } from '@core/modules/auth/reasons';
import type { SigningService } from '@core/services';
import type { EvmSignableMessage, EvmTypedDataV4 } from '@core/services/transaction';
import type { EvmRpcTransactionRequest, ISigner } from '@core/types';
import { NetworkType } from '@core/utils/consts';
import type { ApprovalService } from '../../approvals';
import type { RpcAccount, RpcRequestInfo } from '../types';
import { parseTransactionParams } from './transactionParams';

type EthereumApprovalData = RpcAccount & RpcRequestInfo & { authReason: AuthReason };

export type EthereumSignatureApproval = EthereumApprovalData &
  (
    | { type: 'signature'; method: 'personal_sign'; message: EvmSignableMessage }
    | { type: 'signature'; method: 'eth_signTypedData_v4'; message: EvmTypedDataV4['message'] | undefined }
  );

export type EthereumTransactionApproval = EthereumApprovalData & {
  type: 'transaction';
  method: 'eth_sendTransaction';
  transaction: EvmRpcTransactionRequest;
  isContract: boolean;
  pendingLimitReached: boolean;
};

export type EthereumOperationApproval = EthereumSignatureApproval | EthereumTransactionApproval;

export type EthereumTransactionApprovalInput = {
  transaction: EvmRpcTransactionRequest;
  signal?: AbortSignal;
};

export type ApprovedEthereumOperation = { signer: ISigner };
export type ApprovedEthereumTransaction = ApprovedEthereumOperation & EthereumTransactionApprovalInput;

export function createEthereumApprovalHandler(approvals: ApprovalService, signing: Pick<SigningService, 'getSigner'>) {
  return async (approvalId: string, data?: EthereumTransactionApprovalInput): Promise<void> => {
    const current = approvals.activeApproval;
    const request = current?.request as EthereumOperationApproval | undefined;
    if (
      current?.approvalId !== approvalId ||
      current.status !== 'pending' ||
      (request?.type !== 'signature' && request?.type !== 'transaction') ||
      request.network.networkType !== NetworkType.Ethereum
    ) {
      throw new CoreError({ code: APPROVAL_NOT_FOUND, message: 'The signing approval is no longer pending.' });
    }

    // Capture the confirmed transaction before waiting for authentication.
    const transaction = request.type === 'transaction' ? parseTransactionParams(data?.transaction).transaction : undefined;
    const signer = await signing.getSigner(request.account.id, request.address.addressId, { reason: request.authReason });
    const operation: ApprovedEthereumOperation | ApprovedEthereumTransaction = transaction ? { transaction, signer, signal: data?.signal } : { signer };
    await approvals.approve({ approvalId, data: operation });
  };
}
