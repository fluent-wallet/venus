import { APPROVAL_CANCELED, APPROVAL_EXPIRED, APPROVAL_NOT_FOUND, CoreError } from '@core/errors';
import type { CoreEventMap, EventBus } from '../eventBus';
import type { ActiveApproval, ApprovalRequest } from './types';

type ApprovalRecord = ActiveApproval & {
  onApprove: (data: unknown) => Promise<void>;
  reject: (error: unknown) => void;
};

export type ApprovalServiceOptions = {
  eventBus: EventBus<CoreEventMap>;
};

export class ApprovalService {
  // Map insertion order is the approval queue.
  private readonly records = new Map<string, ApprovalRecord>();
  private nextId = 0;
  private stopped = false;

  constructor(private readonly options: ApprovalServiceOptions) {}

  private get current(): ApprovalRecord | undefined {
    return this.records.values().next().value;
  }

  start(): void {
    this.stopped = false;
  }

  stop(): void {
    this.stopped = true;
    this.cancel({ approvalIds: [...this.records.keys()], reason: 'stopped' });
  }

  request<TResult, TData = void>({
    request,
    onApprove,
  }: ApprovalRequest<TResult, TData>): {
    approvalId: string;
    result: Promise<TResult>;
  } {
    if (this.stopped) throw this.cancellation('stopped');

    const approvalId = `approval_${++this.nextId}`;
    const { promise: result, resolve, reject } = Promise.withResolvers<TResult>();

    const wasEmpty = this.records.size === 0;
    this.records.set(approvalId, {
      approvalId,
      request,
      status: 'pending',
      onApprove: async (data) => {
        resolve(await onApprove(data as TData));
      },
      reject,
    });

    if (wasEmpty) this.publish();
    return { approvalId, result };
  }

  get activeApproval(): ActiveApproval | null {
    const current = this.current;
    if (!current) return null;

    const { approvalId, request, status } = current;
    return { approvalId, request, status };
  }

  async approve({ approvalId, data }: { approvalId: string; data?: unknown }): Promise<void> {
    const record = this.requirePending(approvalId);
    record.status = 'processing';
    this.publish();

    try {
      await record.onApprove(data);
    } catch (error) {
      record.reject(error);
      throw error;
    } finally {
      this.records.delete(approvalId);
      this.publish();
    }
  }

  reject({ approvalId }: { approvalId: string }): void {
    const record = this.requirePending(approvalId);
    record.reject(this.cancellation('rejected'));
    this.records.delete(approvalId);
    this.publish();
  }

  cancel({ approvalIds, reason = 'source-closed' }: { approvalIds: readonly string[]; reason?: 'dismissed' | 'source-closed' | 'expired' | 'stopped' }): void {
    const error = reason === 'expired' ? this.expiration() : this.cancellation(reason);
    const current = this.current;

    for (const id of approvalIds) {
      const record = this.records.get(id);
      if (record?.status !== 'pending') continue;
      record.reject(error);
      this.records.delete(id);
    }

    if (this.current !== current) this.publish();
  }

  private requirePending(id: string): ApprovalRecord {
    const current = this.current;
    if (current?.approvalId !== id || current.status !== 'pending') {
      throw new CoreError({ code: APPROVAL_NOT_FOUND, message: 'Approval is no longer pending.' });
    }
    return current;
  }

  private publish(): void {
    this.options.eventBus.emit('approvals/changed', {
      current: this.activeApproval,
    });
  }

  private cancellation(reason: string): CoreError {
    return new CoreError({ code: APPROVAL_CANCELED, message: 'Approval canceled.', context: { reason } });
  }

  private expiration(): CoreError {
    return new CoreError({ code: APPROVAL_EXPIRED, message: 'Approval expired.' });
  }
}
