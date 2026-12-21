import type { WalletConnectProposalApprovalInput } from '@core/modules/walletConnect';
import type { RootStackParamList, WalletConnectProposalStackName } from '@router/configs';
import { useAccountGroups } from '@service/accountGroup';
import { buildAccountSections } from '@service/accountSections';
import { sortConnectionNetworks, useNetworks } from '@service/network';
import { useWalletConnectProposalAccounts } from '@service/walletConnect';
import { useMemo } from 'react';

export function useProposalSelection(params: RootStackParamList[typeof WalletConnectProposalStackName]) {
  const { request, selectedAccounts: accountChoices, selectedCaip2ChainIds: networkChoices } = params;
  const { data: accounts = [], isSuccess: accountsReady } = useWalletConnectProposalAccounts(request);
  const { data: groups = [], isSuccess: groupsReady } = useAccountGroups(true);
  const { data: networks = [], isSuccess: networksReady } = useNetworks();
  const orderedAccounts = useMemo(() => buildAccountSections(accounts, groups).flatMap((section) => section.data), [accounts, groups]);

  let selectedAccounts: typeof orderedAccounts;
  if (accountChoices === undefined) {
    const defaultAccounts = orderedAccounts.filter((account) => account.id === request.accountId);
    selectedAccounts = defaultAccounts.length === 1 ? defaultAccounts : [];
  } else {
    selectedAccounts = orderedAccounts.filter((account) =>
      accountChoices.some((choice) => choice.accountId === account.id && choice.addressId === account.addressId),
    );
  }

  const availableNetworks = sortConnectionNetworks(
    networks.filter(
      (network) => request.chains.includes(network.caip2ChainId) && selectedAccounts.every((account) => account.chains.includes(network.caip2ChainId)),
    ),
  );
  const selectedNetworks =
    networkChoices === undefined ? availableNetworks : availableNetworks.filter((network) => networkChoices.includes(network.caip2ChainId));
  const selectedNetworkIds = networkChoices ?? selectedNetworks.map((network) => network.caip2ChainId);

  const dataReady = accountsReady && groupsReady && networksReady;
  const allAccountsAvailable = accountChoices === undefined || selectedAccounts.length === accountChoices.length;
  const allNetworksAvailable = networkChoices === undefined || selectedNetworks.length === networkChoices.length;
  const requiredNetworksSelected = request.requiredChains.every((chainId) => selectedNetworks.some((network) => network.caip2ChainId === chainId));
  let approvalInput: WalletConnectProposalApprovalInput | null = null;
  if (dataReady && selectedAccounts.length && selectedNetworks.length && allAccountsAvailable && allNetworksAvailable && requiredNetworksSelected) {
    approvalInput = {
      accounts: selectedAccounts.map((account) => ({ accountId: account.id, addressId: account.addressId })),
      chains: selectedNetworks.map((network) => network.caip2ChainId),
    };
  }

  return {
    selectedAccounts,
    selectedNetworks,
    selectedNetworkIds,
    availableAddressIds: accounts.map((account) => account.addressId),
    availableNetworkIds: availableNetworks.map((network) => network.caip2ChainId),
    approvalInput,
  };
}
