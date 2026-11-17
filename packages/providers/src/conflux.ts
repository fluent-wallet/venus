import { createProviderEvents } from './events';
import { RpcError, validateRequest } from './shared';
import type {
  ConfluxProvider,
  ConfluxProviderController,
  ConfluxProviderEvents,
  ConfluxProviderOptions,
  ConfluxProviderState,
  JsonRpcCallback,
  JsonRpcRequest,
  JsonRpcSuccess,
  ProviderRpcError,
  RequestArguments,
} from './types';

export function createConfluxProvider({ request: sendRequest }: ConfluxProviderOptions): ConfluxProviderController {
  let state: ConfluxProviderState = { connected: false, chainId: null, accounts: [] };
  let initialized = false;
  let nextLegacyId = 1;
  const events = createProviderEvents<ConfluxProvider, ConfluxProviderEvents>(() => provider);

  async function forwardRequest(args: RequestArguments): Promise<unknown> {
    return sendRequest(validateRequest(args));
  }

  async function request(args: RequestArguments): Promise<unknown> {
    try {
      return await forwardRequest(args);
    } catch (cause) {
      throw RpcError.from(cause);
    }
  }

  function sendAsync(payload: JsonRpcRequest, callback: JsonRpcCallback): void {
    if (typeof callback !== 'function') throw new TypeError('The callback must be a function.');
    let id: JsonRpcRequest['id'] = null;
    const replyError = (cause: unknown) => {
      const error = RpcError.from(cause);
      callback(cause instanceof RpcError ? null : error, {
        id,
        jsonrpc: '2.0',
        error: { code: error.code, message: error.message, data: error.data },
      });
    };
    try {
      const requestId = payload?.id;
      if (requestId !== undefined && requestId !== null && typeof requestId !== 'string' && !(typeof requestId === 'number' && Number.isFinite(requestId))) {
        throw new RpcError(-32600, 'The request id must be a string, number, or null.');
      }
      id = requestId ?? nextLegacyId++;
    } catch (cause) {
      replyError(cause);
      return;
    }

    // Keep RPC failures distinct from transport exceptions for Fluent callbacks.
    void forwardRequest(payload).then((result) => callback(null, { id, jsonrpc: '2.0', result }), replyError);
  }

  function send(method: string, params?: RequestArguments['params']): Promise<JsonRpcSuccess>;
  function send(payload: JsonRpcRequest, callback: JsonRpcCallback): void;
  function send(
    methodOrPayload: string | JsonRpcRequest,
    paramsOrCallback?: RequestArguments['params'] | JsonRpcCallback,
  ): Promise<JsonRpcSuccess> | undefined {
    if (typeof methodOrPayload === 'string') {
      const id = nextLegacyId++;
      return request({ method: methodOrPayload, params: paramsOrCallback as RequestArguments['params'] }).then((result) => ({
        id,
        jsonrpc: '2.0',
        result,
      }));
    }
    if (typeof paramsOrCallback === 'function') {
      sendAsync(methodOrPayload, paramsOrCallback as JsonRpcCallback);
      return;
    }
    throw new TypeError('Synchronous send(payload) is not supported. Use request or sendAsync.');
  }

  const provider: ConfluxProvider = {
    get chainId() {
      return state.chainId;
    },
    get networkVersion() {
      return state.chainId === null ? null : BigInt(state.chainId).toString(10);
    },
    get selectedAddress() {
      return state.accounts[0] ?? null;
    },
    isMetaMask: true,
    isFluent: true,
    request,
    isConnected: () => state.connected,
    enable: () => request({ method: 'wallet_requestAccounts' }),
    send,
    sendAsync,
    on: events.on,
    removeListener: events.removeListener,
    removeAllListeners: events.removeAllListeners,
    emit: events.emit,
  };

  function updateState(nextState: ConfluxProviderState, disconnectError?: ProviderRpcError): void {
    const previous = state;
    const wasInitialized = initialized;
    state = { ...nextState, accounts: [...nextState.accounts] };
    initialized = true;

    // The caller supplies a validated snapshot; publish it before page listeners run.
    if (nextState.connected && !previous.connected) {
      events.emit('connect', { chainId: nextState.chainId, networkId: Number(BigInt(nextState.chainId)) });
    } else if (!nextState.connected && previous.connected) {
      events.emit('disconnect', disconnectError ?? new RpcError(1013, 'The provider is disconnected.'));
    }
    if (wasInitialized && nextState.chainId !== null && nextState.chainId !== previous.chainId) {
      events.emit('chainChanged', nextState.chainId);
    }
    if (
      wasInitialized &&
      (state.accounts.length !== previous.accounts.length || state.accounts.some((account, index) => account !== previous.accounts[index]))
    ) {
      events.emit('accountsChanged', [...state.accounts]);
    }
  }

  return { provider, updateState };
}
