import type { RuntimeModule } from '@core/runtime/types';
import { NetworkService } from '@core/services/network';
import { ExternalRpcService } from '../externalRpc/ExternalRpcService';
import { DAPP_PROVIDER_MODULE_ID, SERVICES_MODULE_ID } from '../ids';
import { DappProviderService } from './DappProviderService';

export const DappProviderModule: RuntimeModule = {
  id: DAPP_PROVIDER_MODULE_ID,
  dependencies: [SERVICES_MODULE_ID],
  register: ({ container, logger }) => {
    container.bind(DappProviderService).toConstantValue(new DappProviderService(container.get(NetworkService), container.get(ExternalRpcService), logger));
  },
  stop: ({ container }) => container.get(DappProviderService).stop(),
};
