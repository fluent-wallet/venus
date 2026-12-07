import { SignType } from '@core/database/models/Signature/type';
import { AUTH_REASON } from '@core/modules/auth/reasons';
import type { Logger } from '@core/runtime/types';
import type { SigningHistoryService, SigningService } from '@core/services';
import { parseSignMessageParameters, parseSignTypedDataParameters } from '@core/services/transaction';
import { z } from 'zod';
import { getDappInfo } from '../dapp';
import { invalidParamsError, RpcRequestError } from '../errors';
import type { RequestApproval, RpcAccount, RpcMethod, RpcRequestInfo } from '../types';
import type { ApprovedEthereumOperation, EthereumSignatureApproval } from './approvals';

type Dependencies<Info extends RpcRequestInfo> = {
  getAuthorizedAccount: (info: Info, requestedAddress: string) => Promise<RpcAccount>;
  signing: Pick<SigningService, 'signPersonalMessage' | 'signTypedDataV4'>;
  signingHistory: Pick<SigningHistoryService, 'add'>;
  logger: Logger;
};

const domainChainId = z.union([z.number().int().nonnegative(), z.string().regex(/^(?:0x[0-9a-fA-F]+|[0-9]+)$/)]);

export function createSignatureMethods<Info extends RpcRequestInfo>({
  getAuthorizedAccount,
  signing,
  signingHistory,
  logger,
}: Dependencies<Info>): readonly RpcMethod<Info>[] {
  async function saveHistory(request: EthereumSignatureApproval, signType: SignType, message: string): Promise<void> {
    try {
      await signingHistory.add({ addressId: request.address.addressId, signType, message, dapp: getDappInfo(request) });
    } catch (error) {
      logger.warn('DappRpc:signing-history-failed', { error });
    }
  }

  async function personalSign(params: unknown, info: Info, requestApproval: RequestApproval): Promise<string> {
    const requestParams = params == null ? params : JSON.parse(JSON.stringify(params));
    const parsed = parseSignMessageParameters(requestParams);
    const connection = await getAuthorizedAccount(info, parsed.from);

    const request: EthereumSignatureApproval = {
      ...connection,
      origin: info.origin,
      metadata: info.metadata,
      type: 'signature',
      method: 'personal_sign',
      authReason: AUTH_REASON.SIGN_PERSONAL_MESSAGE,
      params: requestParams,
    };
    return requestApproval({
      request,
      onApprove: async (data) => {
        const { signer } = data as ApprovedEthereumOperation;
        const signature = await signing.signPersonalMessage({
          accountId: request.account.id,
          addressId: request.address.addressId,
          request: parsed,
          signer,
        });
        await saveHistory(request, SignType.STR, typeof parsed.message === 'string' ? parsed.message : parsed.message.raw);
        return signature;
      },
    });
  }

  async function signTypedDataV4(params: unknown, info: Info, requestApproval: RequestApproval): Promise<string> {
    const requestParams = params == null ? params : JSON.parse(JSON.stringify(params));
    const parsed = parseSignTypedDataParameters(requestParams);
    const connection = await getAuthorizedAccount(info, parsed.from);
    const chainId = parsed.typedData.domain.chainId;
    if (chainId != null) {
      const parsedChainId = domainChainId.safeParse(chainId);
      if (!parsedChainId.success) throw new RpcRequestError(invalidParamsError);
      if (BigInt(parsedChainId.data) !== BigInt(connection.network.chainId)) {
        throw new RpcRequestError({
          code: invalidParamsError.code,
          message: `Provided chainId "${BigInt(parsedChainId.data)}" must match the active chainId "${BigInt(connection.network.chainId)}"`,
        });
      }
    }

    const request: EthereumSignatureApproval = {
      ...connection,
      origin: info.origin,
      metadata: info.metadata,
      type: 'signature',
      method: 'eth_signTypedData_v4',
      authReason: AUTH_REASON.SIGN_TYPED_DATA_V4,
      params: requestParams,
    };
    return requestApproval({
      request,
      onApprove: async (data) => {
        const { signer } = data as ApprovedEthereumOperation;
        const signature = await signing.signTypedDataV4({
          accountId: request.account.id,
          addressId: request.address.addressId,
          request: parsed,
          signer,
        });
        await saveHistory(request, SignType.JSON, JSON.stringify(parsed.typedData));
        return signature;
      },
    });
  }

  return [
    ['personal_sign', personalSign],
    ['eth_signTypedData_v4', signTypedDataV4],
  ];
}
