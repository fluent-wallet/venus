import { expect, it, vi } from 'vitest';
import { createConfluxProvider } from '../src/conflux';
import { createEthereumProvider } from '../src/ethereum';
import { createRequestBridge } from '../src/requestBridge';
import { RpcError } from '../src/shared';
import type { RequestBridgeRequest } from '../src/types';

it('isolates instances and matches responses that arrive out of order', async () => {
  const ethereumMessages: RequestBridgeRequest[] = [];
  const confluxMessages: RequestBridgeRequest[] = [];
  const ethereumRequests = createRequestBridge((request) => ethereumMessages.push(request));
  const confluxRequests = createRequestBridge((request) => confluxMessages.push(request));
  const ethereum = createEthereumProvider({
    initialState: { connected: true, chainId: '0x1', accounts: [] },
    request: ethereumRequests.request,
  });
  const conflux = createConfluxProvider({
    initialState: { connected: true, chainId: '0x405', accounts: [] },
    request: confluxRequests.request,
  });
  const first = ethereum.provider.request({ method: 'same_method' });
  const second = ethereum.provider.request({ method: 'same_method' });
  const third = conflux.provider.request({ method: 'same_method' });
  expect(ethereumMessages).toHaveLength(2);
  expect(confluxMessages).toHaveLength(1);
  expect(ethereumMessages[0].id).toBe(confluxMessages[0].id);
  confluxRequests.handleResponse({ id: confluxMessages[0].id, jsonrpc: '2.0', result: 'conflux' });
  ethereumRequests.handleResponse({ id: ethereumMessages[1].id, jsonrpc: '2.0', result: 'ethereum-second' });
  ethereumRequests.handleResponse({ id: ethereumMessages[0].id, jsonrpc: '2.0', result: 'ethereum-first' });
  await expect(Promise.all([first, second, third])).resolves.toEqual(['ethereum-first', 'ethereum-second', 'conflux']);
});

it('accepts synchronous responses and preserves RPC errors and send exceptions', async () => {
  const cause = new DOMException('Aborted', 'AbortError');
  const bridge = createRequestBridge((request) => {
    if (request.method === 'transport_failure') throw cause;
    bridge.handleResponse(
      request.method === 'rpc_failure'
        ? { id: request.id, jsonrpc: '2.0', error: { code: 4200, message: 'Unsupported method', data: 'test-only' } }
        : { id: request.id, jsonrpc: '2.0', result: '0x1' },
    );
  });
  await expect(bridge.request({ method: 'eth_chainId' })).resolves.toBe('0x1');
  const error = await bridge.request({ method: 'rpc_failure' }).catch((error: unknown) => error);
  expect(error).toBeInstanceOf(RpcError);
  expect(error).toMatchObject({ code: 4200, message: 'Unsupported method', data: 'test-only' });
  await expect(bridge.request({ method: 'transport_failure' })).rejects.toBe(cause);
});

it('rejects pending requests on cancellation and can handle new requests', async () => {
  const send = vi.fn<(request: RequestBridgeRequest) => void>();
  const bridge = createRequestBridge(send);
  const requests = [bridge.request({ method: 'first' }), bridge.request({ method: 'second' })];
  const reason = new RpcError(4900, 'The provider connection is closed.');
  bridge.cancelPending(reason);
  await Promise.all(requests.map((request) => expect(request).rejects.toBe(reason)));
  const nextRequest = bridge.request({ method: 'third' });
  bridge.handleResponse({ id: send.mock.calls[0][0].id, jsonrpc: '2.0', result: 'late response' });
  bridge.handleResponse({ id: send.mock.calls[2][0].id, jsonrpc: '2.0', result: '0x1' });
  await expect(nextRequest).resolves.toBe('0x1');
});
