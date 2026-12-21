import type { IChainProvider } from '@core/types';
import { NetworkType } from '@core/utils/consts';
import { ConfluxChainProvider } from './ConfluxChainProvider';
import { EndpointManager } from './EndpointManager';
import { EthereumChainProvider } from './EthereumChainProvider';

export function createChainProvider(
  network: { id: string; chainId: string; netId: number; networkType: NetworkType },
  endpointManager: EndpointManager = new EndpointManager(),
): IChainProvider {
  const options = { chainId: network.chainId, networkId: network.id, endpointManager };
  switch (network.networkType) {
    case NetworkType.Ethereum:
      return new EthereumChainProvider(options);
    case NetworkType.Conflux:
      return new ConfluxChainProvider({ ...options, netId: network.netId });
  }
}
