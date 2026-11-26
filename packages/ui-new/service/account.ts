import { type QueryClient, type UseQueryResult, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { getAccountGroupRootKey } from './accountGroupKeys';
import {
  getAccountGroupService,
  getAccountService,
  getAddressService,
  getAuthService,
  getNetworkService,
  getVaultService,
  type IAccount,
  type IAddress,
} from './core';
import { useCurrentNetwork } from './network';
import { getVaultRootKey } from './vaultKeys';
import { useDisconnectWalletConnectSessionsByAddresses } from './walletConnect';

export type AccountQuery = UseQueryResult<IAccount | null>;
export type AccountsQuery = UseQueryResult<IAccount[]>;

export type AccountListItem = IAccount & { address: string; addressId: string | null };

export interface ICurrentAddress {
  id: string;
  value: string;
}
export type CurrentAddressQuery = UseQueryResult<ICurrentAddress | null>;

export const getAccountRootKey = () => ['account'] as const;
export const getCurrentAccountKey = () => ['account', 'current'] as const;
export const getAccountListKey = (includeHidden = false) => ['account', 'list', includeHidden] as const;
export const getAccountGroupKey = (groupId: string, includeHidden = false) => ['account', 'group', groupId, includeHidden] as const;
export const getAccountByIdKey = (accountId: string) => ['account', 'byId', accountId] as const;
export const getAddressRootKey = () => ['address'] as const;
export const getAccountAddressKey = (accountId: string, caip2ChainId: string) => ['address', 'account', accountId, caip2ChainId] as const;
export const getAccountsWithAddressesKey = (includeHidden: boolean, caip2ChainId: string) =>
  ['account', 'listWithAddresses', includeHidden, caip2ChainId] as const;
export const getGroupAccountsWithAddressesKey = (groupId: string, includeHidden: boolean, caip2ChainId: string) =>
  ['account', 'groupWithAddresses', groupId, includeHidden, caip2ChainId] as const;

async function getAccountListItems(accounts: IAccount[], caip2ChainId: string): Promise<AccountListItem[]> {
  const addresses = await getAddressService().getAddressesByAccountsAndChain({ accountIds: accounts.map((account) => account.id), caip2ChainId });
  const addressesByAccount = new Map<string, IAddress>();

  for (const address of addresses) {
    if (addressesByAccount.has(address.accountId)) {
      throw new Error(`An explicit address is required for account ${address.accountId} on ${caip2ChainId}.`);
    }

    addressesByAccount.set(address.accountId, address);
  }

  return accounts.map((account) => {
    const address = addressesByAccount.get(account.id);
    return { ...account, address: address?.address ?? '', addressId: address?.addressId ?? null };
  });
}

type RemoveAccountMutationResult = {
  disconnectAddresses: string[];
  shouldInvalidateVault: boolean;
};

function getUniqueAddresses(addresses: Array<string | null | undefined>): string[] {
  return Array.from(new Set(addresses.filter((address): address is string => typeof address === 'string' && address.length > 0)));
}

async function tryDisconnectSessions(disconnectByAddresses: (addresses: string[]) => Promise<unknown>, addresses: string[]): Promise<void> {
  if (!addresses.length) {
    return;
  }

  try {
    await disconnectByAddresses(addresses);
  } catch (error) {
    console.warn('[service/account] Failed to disconnect WalletConnect sessions after account removal.', error);
  }
}

function updateSelectedAccountSnapshot(data: IAccount | IAccount[] | null | undefined, accountId: string): IAccount | IAccount[] | null | undefined {
  if (Array.isArray(data)) {
    return data.map((account) => ({
      ...account,
      selected: account.id === accountId,
    }));
  }

  if (!data) {
    return data;
  }

  return {
    ...data,
    selected: data.id === accountId,
  };
}

export function updateAccountSelectionCache(queryClient: QueryClient, account: IAccount): void {
  queryClient.setQueryData(getCurrentAccountKey(), account);
  queryClient.setQueriesData<IAccount | IAccount[] | null>({ queryKey: getAccountRootKey() }, (data) => updateSelectedAccountSnapshot(data, account.id));
}

/**
 * Fetch the currently selected account.
 * @example
 * const { data: currentAccount } = useCurrentAccount();
 */
export function useCurrentAccount(): AccountQuery {
  const service = getAccountService();
  return useQuery({
    queryKey: getCurrentAccountKey(),
    queryFn: () => service.getCurrentAccount(),
  });
}

/**
 * Fetch all accounts.
 * @example
 * const { data: accounts } = useAccounts(true);
 */
export function useAccounts(includeHidden = false): AccountsQuery {
  const service = getAccountService();
  return useQuery({
    queryKey: getAccountListKey(includeHidden),
    queryFn: () => service.listAccounts({ includeHidden }),
  });
}

export function useAccountsWithAddresses(includeHidden = false): UseQueryResult<AccountListItem[]> {
  const service = getAccountService();
  const queryClient = useQueryClient();
  const { data: network } = useCurrentNetwork();
  const caip2ChainId = network?.caip2ChainId ?? '';

  return useQuery({
    queryKey: getAccountsWithAddressesKey(includeHidden, caip2ChainId),
    enabled: !!caip2ChainId,
    queryFn: async () => {
      const accounts = await queryClient.fetchQuery({
        queryKey: getAccountListKey(includeHidden),
        queryFn: () => service.listAccounts({ includeHidden }),
        staleTime: Infinity,
      });

      return getAccountListItems(accounts, caip2ChainId);
    },
  });
}

/**
 * Fetch accounts of a specific group.
 * @example
 * const { data: groupAccounts } = useAccountsOfGroup(groupId);
 */
export function useAccountsOfGroup(accountGroupId: string, includeHidden = false): AccountsQuery {
  const service = getAccountService();
  return useQuery({
    queryKey: getAccountGroupKey(accountGroupId, includeHidden),
    queryFn: () => service.getAccountsByGroup(accountGroupId, { includeHidden }),
    enabled: !!accountGroupId,
  });
}

export function useGroupAccountsWithAddresses(accountGroupId: string, includeHidden = false): UseQueryResult<AccountListItem[]> {
  const service = getAccountService();
  const queryClient = useQueryClient();
  const { data: network } = useCurrentNetwork();
  const caip2ChainId = network?.caip2ChainId ?? '';

  return useQuery({
    queryKey: getGroupAccountsWithAddressesKey(accountGroupId, includeHidden, caip2ChainId),
    enabled: !!accountGroupId && !!caip2ChainId,
    queryFn: async () => {
      const accounts = await queryClient.fetchQuery({
        queryKey: getAccountGroupKey(accountGroupId, includeHidden),
        queryFn: () => service.getAccountsByGroup(accountGroupId, { includeHidden }),
        staleTime: Infinity,
      });

      return getAccountListItems(accounts, caip2ChainId);
    },
  });
}

/**
 * Fetch account by id.
 */
export function useAccountById(accountId: string | null | undefined): AccountQuery {
  const service = getAccountService();
  return useQuery({
    queryKey: getAccountByIdKey(accountId ?? ''),
    queryFn: () => (accountId ? service.getAccountById(accountId) : Promise.resolve(null)),
    enabled: !!accountId,
  });
}

/**
 * Read the address for the homepage account and chain.
 * @example
 * const { data: currentAddress } = useCurrentAddress();
 */
export function useCurrentAddress(): CurrentAddressQuery {
  const account = useCurrentAccount();
  const network = useCurrentNetwork();
  return useAccountAddress(account.data?.id, network.data?.caip2ChainId);
}

export function useAccountAddress(accountId: string | null | undefined, caip2ChainId: string | null | undefined): CurrentAddressQuery {
  const service = getAddressService();
  return useQuery({
    queryKey: getAccountAddressKey(accountId ?? '', caip2ChainId ?? ''),
    enabled: !!accountId && !!caip2ChainId,
    queryFn: () => (accountId && caip2ChainId ? service.getAddressByAccountAndChain({ accountId, caip2ChainId }) : null),
    select: (address) => (address ? { id: address.addressId, value: address.address } : null),
  });
}

/**
 * Switch the selected account and refresh account queries.
 * @example
 * const switchAccount = useSwitchAccount();
 * await switchAccount('acc_1');
 */
export function useSwitchAccount() {
  const service = getAccountService();
  const queryClient = useQueryClient();
  return useCallback(
    async (accountId: string) => {
      const targetAccount = await service.getAccountById(accountId);

      await service.switchAccount(accountId);

      if (targetAccount) {
        updateAccountSelectionCache(queryClient, { ...targetAccount, selected: true });
      }

      await queryClient.invalidateQueries({ queryKey: getAccountRootKey(), refetchType: 'inactive' });
    },
    [service, queryClient],
  );
}

/**
 * Update account nickname and refresh account queries.
 * @example
 * const updateNickname = useUpdateAccountNickname();
 * await updateNickname('acc_1', 'Main');
 */
export function useUpdateAccountNickname() {
  const service = getAccountService();
  const queryClient = useQueryClient();
  return useCallback(
    async (accountId: string, nickname: string) => {
      await service.updateAccountNickName(accountId, nickname);
      await queryClient.invalidateQueries({ queryKey: getAccountRootKey() });
    },
    [service, queryClient],
  );
}

/**
 * Remove an account through the service layer and refresh dependent caches.
 * Grouped vault accounts are hidden because HD/BSIM groups manage a visible account set by index.
 * Standalone vault accounts remove the whole backing vault.
 */
export function useRemoveAccount() {
  const accountService = getAccountService();
  const accountGroupService = getAccountGroupService();
  const vaultService = getVaultService();
  const disconnectByAddresses = useDisconnectWalletConnectSessionsByAddresses();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (accountId: string): Promise<RemoveAccountMutationResult> => {
      const account = await accountService.getAccountById(accountId);
      if (!account) {
        throw new Error(`Account ${accountId} not found.`);
      }
      if (account.selected) {
        throw new Error('Selected account cannot be removed.');
      }

      const accountGroup = await accountGroupService.getGroup(account.accountGroupId, { includeHidden: true });
      if (!accountGroup) {
        throw new Error(`AccountGroup ${account.accountGroupId} not found.`);
      }

      const network = await getNetworkService().getCurrentNetwork();
      const address = await getAddressService().getAddressByAccountAndChain({ accountId: account.id, caip2ChainId: network.caip2ChainId });

      if (accountGroup.isGroup) {
        await accountService.setAccountHidden(account.id, true);
        return {
          disconnectAddresses: getUniqueAddresses([address?.address]),
          shouldInvalidateVault: false,
        };
      }

      await getAuthService().getPassword();
      await vaultService.deleteVault(accountGroup.vaultId);
      return {
        disconnectAddresses: getUniqueAddresses([address?.address]),
        shouldInvalidateVault: true,
      };
    },
    onSuccess: async (result) => {
      const invalidations = [
        queryClient.invalidateQueries({ queryKey: getAccountRootKey() }),
        queryClient.invalidateQueries({ queryKey: getAddressRootKey() }),
        queryClient.invalidateQueries({ queryKey: getAccountGroupRootKey() }),
      ];

      if (result.shouldInvalidateVault) {
        invalidations.push(queryClient.invalidateQueries({ queryKey: getVaultRootKey() }));
      }

      await Promise.all(invalidations);
      await tryDisconnectSessions(disconnectByAddresses, result.disconnectAddresses);
    },
  });
}

/**
 * Apply visible account indexes for a group (create missing accounts + hide/show existing ones).
 */
export function useApplyGroupVisibleIndexes() {
  const service = getAccountService();
  const queryClient = useQueryClient();
  return useCallback(
    async (params: { accountGroupId: string; visibleIndexes: number[]; mnemonic?: string }) => {
      const result = await service.applyGroupVisibleIndexes(params);
      await queryClient.invalidateQueries({ queryKey: getAccountRootKey() });
      await queryClient.invalidateQueries({ queryKey: getAccountGroupRootKey() });
      await queryClient.invalidateQueries({ queryKey: getAddressRootKey() });
      return result;
    },
    [service, queryClient],
  );
}
