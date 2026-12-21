import { AUTH_PASSWORD_REQUEST_CANCELED } from '@core/errors';
import { BSIM_ERROR_CANCEL } from '@core/hardware/bsim/constants';
import type { EthereumTransactionApprovalInput } from '@core/modules/dappRpc/ethereum/approvals';
import type { WalletConnectProposalApprovalInput } from '@core/modules/walletConnect';
import type { NetworkType } from '@core/utils/consts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { getApprovalService, getDappRpcService } from './core';

export const getCurrentApprovalKey = () => ['approvals', 'current'] as const;

export function isSigningCanceledError(error: unknown): boolean {
  const { code, name } = (error ?? {}) as { code?: unknown; name?: unknown };
  if (code === AUTH_PASSWORD_REQUEST_CANCELED || code === BSIM_ERROR_CANCEL) return true;
  return name === 'AbortError';
}

export function useDismissApprovalOnUnmount(approvalId?: string) {
  const service = getApprovalService();
  useEffect(() => {
    if (!approvalId) return;
    return () => service.cancel({ approvalIds: [approvalId], reason: 'dismissed' });
  }, [service, approvalId]);
}

function useApproval<TData = void>(approvalId: string) {
  const service = getApprovalService();
  const { data: current } = useQuery({
    queryKey: getCurrentApprovalKey(),
    queryFn: () => service.activeApproval,
    staleTime: Number.POSITIVE_INFINITY,
  });
  useDismissApprovalOnUnmount(approvalId);

  return {
    processing: current?.approvalId === approvalId && current.status === 'processing',
    approve: (data: TData) => service.approve({ approvalId, data }),
    reject: () => service.reject({ approvalId }),
  };
}

export function useWalletConnectProposalApproval(approvalId: string) {
  return useApproval<WalletConnectProposalApprovalInput>(approvalId);
}

export function useNetworkSwitchApproval(approvalId: string) {
  return useApproval(approvalId);
}

export function useRpcApproval(approvalId: string, networkType: NetworkType) {
  const { processing, reject } = useApproval(approvalId);
  const submitting = useRef(false);
  const { isPending, mutateAsync } = useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: (data?: EthereumTransactionApprovalInput) => getDappRpcService().approveRequest({ approvalId, networkType, data }),
  });

  async function approve(data?: EthereumTransactionApprovalInput) {
    if (submitting.current) return;
    submitting.current = true;
    try {
      await mutateAsync(data);
    } finally {
      submitting.current = false;
    }
  }

  // The approval stays pending in Core until authentication succeeds.
  return { processing: isPending || processing, approve, reject };
}
