import type { NetworkType } from '@core/utils/consts';
import type { ApprovalService } from '../approvals';
import type { SiteApprovalInput } from '../dappRpc/handlers/siteApproval';

type PendingApproval = {
  approvalId: string;
  requiredNetwork: SiteApprovalInput['requiredNetwork'];
  result: Promise<unknown>;
};

export class BrowserApprovals {
  private readonly pending = new Map<string, PendingApproval>();

  constructor(private readonly approvals: ApprovalService) {}

  async request<TResult, TData = void>(approval: SiteApprovalInput<TResult, TData>): Promise<TResult> {
    const pending = approval.key ? this.pending.get(approval.key) : undefined;
    // A handler uses one key for the same approval and result type.
    if (pending) return pending.result as Promise<TResult>;

    const { approvalId, result } = this.approvals.request({
      request: approval.request,
      onApprove: approval.onApprove,
    });

    // Connection requests may share a key; signing requests always keep their own result.
    const key = approval.key ?? approvalId;
    this.pending.set(key, { approvalId, requiredNetwork: approval.requiredNetwork, result });
    try {
      return await result;
    } finally {
      this.pending.delete(key);
    }
  }

  cancelForNetwork(networkType: NetworkType, caip2ChainId: string): void {
    const approvalIds = [...this.pending.values()]
      .filter(({ requiredNetwork }) => requiredNetwork?.networkType === networkType && requiredNetwork.caip2ChainId !== caip2ChainId)
      .map(({ approvalId }) => approvalId);
    this.approvals.cancel({ approvalIds });
  }

  cancelAll(): void {
    this.approvals.cancel({ approvalIds: [...this.pending.values()].map(({ approvalId }) => approvalId) });
  }
}
