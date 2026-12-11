export type ApprovalRequest<TResult, TData = void> = {
  request: unknown;
  onApprove: (data: TData) => TResult | Promise<TResult>;
};

export type ActiveApproval = {
  approvalId: string;
  request: unknown;
  status: 'pending' | 'processing';
};
