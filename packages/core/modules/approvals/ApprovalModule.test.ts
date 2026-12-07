import 'reflect-metadata';

import { CORE_IDENTIFIERS } from '@core/di';
import { APPROVAL_CANCELED } from '@core/errors';
import { ModuleManager } from '@core/runtime/ModuleManager';
import { createSilentLogger } from '@core/testUtils/mocks';
import { Container } from 'inversify';
import { EventBusModule } from '../eventBus';
import { ApprovalModule } from './ApprovalModule';
import { ApprovalService } from './ApprovalService';

describe('ApprovalModule', () => {
  it('binds the shared service and cancels pending work on runtime stop', async () => {
    jest.useFakeTimers();
    const container = new Container({ defaultScope: 'Singleton' });
    const manager = new ModuleManager({ container, logger: createSilentLogger(), config: {} });
    manager.register([EventBusModule, ApprovalModule]);
    await manager.start();
    const service = container.get<ApprovalService>(CORE_IDENTIFIERS.APPROVALS);
    expect(service).toBeInstanceOf(ApprovalService);
    const { result } = service.request({
      request: { source: 'test' },
      onApprove: jest.fn(),
    });
    void result.catch(() => undefined);
    await manager.stop();
    await expect(result).rejects.toMatchObject({ code: APPROVAL_CANCELED });
    expect(jest.getTimerCount()).toBe(0);
    jest.useRealTimers();
  });
});
