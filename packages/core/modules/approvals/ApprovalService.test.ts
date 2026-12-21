import 'reflect-metadata';

import { APPROVAL_CANCELED, APPROVAL_NOT_FOUND } from '@core/errors';
import { createSilentLogger } from '@core/testUtils/mocks';
import { type CoreEventMap, InMemoryEventBus } from '../eventBus';
import { ApprovalService } from './ApprovalService';

const request = {
  source: 'test',
};

function setup() {
  const eventBus = new InMemoryEventBus<CoreEventMap>({ logger: createSilentLogger(), assertSerializable: true });
  const service = new ApprovalService({
    eventBus,
  });
  const add = (onApprove = jest.fn(async () => 'done')) => {
    const pending = service.request({ request, onApprove });
    void pending.result.catch(() => undefined);
    return pending;
  };
  return { service, eventBus, add };
}

describe('ApprovalService', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('presents approvals in global FIFO order', async () => {
    const { service, add } = setup();
    const a1 = add();
    const a2 = add();
    const b1 = add();
    const b2 = add();
    for (const pending of [a1, a2, b1, b2]) {
      expect(service.activeApproval?.approvalId).toBe(pending.approvalId);
      await service.approve({ approvalId: pending.approvalId });
      await expect(pending.result).resolves.toBe('done');
    }
    expect(service.activeApproval).toBeNull();
    expect(jest.getTimerCount()).toBe(0);
    service.stop();
  });

  it('keeps current and queued approvals pending while waiting for a user decision', async () => {
    const { service, add } = setup();
    const first = add();
    const next = add();
    jest.advanceTimersByTime(60 * 60 * 1000);
    expect(service.activeApproval?.approvalId).toBe(first.approvalId);
    await service.approve({ approvalId: first.approvalId });
    await expect(first.result).resolves.toBe('done');
    expect(service.activeApproval?.approvalId).toBe(next.approvalId);
    await service.approve({ approvalId: next.approvalId });
    await expect(next.result).resolves.toBe('done');
    service.stop();
  });

  it('settles an approved operation failure once and does not reopen the request', async () => {
    const { service } = setup();
    const failed = new Error('Broadcast failed');
    const pending = service.request({ request, onApprove: jest.fn().mockRejectedValue(failed) });
    const resultSettled = jest.fn();
    void pending.result.then(resultSettled, resultSettled);
    await expect(service.approve({ approvalId: pending.approvalId })).rejects.toBe(failed);
    await expect(pending.result).rejects.toBe(failed);
    expect(resultSettled).toHaveBeenCalledTimes(1);
    expect(service.activeApproval).toBeNull();
    await expect(service.approve({ approvalId: pending.approvalId })).rejects.toMatchObject({ code: APPROVAL_NOT_FOUND });
    service.stop();
  });

  it('keeps the result of an approved operation when its source closes', async () => {
    const { service, add } = setup();
    let complete!: (value: string) => void;
    const onApprove = jest.fn(
      () =>
        new Promise<string>((resolve) => {
          complete = resolve;
        }),
    );
    const pending = add(onApprove);
    const attempt = service.approve({ approvalId: pending.approvalId });
    service.cancel({ approvalIds: [pending.approvalId] });
    jest.advanceTimersByTime(1000);
    await expect(service.approve({ approvalId: pending.approvalId })).rejects.toMatchObject({ code: APPROVAL_NOT_FOUND });
    complete('0xhash');
    await attempt;
    await expect(pending.result).resolves.toBe('0xhash');
    expect(onApprove).toHaveBeenCalledTimes(1);

    service.stop();
  });

  it('cancels a batch without presenting its queued items and cancels pending work on stop', async () => {
    const { service, add, eventBus } = setup();
    const first = add();
    const next = add();
    const third = add();
    const changes: CoreEventMap['approvals/changed'][] = [];
    eventBus.on('approvals/changed', (value) => changes.push(value));
    service.cancel({ approvalIds: [first.approvalId, next.approvalId], reason: 'dismissed' });
    expect(changes.filter(({ current }) => current?.approvalId === next.approvalId)).toHaveLength(0);
    expect(service.activeApproval?.approvalId).toBe(third.approvalId);
    service.stop();
    for (const pending of [first, next, third]) await expect(pending.result).rejects.toMatchObject({ code: APPROVAL_CANCELED });
    expect(jest.getTimerCount()).toBe(0);
    expect(() => add()).toThrow();
  });
});
