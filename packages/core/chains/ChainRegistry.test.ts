import 'reflect-metadata';
import { NetworkType } from '@core/utils/consts';
import { ChainRegistry } from './ChainRegistry';
import { createChainProvider } from './createChainProvider';

const createProvider = (networkType: NetworkType, chainId: string) => createChainProvider({ id: 'test-network', networkType, chainId, netId: Number(chainId) });

describe('ChainRegistry', () => {
  it('registers and retrieves providers by composite key', () => {
    const registry = new ChainRegistry();
    const conflux = createProvider(NetworkType.Conflux, '0x1');
    const ethereum = createProvider(NetworkType.Ethereum, '0x1');

    registry.register(conflux).register(ethereum);

    expect(registry.size).toBe(2);
    expect(registry.get('0x1', NetworkType.Conflux)).toBe(conflux);
    expect(registry.get('0x1', NetworkType.Ethereum)).toBe(ethereum);
    expect(registry.getByCaip2ChainId('conflux:cfxtest')).toBe(conflux);
    expect(registry.getByCaip2ChainId('eip155:1')).toBe(ethereum);
  });

  it('rejects duplicate chains across native chainId representations', () => {
    const registry = new ChainRegistry();
    const ethereum = createProvider(NetworkType.Ethereum, '0x1');

    registry.register(ethereum);
    expect(() => registry.register(createProvider(NetworkType.Ethereum, '0x1'))).toThrow('Chain already registered');
    expect(() => registry.register(createProvider(NetworkType.Ethereum, '1'))).toThrow('Chain already registered');
    expect(registry.getByCaip2ChainId('eip155:1')).toBe(ethereum);
    expect(registry.size).toBe(1);
  });

  it('returns undefined when provider missing', () => {
    const registry = new ChainRegistry();
    expect(registry.get('0x2', NetworkType.Conflux)).toBeUndefined();
    expect(registry.getByCaip2ChainId('eip155:2')).toBeUndefined();
  });

  it('filters providers by type', () => {
    const registry = new ChainRegistry();
    const confluxMainnet = createProvider(NetworkType.Conflux, '0x405');
    const confluxTestnet = createProvider(NetworkType.Conflux, '0x1');
    registry.register(confluxMainnet).register(confluxTestnet).register(createProvider(NetworkType.Ethereum, '0x1'));

    expect(registry.getByType(NetworkType.Conflux)).toEqual([confluxMainnet, confluxTestnet]);
  });

  it('checks presence using has()', () => {
    const registry = new ChainRegistry();
    registry.register(createProvider(NetworkType.Ethereum, '0x1'));

    expect(registry.has('0x1', NetworkType.Ethereum)).toBe(true);
    expect(registry.has('0x1', NetworkType.Conflux)).toBe(false);
  });

  it('returns a shallow copy from getAll()', () => {
    const registry = new ChainRegistry();
    const provider = createProvider(NetworkType.Ethereum, '0x1');
    registry.register(provider);

    const all = registry.getAll();
    expect(all).toEqual([provider]);

    all.push(createProvider(NetworkType.Conflux, '0x2'));
    expect(registry.size).toBe(1);
  });
});
