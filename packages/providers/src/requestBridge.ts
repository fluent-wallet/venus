import { RpcError } from './shared';
import type { RequestBridge, RequestBridgeRequest } from './types';

export function createRequestBridge(send: (request: RequestBridgeRequest) => void): RequestBridge {
  const pending = new Map<number, { resolve: (result: unknown) => void; reject: (reason: unknown) => void }>();
  let nextId = 1;

  return {
    request(args) {
      return new Promise((resolve, reject) => {
        const id = nextId++;
        // Register first because send may deliver a response synchronously.
        pending.set(id, { resolve, reject });
        try {
          send({ ...args, id, jsonrpc: '2.0' });
        } catch (cause) {
          pending.delete(id);
          reject(cause);
        }
      });
    },
    // The caller validates responses before passing them to the bridge.
    handleResponse(response) {
      const request = pending.get(response.id);
      if (!request) return;
      pending.delete(response.id);
      if ('error' in response) {
        const { code, message, data } = response.error;
        request.reject(new RpcError(code, message, data));
      } else {
        request.resolve(response.result);
      }
    },
    cancelPending() {
      const reason = new RpcError(4900, 'The provider connection is closed.');
      for (const request of pending.values()) request.reject(reason);
      pending.clear();
    },
  };
}
