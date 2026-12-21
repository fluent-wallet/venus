import { type UseQueryResult, useQuery } from '@tanstack/react-query';
import { useCurrentAccount } from './account';
import { getVaultService } from './core';

export const getHasVaultKey = () => ['vault', 'hasAny'] as const;

/**
 * Check if any vault exists.
 * @example
 * const { data: hasVault } = useHasVault();
 */
export function useHasVault(): UseQueryResult<boolean> {
  const service = getVaultService();
  return useQuery({
    queryKey: getHasVaultKey(),
    queryFn: () => service.hasAnyVault(),
  });
}

/**
 * App readiness depends on wallet records, not a selected chain's address.
 * @example
 * const { data: ready } = useWalletReady();
 */
export function useWalletReady(): { data: boolean; isLoading: boolean; error: Error | null } {
  const hasVaultQuery = useHasVault();
  const accountQuery = useCurrentAccount();

  const isLoading = hasVaultQuery.isLoading || accountQuery.isLoading;
  const error = hasVaultQuery.error || accountQuery.error;

  const data = !isLoading && !error && (!hasVaultQuery.data || accountQuery.data != null);
  return { data, isLoading, error };
}
