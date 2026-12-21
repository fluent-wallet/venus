import { expect, it, vi } from 'vitest';
import { createConfluxProvider } from '../src/conflux';
import { createEthereumProvider } from '../src/ethereum';
import { RpcError } from '../src/shared';
import type { JsonRpcCallback, JsonRpcFailure, JsonRpcSuccess } from '../src/types';

const initialState = { connected: false, chainId: null, accounts: [] } as const;

function callbackResult(invoke: (callback: JsonRpcCallback) => void): Promise<[unknown, JsonRpcSuccess | JsonRpcFailure]> {
  return new Promise((resolve) => invoke((error, response) => resolve([error, response])));
}

it('provides Fluent metadata and keeps requests, state, and listeners isolated from Ethereum', async () => {
  const request = vi.fn().mockResolvedValue([]);
  const conflux = createConfluxProvider({ initialState, request });
  const ethereum = createEthereumProvider({ initialState: { connected: true, chainId: '0x1', accounts: [] }, request: async () => 'ethereum' });
  await conflux.provider.enable();
  expect(request).toHaveBeenLastCalledWith({ method: 'wallet_requestAccounts' });
  expect(conflux.provider).toMatchObject({ isMetaMask: true, isFluent: true });
  request.mockResolvedValueOnce('conflux');
  const args = { method: 'same_method' };
  await expect(Promise.all([ethereum.provider.request(args), conflux.provider.request(args)])).resolves.toEqual(['ethereum', 'conflux']);

  const connected = vi.fn();
  const ethereumChanged = vi.fn();
  conflux.provider.on('connect', connected);
  ethereum.provider.on('chainChanged', ethereumChanged);
  ethereum.updateState({ connected: true, chainId: '0x1', accounts: [] });
  conflux.updateState({ connected: true, chainId: '0x405', accounts: ['cfxtest:test-only'] });
  expect(connected).toHaveBeenCalledWith({ chainId: '0x405', networkId: 1029 });
  expect(conflux.provider.networkVersion).toBe('1029');
  expect(conflux.provider.selectedAddress).toBe('cfxtest:test-only');
  conflux.updateState({ connected: true, chainId: '0x2', accounts: [] });
  expect(ethereum.provider.chainId).toBe('0x1');
  expect(ethereumChanged).not.toHaveBeenCalled();
  expect(conflux.provider.selectedAddress).toBeNull();
});

it('fills nullish legacy ids and distinguishes RPC failures from transport exceptions', async () => {
  const request = vi.fn().mockResolvedValue('0x405');
  const { provider } = createConfluxProvider({ initialState, request });
  const payload = Object.freeze({ id: 0, method: 'cfx_chainId' });
  expect(await callbackResult((callback) => provider.send(payload, callback))).toEqual([null, { id: 0, jsonrpc: '2.0', result: '0x405' }]);
  await expect(provider.send('cfx_chainId')).resolves.toMatchObject({ id: expect.any(Number), result: '0x405' });
  const [, response] = await callbackResult((callback) => provider.sendAsync({ id: null, method: 'cfx_chainId' }, callback));
  expect(response.id).toEqual(expect.any(Number));

  const rpcError = new RpcError(4200, 'Unsupported method', 'test-only');
  request.mockRejectedValue(rpcError);
  expect(await callbackResult((callback) => provider.sendAsync(payload, callback))).toEqual([
    null,
    { id: 0, jsonrpc: '2.0', error: { code: 4200, message: rpcError.message, data: rpcError.data } },
  ]);
  await expect(provider.send('unsupported')).rejects.toBe(rpcError);

  const cause = new DOMException('Aborted', 'AbortError');
  request.mockRejectedValue(cause);
  const [error, failure] = await callbackResult((callback) => provider.sendAsync(payload, callback));
  expect(error).toMatchObject({ code: -32603, cause });
  expect(failure).toMatchObject({ id: 0, error: { code: -32603 } });
});
