import { useMemo } from 'react';
import { type AccountListItem, useAccountsWithAddresses, useCurrentAccount } from './account';
import { useAccountGroups } from './accountGroup';
import { type IAccountGroup, VaultType } from './core';

export type AccountSection<T extends AccountListItem = AccountListItem> = {
  key: string;
  group: IAccountGroup;
  data: T[];
};

export function buildAccountSections<T extends AccountListItem>(accounts: readonly T[], groups: readonly IAccountGroup[]): AccountSection<T>[] {
  const accountsByGroup = new Map<string, T[]>();
  for (const account of accounts) {
    if (account.hidden) continue;
    const groupAccounts = accountsByGroup.get(account.accountGroupId);
    if (groupAccounts) groupAccounts.push(account);
    else accountsByGroup.set(account.accountGroupId, [account]);
  }

  const sections: AccountSection<T>[] = [];
  for (const group of groups) {
    const data = accountsByGroup.get(group.id);
    if (!data?.length) continue;
    sections.push({ key: group.id, group, data: data.sort((a, b) => a.index - b.index) });
  }

  return sections.sort((a, b) => Number(b.group.vaultType === VaultType.BSIM) - Number(a.group.vaultType === VaultType.BSIM));
}

export function useAccountSections() {
  const accounts = useAccountsWithAddresses(false);
  const groups = useAccountGroups(true);
  const { data: currentAccount } = useCurrentAccount();
  const sections = useMemo(() => buildAccountSections(accounts.data ?? [], groups.data ?? []), [accounts.data, groups.data]);
  return { sections, currentAccountId: currentAccount?.id };
}
