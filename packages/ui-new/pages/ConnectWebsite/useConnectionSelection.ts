import type { SiteConnectionApproval } from '@core/services/connection/SiteConnectionService';
import { ChainType } from '@core/utils/consts';
import type { ConnectWebsiteStackName, RootStackParamList } from '@router/configs';
import { useCurrentAccount } from '@service/account';
import { useAccountGroups } from '@service/accountGroup';
import { buildAccountSections } from '@service/accountSections';
import { useConnectionAccounts } from '@service/connectionAccounts';
import { sortConnectionNetworks, useNetworks } from '@service/network';
import { useEffect, useMemo, useState } from 'react';

export function useConnectionSelection(params: RootStackParamList[typeof ConnectWebsiteStackName]) {
  const { data: accounts = [], isSuccess: accountsReady } = useConnectionAccounts(params.caip2ChainId);
  const { data: groups = [], isSuccess: groupsReady } = useAccountGroups(true);
  const { data: currentAccount } = useCurrentAccount();
  const { data: networks = [], isSuccess: networksReady } = useNetworks();
  const [initialAccountId, setInitialAccountId] = useState(currentAccount?.id ?? null);

  // Capture the first loaded home account without following later home changes.
  useEffect(() => {
    if (!initialAccountId && currentAccount?.id) setInitialAccountId(currentAccount.id);
  }, [initialAccountId, currentAccount?.id]);

  const orderedAccounts = useMemo(() => buildAccountSections(accounts, groups).flatMap((section) => section.data), [accounts, groups]);
  const requestedNetwork = networks.find((network) => network.caip2ChainId === params.caip2ChainId);
  const availableNetworks = sortConnectionNetworks(
    networks.filter((network) => {
      if (!network.endpoint) return false;
      return params.networkLocked ? network.caip2ChainId === params.caip2ChainId : network.networkType === requestedNetwork?.networkType;
    }),
  );

  const { selectedAccounts: accountChoices, selectedCaip2ChainIds: networkChoices } = params;
  let selectedAccounts: typeof orderedAccounts;
  if (accountChoices === undefined) {
    const defaultAccounts = orderedAccounts.filter((account) => account.id === initialAccountId);
    selectedAccounts = defaultAccounts.length === 1 ? defaultAccounts : [];
  } else {
    selectedAccounts = orderedAccounts.filter((account) =>
      accountChoices.some((choice) => choice.accountId === account.id && choice.addressId === account.addressId),
    );
  }

  const selectedNetworks = params.networkLocked
    ? availableNetworks
    : networkChoices === undefined
      ? availableNetworks.filter((network) => network.builtin && network.chainType === ChainType.Mainnet)
      : availableNetworks.filter((network) => networkChoices.includes(network.caip2ChainId));
  const selectedNetworkIds = params.networkLocked ? [params.caip2ChainId] : (networkChoices ?? selectedNetworks.map((network) => network.caip2ChainId));

  const firstAccount = selectedAccounts[0];
  const firstNetwork = selectedNetworks[0];
  const dataReady = accountsReady && groupsReady && networksReady;
  const allAccountsAvailable = accountChoices === undefined || selectedAccounts.length === accountChoices.length;
  const allNetworksAvailable = selectedNetworks.length === selectedNetworkIds.length;
  let connectionApproval: SiteConnectionApproval | null = null;
  if (dataReady && firstAccount && firstNetwork && allAccountsAvailable && allNetworksAvailable) {
    connectionApproval = {
      networkType: firstNetwork.networkType,
      accounts: selectedAccounts.map((account) => ({ accountId: account.id, addressId: account.addressId })),
      caip2ChainIds: selectedNetworks.map((network) => network.caip2ChainId),
      selectedAddressId: firstAccount.addressId,
      selectedCaip2ChainId: firstNetwork.caip2ChainId,
    };
  }

  return {
    selectedAccounts,
    selectedNetworks,
    selectedNetworkIds,
    availableNetworkIds: availableNetworks.map((network) => network.caip2ChainId),
    connectionApproval,
  };
}
