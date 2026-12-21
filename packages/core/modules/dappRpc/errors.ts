import { CoreError, TX_INVALID_PARAMS } from '@core/errors';
import { NodeRpcError } from '@core/rpc/NodeRpcError';
import type { JsonRpcError } from '@core/types/rpc';

export const invalidRequestError = { code: -32600, message: 'The JSON sent is not a valid Request object.' } satisfies JsonRpcError;
export const methodNotFoundError = { code: -32601, message: 'The method does not exist / is not available.' } satisfies JsonRpcError;
export const invalidParamsError = { code: -32602, message: 'Invalid method parameter(s).' } satisfies JsonRpcError;

export class RpcRequestError extends Error {
  constructor(readonly rpcError: JsonRpcError) {
    super(rpcError.message);
    this.name = 'RpcRequestError';
  }
}

export function toRpcError(error: unknown): JsonRpcError {
  if (error instanceof RpcRequestError || error instanceof NodeRpcError) return error.rpcError;
  if (error instanceof CoreError && error.code === TX_INVALID_PARAMS) return { ...invalidParamsError, message: error.message };
  if (error instanceof CoreError && error.cause instanceof NodeRpcError) return error.cause.rpcError;
  return { code: -32603, message: 'Internal JSON-RPC error.' };
}
