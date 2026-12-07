import { createConfluxProvider } from './conflux';
import { createEthereumProvider } from './ethereum';
import { installProviders } from './installProviders';
import { readProviderMessage } from './messages';
import { createRequestBridge } from './requestBridge';
import { RpcError } from './shared';
import type { ProviderDocumentMessage, ProviderInitialState, ProviderRequestMessage, RequestBridgeRequest } from './types';

type WebViewWindow = Window & { ReactNativeWebView?: { postMessage(data: string): void } };

function createConnectionClosedError() {
  return new RpcError(4900, 'The provider connection is closed.');
}

export function installInpage(initialState: ProviderInitialState): void {
  if (window.top !== window) return;
  const { origin, protocol } = window.location;
  const webView = (window as WebViewWindow).ReactNativeWebView;
  if (!webView || (protocol !== 'http:' && protocol !== 'https:')) return;

  installProviders((documentId) => {
    const postMessage = webView.postMessage.bind(webView);
    const openDocument = () => {
      const message: ProviderDocumentMessage = { type: 'bim-wallet:document-opened', origin, documentId };
      postMessage(JSON.stringify(message));
    };
    const sendRequest = (provider: keyof ProviderInitialState, request: RequestBridgeRequest) => {
      const message: ProviderRequestMessage = { type: 'bim-wallet:request', documentId, origin, provider, request };
      postMessage(JSON.stringify(message));
    };

    const ethereumRequests = createRequestBridge((request) => sendRequest('ethereum', request));
    const confluxRequests = createRequestBridge((request) => sendRequest('conflux', request));
    const ethereum = createEthereumProvider({ initialState: initialState.ethereum, request: ethereumRequests.request });
    const conflux = createConfluxProvider({ initialState: initialState.conflux, request: confluxRequests.request });
    const handlers = {
      ethereum: { handleResponse: ethereumRequests.handleResponse, updateState: ethereum.updateState },
      conflux: { handleResponse: confluxRequests.handleResponse, updateState: conflux.updateState },
    };

    window.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (event.source !== window || event.origin !== origin) return;
      const message = readProviderMessage(event.data, documentId);
      if (!message) return;

      const handler = handlers[message.provider];
      if (message.type === 'bim-wallet:response') handler.handleResponse(message.response);
      else handler.updateState(message.state);
    });

    window.addEventListener('pagehide', ({ persisted }) => {
      if (!persisted) return;
      ethereumRequests.cancelPending(createConnectionClosedError());
      confluxRequests.cancelPending(createConnectionClosedError());
    });
    window.addEventListener('pageshow', ({ persisted }) => {
      if (persisted) openDocument();
    });

    openDocument();
    return { ethereum: ethereum.provider, conflux: conflux.provider };
  });
}
