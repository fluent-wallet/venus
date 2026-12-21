import { CORE_IDENTIFIERS } from '@core/di';
import type { RuntimeModule } from '@core/runtime/types';
import type { CoreEventMap, EventBus } from '../eventBus';
import { APPROVALS_MODULE_ID, EVENT_BUS_MODULE_ID } from '../ids';
import { ApprovalService } from './ApprovalService';

export const ApprovalModule: RuntimeModule = {
  id: APPROVALS_MODULE_ID,
  dependencies: [EVENT_BUS_MODULE_ID],
  register: (context) => {
    const { container } = context;
    if (container.isBound(CORE_IDENTIFIERS.APPROVALS)) return;
    container.bind(CORE_IDENTIFIERS.APPROVALS).toConstantValue(
      new ApprovalService({
        eventBus: container.get<EventBus<CoreEventMap>>(CORE_IDENTIFIERS.EVENT_BUS),
      }),
    );
  },
  start: ({ container }) => container.get<ApprovalService>(CORE_IDENTIFIERS.APPROVALS).start(),
  stop: ({ container }) => container.get<ApprovalService>(CORE_IDENTIFIERS.APPROVALS).stop(),
};
