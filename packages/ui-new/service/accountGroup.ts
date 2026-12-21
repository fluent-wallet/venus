import { type UseQueryResult, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { getAccountRootKey, getAddressRootKey } from './account';
import { getAccountGroupKey, getAccountGroupListKey, getAccountGroupRootKey } from './accountGroupKeys';
import { getAccountGroupService, getAccountService, getAuthService, getVaultService, type IAccountGroup } from './core';
import { getVaultRootKey } from './vaultKeys';

export type AccountGroupsQuery = UseQueryResult<IAccountGroup[]>;
export type AccountGroupQuery = UseQueryResult<IAccountGroup | null>;
export { getAccountGroupKey, getAccountGroupListKey, getAccountGroupRootKey } from './accountGroupKeys';

export function useAccountGroups(includeHidden = false): AccountGroupsQuery {
  const service = getAccountGroupService();
  return useQuery({
    queryKey: getAccountGroupListKey(includeHidden),
    queryFn: () => service.listGroups({ includeHidden }),
  });
}

export function useAccountGroup(groupId: string | null | undefined, includeHidden = false): AccountGroupQuery {
  const service = getAccountGroupService();
  return useQuery({
    queryKey: getAccountGroupKey(groupId ?? '', includeHidden),
    queryFn: () => (groupId ? service.getGroup(groupId, { includeHidden }) : Promise.resolve(null)),
    enabled: !!groupId,
  });
}

export function useUpdateAccountGroupNickname() {
  const service = getAccountGroupService();
  const queryClient = useQueryClient();

  return useCallback(
    async (groupId: string, nickname: string) => {
      await service.updateGroupNickname(groupId, nickname);
      await queryClient.invalidateQueries({ queryKey: getAccountGroupRootKey() });
    },
    [queryClient, service],
  );
}

export function useRemoveAccountGroup() {
  const accountService = getAccountService();
  const accountGroupService = getAccountGroupService();
  const vaultService = getVaultService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (groupId: string): Promise<void> => {
      const group = await accountGroupService.getGroup(groupId, { includeHidden: true });
      if (!group) {
        throw new Error(`AccountGroup ${groupId} not found.`);
      }

      const accounts = await accountService.getAccountsByGroup(groupId, { includeHidden: true });
      if (accounts.some((account) => account.selected)) {
        throw new Error('Selected account group cannot be removed.');
      }

      await getAuthService().getPassword();
      await vaultService.deleteVault(group.vaultId);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getVaultRootKey() }),
        queryClient.invalidateQueries({ queryKey: getAccountRootKey() }),
        queryClient.invalidateQueries({ queryKey: getAddressRootKey() }),
        queryClient.invalidateQueries({ queryKey: getAccountGroupRootKey() }),
      ]);
    },
  });
}

export function useAccountGroupLastAccountIndex() {
  const service = getAccountGroupService();
  return useCallback(async (groupId: string) => service.getLastAccountIndex(groupId), [service]);
}
