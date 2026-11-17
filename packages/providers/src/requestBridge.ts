import { RpcError } from './shared';
import type { RequestBridge, RequestBridgeRequest } from './types';

export function createRequestBridge(send: (request: RequestBridgeRequest) => void): RequestBridge {
  const pending = new Map<number, { resolve: (result: unknown) => void; reject: (reason: unknown) => void }>();
  let nextId = 1;
  let closed = false;
  let closeReason: unknown;

  return {
    request(args) {
      if (closed) return Promise.reject(closeReason);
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
    // The WebView adapter validates responses before delivering them here.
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
    close(reason: unknown = new RpcError(4900, 'The provider connection is closed.')) {
      if (closed) return;
      closed = true;
      closeReason = reason;
      for (const request of pending.values()) request.reject(reason);
      pending.clear();
    },
  };
}
