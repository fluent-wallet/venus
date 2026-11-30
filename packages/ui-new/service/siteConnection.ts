import { useMutation, useQuery } from '@tanstack/react-query';
import { getSiteConnectionService } from './core';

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

export function useSelectSiteNetwork(origin: string) {
  return useMutation({
    mutationFn: (caip2ChainId: string) => getSiteConnectionService().selectNetwork({ origin, caip2ChainId }),
  });
}

export function useApproveSiteConnection(origin: string, caip2ChainId: string) {
  return useMutation({
    mutationFn: (choice: { accountId: string; addressId: string }) => getSiteConnectionService().approveConnection({ origin, caip2ChainId, ...choice }),
  });
}
