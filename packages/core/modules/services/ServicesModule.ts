import { ChainRegistry } from '@core/chains';
import { createChainProvider } from '@core/chains/createChainProvider';
import { EndpointManager } from '@core/chains/EndpointManager';
import { CORE_IDENTIFIERS } from '@core/di';
import { registerDefaultHardwareWallets } from '@core/hardware';
import type { RuntimeModule } from '@core/runtime/types';
import { AccountService, AddressValidationService, registerServices, SigningHistoryService, SigningService, TransactionService } from '@core/services';
import { SiteConnectionService } from '@core/services/connection/SiteConnectionService';
import { NetworkService } from '@core/services/network';
import { VaultService } from '@core/services/vault';
import { injectable } from 'inversify';
import type { ApprovalService } from '../approvals';
import { DappRpcService } from '../dappRpc/DappRpcService';
import type { CoreEventMap, EventBus, Subscription } from '../eventBus';
import { AUTH_MODULE_ID, CRYPTO_TOOL_MODULE_ID, DB_BOOTSTRAP_MODULE_ID, DB_MODULE_ID, EVENT_BUS_MODULE_ID, SERVICES_MODULE_ID } from '../ids';

@injectable()
class ServicesModuleState {
  endpointChangedSub: Subscription | null = null;
}

export const ServicesModule: RuntimeModule = {
  id: SERVICES_MODULE_ID,
  dependencies: [DB_MODULE_ID, DB_BOOTSTRAP_MODULE_ID, CRYPTO_TOOL_MODULE_ID, EVENT_BUS_MODULE_ID, AUTH_MODULE_ID],
  register: ({ container, config, logger }) => {
    if (!container.isBound(CORE_IDENTIFIERS.CONFIG)) {
      container.bind(CORE_IDENTIFIERS.CONFIG).toConstantValue(config);
    }

    if (!container.isBound(ServicesModuleState)) {
      container.bind(ServicesModuleState).toSelf().inSingletonScope();
    }

    if (!container.isBound(VaultService)) registerServices(container);
    if (!container.isBound(DappRpcService)) {
      container
        .bind(DappRpcService)
        .toDynamicValue(
          () =>
            new DappRpcService({
              chainRegistry: container.get(ChainRegistry),
              connections: container.get(SiteConnectionService),
              networks: container.get(NetworkService),
              accounts: container.get(AccountService),
              approvals: container.get<ApprovalService>(CORE_IDENTIFIERS.APPROVALS),
              signing: container.get(SigningService),
              transactions: container.get(TransactionService),
              signingHistory: container.get(SigningHistoryService),
              addressValidation: container.get(AddressValidationService),
              logger,
            }),
        )
        .inSingletonScope();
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
        const provider = createChainProvider(network, endpointManager);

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
