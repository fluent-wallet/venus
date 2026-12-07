import { APPROVAL_CANCELED, APPROVAL_EXPIRED, CoreError, DAPP_ACCOUNT_UNAUTHORIZED, DAPP_NETWORK_NOT_FOUND } from '@core/errors';
import { BSIM_ERROR_CANCEL } from '@core/hardware/bsim/constants';
import type Client from '@reown/walletkit';
import { getSdkError } from '@walletconnect/utils';
import { toRpcError } from '../dappRpc/errors';

type SessionResponse = Parameters<Client['respondSessionRequest']>[0]['response'];
export type SessionResponseError = Extract<SessionResponse, { error: unknown }>['error'];

export const unauthorizedRequest = { code: 4100, message: 'The requested account and/or method has not been authorized by the user.' };
export const unrecognizedChain = { code: 4902, message: 'Unrecognized chain ID.' };
export const unsupportedMethod = { code: 4200, message: 'The requested method is not supported by this Ethereum provider.' };
const userRejectedRequest = { code: 4001, message: 'User rejected the request.' };

export function toWalletConnectRpcError(error: unknown): SessionResponseError {
  if (error instanceof CoreError) {
    switch (error.code) {
      case APPROVAL_EXPIRED:
        return { code: -32002, message: 'Resource unavailable.' };
      case APPROVAL_CANCELED:
        return error.context?.reason === 'rejected' || error.context?.reason === 'dismissed'
          ? userRejectedRequest
          : { code: -32002, message: 'Resource unavailable.' };
      case DAPP_NETWORK_NOT_FOUND:
        return unrecognizedChain;
      case DAPP_ACCOUNT_UNAUTHORIZED:
        return unauthorizedRequest;
    }
  }
  if (error && typeof error === 'object' && 'code' in error && error.code === BSIM_ERROR_CANCEL) return userRejectedRequest;

  // WalletKit declares string data, while its formatter accepts JSON error data.
  return toRpcError(error) as SessionResponseError;
}

export function toWalletConnectProposalError(error: unknown): { code: number; message: string } {
  if (error instanceof CoreError) {
    if (error.code === APPROVAL_CANCELED && (error.context?.reason === 'rejected' || error.context?.reason === 'dismissed'))
      return getSdkError('USER_REJECTED');
    if (error.code === DAPP_ACCOUNT_UNAUTHORIZED) return getSdkError('UNSUPPORTED_ACCOUNTS');
    if (error.code === DAPP_NETWORK_NOT_FOUND) return getSdkError('UNSUPPORTED_CHAINS');
    return toWalletConnectRpcError(error);
  }
  if (error && typeof error === 'object' && 'code' in error && 'message' in error && typeof error.code === 'number' && typeof error.message === 'string') {
    return { code: error.code, message: error.message };
  }
  return toRpcError(error);
}
