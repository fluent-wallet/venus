import type { WalletConnectProposalNetworks, WalletConnectSession } from '@core/modules/walletConnect';
import { type UseQueryResult, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { getWalletConnectService } from './core';
import { getWalletConnectRootKey } from './walletConnectKeys';

export type WalletConnectSessionsQuery = UseQueryResult<WalletConnectSession[]>;

export const getWalletConnectSessionsKey = (addressId?: string | null) => [...getWalletConnectRootKey(), 'sessions', addressId ?? 'none'] as const;

export function useWalletConnectSessions(addressId?: string | null): WalletConnectSessionsQuery {
  const service = getWalletConnectService();
  return useQuery({
    queryKey: getWalletConnectSessionsKey(addressId),
    queryFn: () => (addressId ? service.getSessions({ addressId }) : Promise.resolve([])),
    enabled: !!addressId,
    initialData: [],
  });
}

export function useWalletConnectProposalAccounts(networks: WalletConnectProposalNetworks) {
  const service = getWalletConnectService();
  return useQuery({
    queryKey: ['account', 'walletConnectProposal', networks.chains, networks.requiredChains],
    queryFn: () => service.getProposalAccounts(networks),
  });
}

export function usePairWalletConnectUri() {
  const service = getWalletConnectService();
  const queryClient = useQueryClient();
  return useCallback(
    async (uri: string) => {
      await service.pair(uri);
      await queryClient.invalidateQueries({ queryKey: getWalletConnectRootKey() });
    },
    [queryClient, service],
  );
}

export function useDisconnectWalletConnectSession() {
  const service = getWalletConnectService();
  const queryClient = useQueryClient();
  return useCallback(
    async (topic: string) => {
      await service.disconnect(topic);
      await queryClient.invalidateQueries({ queryKey: getWalletConnectRootKey() });
    },
    [queryClient, service],
  );
}

export function useDisconnectAllWalletConnectSessions() {
  const service = getWalletConnectService();
  const queryClient = useQueryClient();
  return useCallback(async () => {
    await service.disconnectAll();
    await queryClient.invalidateQueries({ queryKey: getWalletConnectRootKey() });
  }, [queryClient, service]);
}

export function useRevokeWalletConnectAccountPermissions() {
  const service = getWalletConnectService();
  const queryClient = useQueryClient();
  return useCallback(
    async (accountIds: string[]) => {
      await service.revokeAccountPermissions(accountIds);
      await queryClient.invalidateQueries({ queryKey: getWalletConnectRootKey() });
    },
    [queryClient, service],
  );
}
