import { ChainRegistry, ConfluxChainProvider, EthereumChainProvider } from '@core/chains';
import { EndpointManager } from '@core/chains/EndpointManager';
import { CORE_IDENTIFIERS } from '@core/di';
import { registerDefaultHardwareWallets } from '@core/hardware';
import type { RuntimeModule } from '@core/runtime/types';
import { registerServices } from '@core/services';
import { type INetwork, NetworkService } from '@core/services/network';
import { VaultService } from '@core/services/vault';
import type { AnyChainProvider } from '@core/types';
import { NetworkType } from '@core/utils/consts';
import { injectable } from 'inversify';
import type { CoreEventMap, EventBus, Subscription } from '../eventBus';
import { ExternalRpcService } from '../externalRpc/ExternalRpcService';
import { AUTH_MODULE_ID, CRYPTO_TOOL_MODULE_ID, DB_BOOTSTRAP_MODULE_ID, DB_MODULE_ID, EVENT_BUS_MODULE_ID, SERVICES_MODULE_ID } from '../ids';

@injectable()
class ServicesModuleState {
  endpointChangedSub: Subscription | null = null;
}

function createProvider(network: INetwork, endpointManager: EndpointManager): AnyChainProvider | undefined {
  const options = { chainId: network.chainId, networkId: network.id, endpointManager };
  switch (network.networkType) {
    case NetworkType.Ethereum:
      return new EthereumChainProvider(options);
    case NetworkType.Conflux:
      return new ConfluxChainProvider({ ...options, netId: network.netId });
  }
}

export const ServicesModule: RuntimeModule = {
  id: SERVICES_MODULE_ID,
  dependencies: [DB_MODULE_ID, DB_BOOTSTRAP_MODULE_ID, CRYPTO_TOOL_MODULE_ID, EVENT_BUS_MODULE_ID, AUTH_MODULE_ID],
  register: ({ container, config }) => {
    if (!container.isBound(CORE_IDENTIFIERS.CONFIG)) {
      container.bind(CORE_IDENTIFIERS.CONFIG).toConstantValue(config);
    }

    if (!container.isBound(ServicesModuleState)) {
      container.bind(ServicesModuleState).toSelf().inSingletonScope();
    }

    if (!container.isBound(VaultService)) registerServices(container);
    if (!container.isBound(ExternalRpcService)) {
      container.bind(ExternalRpcService).toConstantValue(new ExternalRpcService(container.get(ChainRegistry)));
    }
  },

  start: async ({ container, logger }) => {
    const chainRegistry = container.get(ChainRegistry);
    const endpointManager = container.get(EndpointManager);
    const networkService = container.get(NetworkService);
    const eventBus = container.get<EventBus<CoreEventMap>>(CORE_IDENTIFIERS.EVENT_BUS);
    const state = container.get(ServicesModuleState);

    try {
      registerDefaultHardwareWallets({ container, registerBSIM: true });
    } catch (error) {
      logger.warn('ServicesModule:register-default-hardware-wallets:failed', { error });
    }

    const networks = await networkService.getAllNetworks();

    for (const network of networks) {
      try {
        const provider = createProvider(network, endpointManager);
        if (!provider) continue;

        chainRegistry.register(provider);
        if (network.endpoint) endpointManager.setEndpoint(network.id, network.endpoint);
      } catch (error) {
        logger.warn('ServicesModule:chain-provider-register-failed', {
          chainId: network.chainId,
          networkType: network.networkType,
          networkId: network.id,
          error,
        });
      }
    }

    state.endpointChangedSub = eventBus.on('network/endpoint-changed', ({ network }) => {
      if (network.endpoint) endpointManager.setEndpoint(network.id, network.endpoint);
      else endpointManager.clearEndpoint(network.id);
    });
  },
  stop: ({ container }) => {
    if (!container.isBound(ServicesModuleState)) return;

    const state = container.get(ServicesModuleState);
    state.endpointChangedSub?.unsubscribe();
    state.endpointChangedSub = null;
    container.get(ChainRegistry).clear();
    container.get(EndpointManager).clearAll();
  },
};
