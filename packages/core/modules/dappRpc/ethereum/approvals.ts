import { APPROVAL_NOT_FOUND, CoreError } from '@core/errors';
import type { AuthReason } from '@core/modules/auth/reasons';
import type { SigningService } from '@core/services';
import type { EvmSignableMessage, EvmTypedDataV4 } from '@core/services/transaction';
import type { EvmRpcTransactionRequest, ISigner } from '@core/types';
import { NetworkType } from '@core/utils/consts';
import type { ApprovalService } from '../../approvals';
import type { RpcAccount, RpcRequestInfo } from '../types';

type EthereumApprovalData = RpcAccount & RpcRequestInfo & { authReason: AuthReason };

export type EthereumSignatureApproval = EthereumApprovalData &
  (
    | { type: 'signature'; method: 'personal_sign'; message: EvmSignableMessage }
    | { type: 'signature'; method: 'eth_signTypedData_v4'; message: EvmTypedDataV4['message'] | undefined }
  );

export type EthereumTransactionApproval = EthereumApprovalData & {
  type: 'transaction';
  method: string;
  params: unknown;
  isContract: boolean;
  pendingLimitReached: boolean;
};
export type EthereumOperationApproval = EthereumSignatureApproval | EthereumTransactionApproval;

export type EthereumApprovalInput = {
  transaction?: Pick<EvmRpcTransactionRequest, 'data' | 'gas' | 'nonce' | 'gasPrice' | 'maxFeePerGas' | 'maxPriorityFeePerGas' | 'type'>;
  signal?: AbortSignal;
};
export type ApprovedEthereumOperation = EthereumApprovalInput & { signer: ISigner };

export function createEthereumApprovalHandler(approvals: ApprovalService, signing: Pick<SigningService, 'getSigner'>) {
  return async (approvalId: string, data: EthereumApprovalInput = {}): Promise<void> => {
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

    // Authentication cancellation leaves the original approval pending.
    const signer = await signing.getSigner(request.account.id, request.address.addressId, { reason: request.authReason });
    await approvals.approve({ approvalId, data: { ...data, signer } satisfies ApprovedEthereumOperation });
  };
}
