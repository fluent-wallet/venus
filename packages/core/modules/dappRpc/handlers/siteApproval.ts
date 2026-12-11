import type { NetworkType } from '@core/utils/consts';
import type { ApprovalRequest } from '../../approvals';

export type SiteApprovalInput<TResult = unknown, TData = void> = ApprovalRequest<TResult, TData> & {
  key?: string;
  requiredNetwork?: { networkType: NetworkType; caip2ChainId: string };
};

export type SiteRequestApproval = <TResult, TData = void>(approval: SiteApprovalInput<TResult, TData>) => Promise<TResult>;
