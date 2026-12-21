import { APPROVAL_CANCELED, CoreError } from '@core/errors';
import type { ApprovalRequest, ApprovalService } from '../approvals';

export class BrowserApprovals {
  private readonly approvalIds = new Set<string>();
  private closed = false;

  constructor(private readonly approvals: ApprovalService) {}

  async request<TResult, TData = void>(approval: ApprovalRequest<TResult, TData>): Promise<TResult> {
    if (this.closed) {
      throw new CoreError({ code: APPROVAL_CANCELED, message: 'The requesting connection is no longer active.', context: { reason: 'source-closed' } });
    }

    const { approvalId, result } = this.approvals.request(approval);
    this.approvalIds.add(approvalId);

    try {
      return await result;
    } finally {
      this.approvalIds.delete(approvalId);
    }
  }

  close(): void {
    if (this.closed) return;

    this.closed = true;
    this.approvals.cancel({ approvalIds: [...this.approvalIds] });
  }
}
