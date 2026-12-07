import { expect, it, vi } from 'vitest';
import { createEthereumProvider } from '../src/ethereum';
import { RpcError } from '../src/shared';
import type { EthereumProviderState, JsonRpcCallback, JsonRpcFailure, JsonRpcSuccess } from '../src/types';

const initialState = { connected: true, chainId: '0x1', accounts: [] } as const;

function callbackResult(invoke: (callback: JsonRpcCallback) => void): Promise<[unknown, JsonRpcSuccess | JsonRpcFailure]> {
  return new Promise((resolve) => invoke((error, response) => resolve([error, response])));
}

it('validates page requests and preserves results and explicit RPC errors', async () => {
  const error = new RpcError(4200, 'Unsupported method', 'test-only');
  const request = vi.fn().mockResolvedValueOnce({ value: 1 }).mockRejectedValueOnce(error);
  const { provider } = createEthereumProvider({ initialState, request });

  await expect(provider.request({ method: 'example', params: [] })).resolves.toEqual({ value: 1 });
  expect(request).toHaveBeenCalledWith({ method: 'example', params: [] });
  await expect(provider.request({ method: 'unsupported' })).rejects.toBe(error);
  await expect(provider.request({ method: '' })).rejects.toMatchObject({ code: -32600 });
  expect(request).toHaveBeenCalledTimes(2);
});

it('treats a coded transport exception as an internal error and retains its cause', async () => {
  const cause = new DOMException('The transport was aborted', 'AbortError');
  const { provider } = createEthereumProvider({
    initialState,
    request: async () => {
      throw cause;
    },
  });

  await expect(provider.request({ method: 'eth_chainId' })).rejects.toMatchObject({ code: -32603, cause });
  const payload = { id: 1, method: 'eth_chainId' };
  const pending = callbackResult((callback) => provider.sendAsync(payload, callback));
  payload.id = 2;
  const [error, response] = await pending;
  expect(error).toMatchObject({ code: -32603, cause });
  expect(response).toMatchObject({ id: 1, error: { code: -32603 } });
});

it('keeps Ethereum legacy calls and caller ids without inventing missing ids', async () => {
  const request = vi.fn().mockResolvedValue('0x1');
  const { provider } = createEthereumProvider({ initialState, request });
  const payload = Object.freeze({ id: 0, method: 'eth_chainId' });
  expect(await callbackResult((callback) => provider.send(payload, callback))).toEqual([null, { id: 0, jsonrpc: '2.0', result: '0x1' }]);
  await expect(provider.send('eth_chainId')).resolves.toEqual({ id: undefined, jsonrpc: '2.0', result: '0x1' });
  await provider.enable();
  expect(request).toHaveBeenLastCalledWith({ method: 'eth_requestAccounts' });
  expect(provider.isMetaMask).toBe(true);
  expect(provider).not.toHaveProperty('isFluent');
});

it('starts with its own initial snapshot and publishes later state before events', () => {
  const accounts = ['0xinitial'];
  const { provider, updateState } = createEthereumProvider({ initialState: { ...initialState, accounts }, request: async () => undefined });
  const other = createEthereumProvider({ initialState: { connected: false, chainId: null, accounts: [] }, request: async () => undefined });
  accounts.length = 0;
  expect(provider.isConnected()).toBe(true);
  expect(provider.chainId).toBe('0x1');
  expect(provider.networkVersion).toBe('1');
  expect(provider.selectedAddress).toBe('0xinitial');
  const observed: unknown[] = [];
  const networkChanges: unknown[] = [];
  provider.on('chainChanged', (chainId) => observed.push([chainId, provider.chainId, provider.selectedAddress]));
  provider.on('networkChanged', (networkVersion) => networkChanges.push([networkVersion, provider.chainId, provider.networkVersion, provider.selectedAddress]));
  const next: EthereumProviderState = { connected: true, chainId: '0x2', accounts: ['0xtest'] };
  updateState(next);
  updateState(next);
  expect(observed).toEqual([['0x2', '0x2', '0xtest']]);
  expect(networkChanges).toEqual([['2', '0x2', '2', '0xtest']]);
  expect(provider.networkVersion).toBe('2');
  expect(other.provider.chainId).toBeNull();

  provider.emit('chainChanged', '0x9');
  expect(provider.chainId).toBe('0x2');
  provider.removeAllListeners();
  updateState({ connected: false, chainId: null, accounts: [] });
  expect(provider.isConnected()).toBe(false);
  expect(provider.selectedAddress).toBeNull();
  expect(observed).toHaveLength(2);
});
