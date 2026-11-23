import { CoreError, EXTERNAL_RPC_INVALID_PARAMS } from '@core/errors';

function invalidParams(): CoreError {
  return new CoreError({ code: EXTERNAL_RPC_INVALID_PARAMS, message: 'Invalid JSON-RPC request parameters.' });
}

export function assertRpcParams(params: unknown): asserts params is object | undefined {
  if (params !== undefined && (params === null || typeof params !== 'object')) throw invalidParams();
}

export function assertNoParams(params?: object): void {
  if (params !== undefined && Object.keys(params).length > 0) throw invalidParams();
}
