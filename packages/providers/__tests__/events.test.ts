import { expect, it, vi } from 'vitest';
import { createEthereumProvider } from '../src/ethereum';
import type { EthereumProvider } from '../src/types';

const initialState = { connected: true, chainId: '0x1', accounts: [] } as const;

it('removes the last duplicate listener and preserves callback context and chaining', () => {
  const { provider } = createEthereumProvider({ initialState, request: async () => null });
  const calls: string[] = [];
  function listener(this: EthereumProvider, chainId: string) {
    expect(this).toBe(provider);
    calls.push(chainId);
  }
  expect(
    provider
      .on('chainChanged', listener)
      .on('chainChanged', () => calls.push('middle'))
      .on('chainChanged', listener),
  ).toBe(provider);
  expect(provider.removeListener('chainChanged', listener)).toBe(provider);
  expect(provider.emit('chainChanged', '0x1')).toBe(true);
  expect(calls).toEqual(['0x1', 'middle']);
  expect(provider.removeAllListeners('chainChanged')).toBe(provider);
  expect(provider.emit('chainChanged', '0x2')).toBe(false);
});

it('finishes the listener snapshot and reports listener failures asynchronously', () => {
  vi.useFakeTimers();
  try {
    const { provider } = createEthereumProvider({ initialState, request: async () => null });
    const error = new Error('Listener failed');
    const calls: string[] = [];
    const last = () => calls.push('last');
    provider.on('chainChanged', () => {
      calls.push('first');
      provider.removeListener('chainChanged', last);
      throw error;
    });
    provider.on('chainChanged', last);

    expect(provider.emit('chainChanged', '0x1')).toBe(true);
    expect(calls).toEqual(['first', 'last']);
    expect(() => vi.runOnlyPendingTimers()).toThrow(error);
  } finally {
    vi.useRealTimers();
  }
});
