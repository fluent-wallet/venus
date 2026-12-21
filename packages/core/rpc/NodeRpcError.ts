import { CHAIN_RPC_ERROR_RESPONSE, CoreError } from '@core/errors';
import type { JsonRpcError } from '@core/types/rpc';

export class NodeRpcError extends CoreError {
  readonly rpcError: JsonRpcError;

  constructor({ code, message, data }: JsonRpcError, context?: Record<string, unknown>) {
    super({ code: CHAIN_RPC_ERROR_RESPONSE, message: 'JSON-RPC error response.', context });
    this.rpcError = { code, message, ...(data === undefined ? {} : { data }) };
  }
}
