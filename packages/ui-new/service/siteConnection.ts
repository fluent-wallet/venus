import type { SiteConnectionApproval } from '@core/services/connection/SiteConnectionService';
import { useMutation, useQuery } from '@tanstack/react-query';
import { getApprovalService, getSiteConnectionService } from './core';

export const getSiteConnectionRootKey = () => ['site-connection'] as const;
export const getSiteConnectionKey = (origin: string) => [...getSiteConnectionRootKey(), origin] as const;

export function useSiteConnection(origin: string | null) {
  return useQuery({
    queryKey: getSiteConnectionKey(origin ?? ''),
    enabled: !!origin,
    queryFn: () => (origin ? getSiteConnectionService().getDisplayedConnection(origin) : Promise.resolve(null)),
  });
}

export function useSelectSiteAccount(origin: string) {
  return useMutation({
    mutationFn: (choice: { accountId: string; addressId: string; caip2ChainId: string }) => getSiteConnectionService().selectAccount({ origin, ...choice }),
  });
}

export function useDisconnectSite() {
  return useMutation({
    mutationFn: (origin: string) => getSiteConnectionService().disconnect(origin),
  });
}

export function useSiteAuthorizedAddresses(origin: string, caip2ChainId?: string) {
  return useQuery({
    queryKey: [...getSiteConnectionKey(origin), 'authorized-addresses', caip2ChainId],
    enabled: !!caip2ChainId,
    queryFn: () => (caip2ChainId ? getSiteConnectionService().getAuthorizedAddresses(origin, caip2ChainId) : Promise.resolve([])),
  });
}

export function useApproveSiteConnection(origin: string, approvalId?: string) {
  return useMutation({
    mutationFn: async (approval: SiteConnectionApproval) => {
      if (approvalId) return getApprovalService().approve({ approvalId, data: approval });
      return getSiteConnectionService().approveConnection({ ...approval, origin });
    },
  });
}
