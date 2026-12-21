import { useQuery } from '@tanstack/react-query';
import type { AccountListItem } from './account';
import { getAccountService, getAddressService } from './core';

export function useConnectionAccounts(caip2ChainId?: string, addressIds?: string[]) {
  return useQuery({
    queryKey: ['account', 'connectionAddresses', caip2ChainId, addressIds ?? null],
    enabled: !!caip2ChainId,
    queryFn: async (): Promise<Array<AccountListItem & { addressId: string; caip2ChainId: string }>> => {
      if (!caip2ChainId) return [];

      const accounts = await getAccountService().listAccounts({ includeHidden: true });
      const addresses = addressIds
        ? await Promise.all(addressIds.map((addressId) => getAddressService().getAddressById(addressId)))
        : await getAddressService().getAddressesByAccountsAndChain({ accountIds: accounts.map((account) => account.id), caip2ChainId });
      const accountsById = new Map(accounts.map((account) => [account.id, account]));
      // Each persisted address is a separate choice when an account has several on this chain.
      return addresses.flatMap((address) => {
        const account = accountsById.get(address.accountId);
        return account ? [{ ...account, address: address.address, addressId: address.addressId, caip2ChainId: address.caip2ChainId }] : [];
      });
    },
  });
}
