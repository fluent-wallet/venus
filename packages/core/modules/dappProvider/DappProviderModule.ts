import { CORE_IDENTIFIERS } from '@core/di';
import type { RuntimeModule } from '@core/runtime/types';
import { SiteConnectionService } from '@core/services/connection/SiteConnectionService';
import { NetworkService } from '@core/services/network';
import type { ApprovalService } from '../approvals';
import { DappRpcService } from '../dappRpc/DappRpcService';
import type { CoreEventMap, EventBus } from '../eventBus';
import { APPROVALS_MODULE_ID, DAPP_PROVIDER_MODULE_ID, SERVICES_MODULE_ID } from '../ids';
import { DappProviderService } from './DappProviderService';

export const DappProviderModule: RuntimeModule = {
  id: DAPP_PROVIDER_MODULE_ID,
  dependencies: [SERVICES_MODULE_ID, APPROVALS_MODULE_ID],
  register: ({ container, logger }) => {
    container
      .bind(DappProviderService)
      .toConstantValue(
        new DappProviderService(
          container.get(NetworkService),
          container.get(DappRpcService),
          logger,
          container.get(SiteConnectionService),
          container.get<ApprovalService>(CORE_IDENTIFIERS.APPROVALS),
          container.get<EventBus<CoreEventMap>>(CORE_IDENTIFIERS.EVENT_BUS),
        ),
      );
  },
  stop: ({ container }) => container.get(DappProviderService).stop(),
};
