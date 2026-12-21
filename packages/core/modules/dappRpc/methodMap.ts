import type { RpcHandler, RpcMethod } from './types';

export function createMethodMap<RequestInfo>(...groups: readonly (readonly RpcMethod<RequestInfo>[])[]): ReadonlyMap<string, RpcHandler<RequestInfo>> {
  const methods = new Map<string, RpcHandler<RequestInfo>>();
  for (const group of groups) {
    for (const [name, handler] of group) {
      if (methods.has(name)) throw new Error(`Duplicate external RPC method: ${name}`);
      methods.set(name, handler);
    }
  }
  return methods;
}
