import { CoreError, DAPP_ACCOUNT_UNAUTHORIZED, DAPP_NETWORK_NOT_FOUND } from '@core/errors';
import type { AccountService, AddressService, IAddress } from '@core/services';
import { z } from 'zod';
import type { WalletConnectProposalAccount, WalletConnectProposalNetworks } from './types';

const approvalInput = z.object({ accounts: z.array(z.object({ accountId: z.string().min(1), addressId: z.string().min(1) })).min(1) });

type Services = {
  accounts: Pick<AccountService, 'getAccountById' | 'listAccounts'>;
  addresses: Pick<AddressService, 'getAddressById' | 'getAddressesByAccountAndChain' | 'getAddressesByAccountsAndChain'>;
};

export class WalletConnectProposalAccounts {
  constructor(private readonly services: Services) {}

  async getProposalAccounts({ chains, requiredChains }: WalletConnectProposalNetworks): Promise<WalletConnectProposalAccount[]> {
    const accounts = await this.services.accounts.listAccounts();
    const accountIds = accounts.map((account) => account.id);
    const byId = new Map(accounts.map((account) => [account.id, account]));
    const candidateChains = requiredChains.length ? [requiredChains[0]] : chains;
    const available = (
      await Promise.all(candidateChains.map((caip2ChainId) => this.services.addresses.getAddressesByAccountsAndChain({ accountIds, caip2ChainId })))
    ).flat();
    const addresses = [...new Map(available.map((address) => [`${address.accountId}:${address.address.toLowerCase()}`, address])).values()];
    const choices = await Promise.all(
      addresses.map(async (selected) => {
        const account = byId.get(selected.accountId);
        if (!account) return null;
        const available = await this.getAvailableAddresses(selected, chains);
        if (!requiredChains.every((chain) => available.some((address) => address.caip2ChainId === chain))) return null;
        return {
          ...account,
          addressId: selected.addressId,
          address: selected.address,
          caip2ChainId: selected.caip2ChainId,
          chains: available.map((address) => address.caip2ChainId),
        };
      }),
    );
    return choices.filter((choice) => choice !== null);
  }

  async prepareAccounts(data: unknown, { chains, requiredChains }: WalletConnectProposalNetworks): Promise<{ chains: string[]; addresses: IAddress[] }> {
    const { accounts } = approvalInput.parse(data);
    const selected = await Promise.all(
      accounts.map(async ({ accountId, addressId }) => {
        const account = await this.services.accounts.getAccountById(accountId);
        const address = await this.services.addresses.getAddressById(addressId);
        if (!account || address.accountId !== accountId || !chains.includes(address.caip2ChainId)) {
          throw new CoreError({ code: DAPP_ACCOUNT_UNAUTHORIZED, message: 'The selected account is unavailable.' });
        }
        return this.getAvailableAddresses(address, chains);
      }),
    );

    const approvedChains = chains.filter((chain) => selected.every((addresses) => addresses.some((address) => address.caip2ChainId === chain)));
    if (!approvedChains.length || !requiredChains.every((chain) => approvedChains.includes(chain))) {
      throw new CoreError({ code: DAPP_NETWORK_NOT_FOUND, message: 'The selected accounts are unavailable on a required network.' });
    }
    const addresses = selected.flat().filter((address) => approvedChains.includes(address.caip2ChainId));
    return { chains: approvedChains, addresses: [...new Map(addresses.map((address) => [address.addressId, address])).values()] };
  }

  private async getAvailableAddresses(selected: IAddress, chains: string[]): Promise<IAddress[]> {
    // EVM approvals use the selected address on every approved chain.
    const addresses = await Promise.all(
      chains.map(async (caip2ChainId) => {
        if (caip2ChainId === selected.caip2ChainId) return selected;
        const candidates = await this.services.addresses.getAddressesByAccountAndChain({ accountId: selected.accountId, caip2ChainId });
        return candidates.find((address) => address.address.toLowerCase() === selected.address.toLowerCase());
      }),
    );
    return addresses.filter((address) => address !== undefined);
  }
}
