import { AUTH_PASSWORD_REQUEST_CANCELED } from '@core/errors';
import { BSIM_ERROR_CANCEL } from '@core/hardware/bsim/constants';
import type { NetworkType } from '@core/utils/consts';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { getApprovalService, getDappRpcService } from './core';

export const getCurrentApprovalKey = () => ['approvals', 'current'] as const;

export function isSigningCanceledError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === AUTH_PASSWORD_REQUEST_CANCELED || code === BSIM_ERROR_CANCEL) return true;

  return (error as { name?: unknown } | null)?.name === 'AbortError';
}

export function useDismissApprovalOnUnmount(approvalId?: string) {
  const service = getApprovalService();
  useEffect(() => {
    if (!approvalId) return;
    return () => service.cancel({ approvalIds: [approvalId], reason: 'dismissed' });
  }, [service, approvalId]);
}

export function useApproval(approvalId: string) {
  const service = getApprovalService();
  const { data: current } = useQuery({
    queryKey: getCurrentApprovalKey(),
    queryFn: () => service.activeApproval,
    staleTime: Number.POSITIVE_INFINITY,
  });
  useDismissApprovalOnUnmount(approvalId);

  return {
    processing: current?.approvalId === approvalId && current.status === 'processing',
    approve: (data?: unknown) => service.approve({ approvalId, data }),
    reject: () => service.reject({ approvalId }),
  };
}

export function useRpcApproval(approvalId: string, networkType: NetworkType) {
  const { processing, reject } = useApproval(approvalId);
  const service = getDappRpcService();
  return { processing, reject, approve: (data?: unknown) => service.approveRequest({ approvalId, networkType, data }) };
}
