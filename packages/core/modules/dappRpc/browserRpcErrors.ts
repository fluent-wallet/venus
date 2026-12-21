import {
  APPROVAL_CANCELED,
  APPROVAL_EXPIRED,
  BROWSER_TAB_INACTIVE,
  CoreError,
  DAPP_ACCOUNT_UNAUTHORIZED,
  DAPP_NETWORK_NOT_FOUND,
  SWITCH_CHAIN_NOT_FOUND,
} from '@core/errors';
import { BSIM_ERROR_CANCEL } from '@core/hardware/bsim/constants';
import type { JsonRpcError } from '@core/types/rpc';
import { toRpcError } from './errors';

export function toEip1193RpcError(error: unknown): JsonRpcError {
  if (error instanceof CoreError) {
    switch (error.code) {
      case BROWSER_TAB_INACTIVE:
        return { code: -32002, message: 'The tab is not active' };
      case APPROVAL_CANCELED:
        if (error.context?.reason === 'rejected' || error.context?.reason === 'dismissed') {
          return { code: 4001, message: 'User rejected the request.' };
        }
        return { code: -32002, message: 'Resource unavailable.' };
      case APPROVAL_EXPIRED:
        return { code: -32002, message: 'Resource unavailable.' };
      case DAPP_NETWORK_NOT_FOUND:
        return { code: 4900, message: 'The provider is disconnected from all chains.' };
      case DAPP_ACCOUNT_UNAUTHORIZED:
        return { code: 4100, message: 'The requested account and/or method has not been authorized by the user.' };
      case SWITCH_CHAIN_NOT_FOUND:
        return { code: 4902, message: error.message };
    }
  }
  if (error && typeof error === 'object' && 'code' in error && error.code === BSIM_ERROR_CANCEL) {
    return { code: 4001, message: 'User rejected the request.' };
  }
  return toRpcError(error);
}
