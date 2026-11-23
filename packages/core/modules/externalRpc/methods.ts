import type { ExternalRpcHandler, ExternalRpcMethod } from './types';

export function createMethodMap(...groups: readonly (readonly ExternalRpcMethod[])[]): ReadonlyMap<string, ExternalRpcHandler> {
  const methods = new Map<string, ExternalRpcHandler>();
  for (const group of groups) {
    for (const [name, handler] of group) {
      if (methods.has(name)) throw new Error(`Duplicate external RPC method: ${name}`);
      methods.set(name, handler);
    }
  }
  return methods;
}

export function createNodeQueryMethod(method: string): ExternalRpcMethod {
  return [method, ({ target, params }) => target.chainProvider.rpc.request(method, params)];
}
