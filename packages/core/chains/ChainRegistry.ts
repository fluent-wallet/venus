import type { AnyChainProvider, ChainType, IChainRegistry } from '@core/types';
import { injectable } from 'inversify';

type RegistryKey = `${ChainType}:${string}`;

function toRegistryKey(networkType: ChainType, chainId: string): RegistryKey {
  return `${networkType}:${chainId}`;
}

@injectable()
export class ChainRegistry implements IChainRegistry {
  private readonly providers = new Map<RegistryKey, AnyChainProvider>();

  get size(): number {
    return this.providers.size;
  }

  register(provider: AnyChainProvider): this {
    const key = toRegistryKey(provider.networkType, provider.chainId);
    if (this.providers.has(key) || this.getByCaip2ChainId(provider.caip2ChainId)) {
      throw new Error(`Chain already registered: ${provider.networkType} (${provider.chainId})`);
    }
    this.providers.set(key, provider);
    return this;
  }

  clear(): void {
    this.providers.clear();
  }

  get<TProvider extends AnyChainProvider = AnyChainProvider>(chainId: string, networkType: ChainType): TProvider | undefined {
    return this.providers.get(toRegistryKey(networkType, chainId)) as TProvider | undefined;
  }

  getByCaip2ChainId<TProvider extends AnyChainProvider = AnyChainProvider>(caip2ChainId: string): TProvider | undefined {
    return [...this.providers.values()].find((provider) => provider.caip2ChainId === caip2ChainId) as TProvider | undefined;
  }

  getByType<TProvider extends AnyChainProvider = AnyChainProvider>(chainType: ChainType): TProvider[] {
    return [...this.providers.values()].filter((provider) => provider.networkType === chainType) as TProvider[];
  }

  has(chainId: string, networkType: ChainType): boolean {
    return this.providers.has(toRegistryKey(networkType, chainId));
  }

  getAll(): AnyChainProvider[] {
    return [...this.providers.values()];
  }
}
