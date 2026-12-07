import { APPROVAL_NOT_FOUND, CoreError } from '@core/errors';
import type { AuthReason } from '@core/modules/auth/reasons';
import type { SigningService } from '@core/services';
import type { ISigner } from '@core/types';
import { NetworkType } from '@core/utils/consts';
import { z } from 'zod';
import type { ApprovalService } from '../../approvals';
import type { RpcAccount, RpcRequestInfo } from '../types';

type EthereumApprovalData = RpcAccount & RpcRequestInfo & { params: unknown; method: string; authReason: AuthReason };
export type EthereumSignatureApproval = EthereumApprovalData & { type: 'signature' };
export type EthereumTransactionApproval = EthereumApprovalData & { type: 'transaction'; isContract: boolean; pendingLimitReached: boolean };
export type EthereumOperationApproval = EthereumSignatureApproval | EthereumTransactionApproval;

const quantity = z.string().regex(/^0x[0-9a-fA-F]+$/);
const approvalInputSchema = z.object({
  transaction: z
    .object({
      data: z
        .string()
        .regex(/^0x(?:[0-9a-fA-F]{2})*$/)
        .optional(),
      gas: quantity.optional(),
      nonce: quantity.optional(),
      gasPrice: quantity.optional(),
      maxFeePerGas: quantity.optional(),
      maxPriorityFeePerGas: quantity.optional(),
      type: quantity.optional(),
    })
    .optional(),
  signal: z.custom<AbortSignal>((value) => value instanceof AbortSignal).optional(),
});

export type EthereumApprovalInput = z.output<typeof approvalInputSchema>;
export type ApprovedEthereumOperation = EthereumApprovalInput & { signer: ISigner };

export function createEthereumApprovalHandler(approvals: ApprovalService, signing: Pick<SigningService, 'getSigner'>) {
  return async (approvalId: string, data: unknown): Promise<void> => {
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

    const input = approvalInputSchema.parse(data ?? {});
    // Authentication cancellation leaves the original approval pending.
    const signer = await signing.getSigner(request.account.id, request.address.addressId, { reason: request.authReason });
    await approvals.approve({ approvalId, data: { ...input, signer } satisfies ApprovedEthereumOperation });
  };
}
