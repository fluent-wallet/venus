import type { ProviderRpcError, RequestArguments } from './types';

export class RpcError extends Error implements ProviderRpcError {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown, options?: ErrorOptions) {
    super(message, options);
    this.name = 'RpcError';
    this.code = code;
    this.data = data;
  }

  static from(cause: unknown): RpcError {
    return cause instanceof RpcError ? cause : new RpcError(-32603, 'An internal RPC error occurred.', undefined, { cause });
  }
}

export function validateRequest(args: RequestArguments): RequestArguments {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new RpcError(-32600, 'Request arguments must be an object.');
  }
  const { method, params } = args;
  if (typeof method !== 'string' || method.length === 0) {
    throw new RpcError(-32600, 'The request method must be a non-empty string.');
  }
  if (params !== undefined && (params === null || typeof params !== 'object')) {
    throw new RpcError(-32600, 'Request params must be an array or object.');
  }
  return params === undefined ? { method } : { method, params };
}
