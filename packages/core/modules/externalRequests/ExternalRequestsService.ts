import { CoreError, EXTREQ_REQUEST_CANCELED, EXTREQ_REQUEST_NOT_FOUND, EXTREQ_REQUEST_TIMEOUT } from '@core/errors';
import type { Logger, RuntimeScheduler } from '@core/runtime/types';
import type { CoreEventMap, EventBus } from '../eventBus';
import type { ExternalRequestSnapshot } from './types';

export type ExternalRequestHandlers = {
  onApprove: (data?: unknown) => void | Promise<void>;
  onReject: (error: unknown) => void | Promise<void>;
};

export type CreateExternalRequestInput = {
  key: string;
  request: ExternalRequestSnapshot;
  handlers: ExternalRequestHandlers;
  ttlMs?: number;
};

type RequestRecord = {
  id: string;
  key: string;
  request: ExternalRequestSnapshot;
  createdAt: number;
  expiresAt: number;
  state: 'queued' | 'active' | 'approving';
  handlers: ExternalRequestHandlers;
};

export type ExternalRequestsServiceOptions = {
  eventBus: EventBus<CoreEventMap>;
  scheduler: RuntimeScheduler;
  now: () => number;
  logger?: Logger;
  defaultTtlMs: number;
  sweepIntervalMs: number;
  maxActiveRequests: number;
};

export class ExternalRequestsService {
  private readonly eventBus: EventBus<CoreEventMap>;
  private readonly scheduler: RuntimeScheduler;
  private readonly now: () => number;
  private readonly logger?: Logger;

  private readonly maxActiveRequests: number;
  private readonly defaultTtlMs: number;
  private readonly sweepIntervalMs: number;

  private counter = 0;
  private stopped = false;
  private sweepTimerId: ReturnType<RuntimeScheduler['setInterval']> | null = null;

  private readonly records = new Map<string, RequestRecord>();

  // Per-key FIFO queue. Enforces "same key serial".
  private readonly queueByKey = new Map<string, string[]>();

  // key -> active requestId (at most one active per key).
  private readonly activeByKey = new Map<string, string>();

  // Global active set, capped by maxActiveRequests.
  private readonly activeIds = new Set<string>();

  // Fair scheduling across keys (round-robin).
  private readonly keyRoundRobin: string[] = [];

  constructor(options: ExternalRequestsServiceOptions) {
    this.eventBus = options.eventBus;
    this.scheduler = options.scheduler;
    this.now = options.now;
    this.logger = options.logger;
    this.defaultTtlMs = options.defaultTtlMs;
    this.sweepIntervalMs = options.sweepIntervalMs;
    this.maxActiveRequests = options.maxActiveRequests;
  }

  public start(): void {
    this.stopped = false;
    if (this.sweepTimerId) return;

    // Sweep interval is lifecycle-managed by ModuleManager via ExternalRequestsModule.start/stop.
    this.sweepTimerId = this.scheduler.setInterval(() => {
      this.purgeExpired('sweep');
      this.tryActivate();
    }, this.sweepIntervalMs);
  }

  public stop(): void {
    this.stopped = true;
    // Must release all timers and pending work to avoid open handles in tests/runtime.
    if (this.sweepTimerId) {
      this.scheduler.clearInterval(this.sweepTimerId);
      this.sweepTimerId = null;
    }

    for (const record of Array.from(this.records.values())) {
      this.cancel({
        requestId: record.id,
        error: new CoreError({
          code: EXTREQ_REQUEST_CANCELED,
          message: 'External request canceled.',
          context: { requestId: record.id, reason: 'stopped' },
        }),
      });
    }
  }

  public request(input: CreateExternalRequestInput): string {
    if (this.stopped) throw new CoreError({ code: EXTREQ_REQUEST_CANCELED, message: 'External requests stopped.' });
    const createdAt = this.now();
    const ttlMs = typeof input.ttlMs === 'number' && input.ttlMs > 0 ? input.ttlMs : this.defaultTtlMs;

    const id = this.createRequestId(createdAt);
    const record: RequestRecord = {
      id,
      key: input.key,
      request: input.request,
      createdAt,
      expiresAt: createdAt + ttlMs,
      state: 'queued',
      handlers: input.handlers,
    };

    this.records.set(id, record);
    this.enqueue(record);

    this.purgeExpired('enqueue');
    this.tryActivate();

    return id;
  }

  public async approve(params: { requestId: string; data?: unknown }): Promise<void> {
    const record = this.requireActive(params.requestId);
    record.state = 'approving';
    try {
      await record.handlers.onApprove(params.data);
    } finally {
      this.finish(record);
      this.purgeExpired('approve');
      this.tryActivate();
    }
  }

  public reject(params: { requestId: string; error?: unknown }): void {
    const record = this.requireActive(params.requestId);

    this.rejectRecord(
      record,
      params.error ??
        new CoreError({
          code: EXTREQ_REQUEST_CANCELED,
          message: 'External request rejected.',
          context: { requestId: record.id },
        }),
    );

    this.purgeExpired('reject');
    this.tryActivate();
  }

  public cancel(params: { requestId: string; error?: unknown }): void {
    const record = this.records.get(params.requestId);
    // A decision already being executed owns its result, even when its document closes.
    if (!record || record.state === 'approving') return;
    this.rejectRecord(record, params.error ?? new CoreError({ code: EXTREQ_REQUEST_CANCELED, message: 'External request canceled.' }));
    this.tryActivate();
  }

  private rejectRecord(record: RequestRecord, error: unknown): void {
    try {
      void Promise.resolve(record.handlers.onReject(error)).catch((error) => this.logger?.warn('ExternalRequestsService:reject-failed', { error }));
    } catch (error) {
      this.logger?.warn('ExternalRequestsService:reject-failed', { error });
    } finally {
      this.finish(record);
    }
  }

  private finish(record: RequestRecord): void {
    this.records.delete(record.id);
    this.activeIds.delete(record.id);
    if (this.activeByKey.get(record.key) === record.id) this.activeByKey.delete(record.key);
    const queued = this.queueByKey.get(record.key)?.filter((id) => id !== record.id) ?? [];
    if (queued.length) this.queueByKey.set(record.key, queued);
    else {
      this.queueByKey.delete(record.key);
      const index = this.keyRoundRobin.indexOf(record.key);
      if (index >= 0) this.keyRoundRobin.splice(index, 1);
    }
    // The current approval route must close before the next request is presented.
    this.eventBus.emit('external-requests/finished', { requestId: record.id });
  }

  public hasActiveRequests(params?: { provider?: ExternalRequestSnapshot['provider'] }): boolean {
    if (!params?.provider) {
      return this.activeIds.size > 0;
    }

    for (const id of this.activeIds) {
      const record = this.records.get(id);
      if (!record) continue;
      if (record.request?.provider === params.provider) return true;
    }

    return false;
  }

  public getActiveRequests(params?: { provider?: ExternalRequestSnapshot['provider'] }): Array<{ requestId: string; request: ExternalRequestSnapshot }> {
    const list: Array<{ requestId: string; request: ExternalRequestSnapshot; createdAt: number }> = [];

    for (const id of this.activeIds) {
      const record = this.records.get(id);
      if (!record) continue;
      if (params?.provider && record.request?.provider !== params.provider) continue;
      list.push({ requestId: record.id, request: record.request, createdAt: record.createdAt });
    }

    list.sort((a, b) => a.createdAt - b.createdAt);
    return list.map(({ requestId, request }) => ({ requestId, request }));
  }

  private createRequestId(createdAt: number): string {
    this.counter += 1;
    const now36 = createdAt.toString(36);
    return `req_${now36}_${this.counter}`;
  }

  private requireActive(requestId: string): RequestRecord {
    if (!this.activeIds.has(requestId)) {
      this.logger?.warn('ExternalRequestsService:request-not-active', { requestId });
      throw new CoreError({
        code: EXTREQ_REQUEST_NOT_FOUND,
        message: 'External request not found or not active.',
        context: { requestId },
      });
    }

    const record = this.records.get(requestId);
    if (!record || record.state !== 'active') {
      this.logger?.warn('ExternalRequestsService:request-record-missing', { requestId });
      throw new CoreError({
        code: EXTREQ_REQUEST_NOT_FOUND,
        message: 'External request not found.',
        context: { requestId },
      });
    }

    return record;
  }

  private enqueue(record: RequestRecord): void {
    const list = this.queueByKey.get(record.key) ?? [];
    if (!this.queueByKey.has(record.key)) this.queueByKey.set(record.key, list);

    list.push(record.id);

    if (!this.keyRoundRobin.includes(record.key)) {
      this.keyRoundRobin.push(record.key);
    }
  }

  private tryActivate(): void {
    if (this.stopped) return;
    // Activates requests up to the global cap, while keeping same-key serial (activeByKey).
    while (this.activeIds.size < this.maxActiveRequests) {
      const activated = this.activateNextKeyRoundRobin();
      if (!activated) break;
    }
  }

  private activateNextKeyRoundRobin(): boolean {
    if (this.keyRoundRobin.length === 0) return false;

    for (let i = 0; i < this.keyRoundRobin.length; i += 1) {
      const key = this.keyRoundRobin.shift()!;
      this.keyRoundRobin.push(key);

      if (this.activeByKey.has(key)) continue;

      const queue = this.queueByKey.get(key);
      if (!queue || queue.length === 0) continue;

      const nextId = queue.shift()!;
      const record = this.records.get(nextId);
      if (!record) continue;

      record.state = 'active';
      this.activeByKey.set(key, record.id);
      this.activeIds.add(record.id);

      this.eventBus.emit('external-requests/requested', {
        requestId: record.id,
        request: record.request,
      });
      return true;
    }

    return false;
  }
  private purgeExpired(source: 'sweep' | 'enqueue' | 'approve' | 'reject'): void {
    const now = this.now();
    for (const record of Array.from(this.records.values())) {
      if (record.state === 'approving' || record.expiresAt > now) continue;
      this.rejectRecord(
        record,
        new CoreError({
          code: EXTREQ_REQUEST_TIMEOUT,
          message: 'External request timed out.',
          context: { requestId: record.id, key: record.key, source },
        }),
      );
    }
  }
}
