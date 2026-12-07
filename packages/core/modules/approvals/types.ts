export type ApprovalRequest<TResult> = {
  request: unknown;
  onApprove: (data: unknown) => TResult | Promise<TResult>;
};

export type ActiveApproval = {
  approvalId: string;
  request: unknown;
  status: 'pending' | 'processing';
};
