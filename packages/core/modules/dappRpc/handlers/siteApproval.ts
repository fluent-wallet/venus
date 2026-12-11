import type { ApprovalRequest } from '../../approvals';

export type SiteApprovalInput<TResult = unknown, TData = void> = ApprovalRequest<TResult, TData> & {
  key?: string;
};

export type SiteRequestApproval = <TResult, TData = void>(approval: SiteApprovalInput<TResult, TData>) => Promise<TResult>;
