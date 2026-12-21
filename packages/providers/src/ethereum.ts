import { createProviderEvents } from './events';
import { RpcError, validateRequest } from './shared';
import type {
  EthereumProvider,
  EthereumProviderController,
  EthereumProviderEvents,
  EthereumProviderOptions,
  EthereumProviderState,
  JsonRpcCallback,
  JsonRpcRequest,
  JsonRpcSuccess,
  ProviderRpcError,
  RequestArguments,
} from './types';

export function createEthereumProvider({ initialState, request: sendRequest }: EthereumProviderOptions): EthereumProviderController {
  let state: EthereumProviderState = { ...initialState, accounts: [...initialState.accounts] };
  const events = createProviderEvents<EthereumProvider, EthereumProviderEvents>(() => provider);

  async function request(args: RequestArguments): Promise<unknown> {
    try {
      return await sendRequest(validateRequest(args));
    } catch (cause) {
      throw RpcError.from(cause);
    }
  }

  function sendAsync(payload: JsonRpcRequest, callback: JsonRpcCallback): void {
    if (typeof callback !== 'function') throw new TypeError('The callback must be a function.');
    let id: JsonRpcRequest['id'] = null;
    const replyError = (cause: unknown) => {
      const error = RpcError.from(cause);
      callback(error, {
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
      id = requestId;
    } catch (cause) {
      replyError(cause);
      return;
    }

    // A page callback exception must not cause a second callback invocation.
    void request(payload).then((result) => callback(null, { id, jsonrpc: '2.0', result }), replyError);
  }

  function send(method: string, params?: RequestArguments['params']): Promise<JsonRpcSuccess>;
  function send(payload: JsonRpcRequest, callback: JsonRpcCallback): void;
  function send(
    methodOrPayload: string | JsonRpcRequest,
    paramsOrCallback?: RequestArguments['params'] | JsonRpcCallback,
  ): Promise<JsonRpcSuccess> | undefined {
    if (typeof methodOrPayload === 'string') {
      return request({ method: methodOrPayload, params: paramsOrCallback as RequestArguments['params'] }).then((result) => ({
        id: undefined,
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

  const provider: EthereumProvider = {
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
    request,
    isConnected: () => state.connected,
    enable: () => request({ method: 'eth_requestAccounts' }),
    send,
    sendAsync,
    on: events.on,
    removeListener: events.removeListener,
    removeAllListeners: events.removeAllListeners,
    emit: events.emit,
  };

  function updateState(nextState: EthereumProviderState, disconnectError?: ProviderRpcError): void {
    const previous = state;
    const previousNetworkVersion = provider.networkVersion;
    state = { ...nextState, accounts: [...nextState.accounts] };

    // The caller supplies a validated snapshot; publish it before page listeners run.
    if (nextState.connected && !previous.connected) {
      events.emit('connect', { chainId: nextState.chainId });
    } else if (!nextState.connected && previous.connected) {
      events.emit('disconnect', disconnectError ?? new RpcError(1013, 'The provider is disconnected.'));
    }
    if (nextState.chainId !== null && nextState.chainId !== previous.chainId) {
      events.emit('chainChanged', nextState.chainId);
    }
    const networkVersion = provider.networkVersion;
    if (networkVersion !== previousNetworkVersion) {
      events.emit('networkChanged', networkVersion);
    }
    if (state.accounts.length !== previous.accounts.length || state.accounts.some((account, index) => account !== previous.accounts[index])) {
      events.emit('accountsChanged', [...state.accounts]);
    }
  }

  return { provider, updateState };
}
