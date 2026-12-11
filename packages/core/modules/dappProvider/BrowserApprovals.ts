import { APPROVAL_CANCELED, CoreError } from '@core/errors';
import type { ApprovalService } from '../approvals';
import type { SiteApprovalInput } from '../dappRpc/handlers/siteApproval';

type PendingApproval = {
  approvalId: string;
  result: Promise<unknown>;
};

export class BrowserApprovals {
  private readonly pending = new Map<string, PendingApproval>();
  private closed = false;

  constructor(private readonly approvals: ApprovalService) {}

  async request<TResult, TData = void>(approval: SiteApprovalInput<TResult, TData>): Promise<TResult> {
    if (this.closed) {
      throw new CoreError({ code: APPROVAL_CANCELED, message: 'The requesting connection is no longer active.', context: { reason: 'source-closed' } });
    }

    const pending = approval.key ? this.pending.get(approval.key) : undefined;
    // A handler uses one key for the same approval and result type.
    if (pending) return pending.result as Promise<TResult>;

    const { approvalId, result } = this.approvals.request(approval);

    // Connection requests may share a key; signing requests always keep their own result.
    const key = approval.key ?? approvalId;
    this.pending.set(key, { approvalId, result });

    try {
      return await result;
    } finally {
      this.pending.delete(key);
    }
  }

  close(): void {
    if (this.closed) return;

    this.closed = true;
    this.approvals.cancel({ approvalIds: [...this.pending.values()].map(({ approvalId }) => approvalId) });
  }
}
