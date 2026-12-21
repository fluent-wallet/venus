import ConnectDapp from '@modules/ConnectDapp';
import { ConnectionAccountSelectorStackName, ConnectionNetworkSelectorStackName, type ConnectWebsiteStackName, type StackScreenProps } from '@router/configs';
import { useDismissApprovalOnUnmount } from '@service/approval';
import { useBrowserSiteIcon } from '@service/browserTabs';
import { getApprovalService } from '@service/core';
import { useApproveSiteConnection } from '@service/siteConnection';
import matchRPCErrorMessage from '@utils/matchRPCErrorMssage';
import { useState } from 'react';
import { showMessage } from 'react-native-flash-message';
import { useConnectionSelection } from './useConnectionSelection';

export default function ConnectWebsite({ navigation, route }: StackScreenProps<typeof ConnectWebsiteStackName>) {
  const { origin, caip2ChainId, networkLocked, approvalId } = route.params;
  const { selectedAccounts, selectedNetworks, selectedNetworkIds, availableNetworkIds, connectionApproval } = useConnectionSelection(route.params);
  const approveConnection = useApproveSiteConnection(origin, approvalId);
  const { data: iconUrl } = useBrowserSiteIcon(origin);
  const [approving, setApproving] = useState(false);
  useDismissApprovalOnUnmount(approvalId);

  function openAccountSelector() {
    navigation.navigate(ConnectionAccountSelectorStackName, {
      approvalId,
      caip2ChainId,
      selectedAddressIds: selectedAccounts.map((account) => account.addressId),
      returnRouteKey: route.key,
    });
  }

  function openNetworkSelector() {
    navigation.navigate(ConnectionNetworkSelectorStackName, {
      approvalId,
      allowedCaip2ChainIds: availableNetworkIds,
      selectedCaip2ChainIds: selectedNetworkIds,
      returnRouteKey: route.key,
    });
  }

  function handleApprove() {
    if (!connectionApproval || approving) return;
    setApproving(true);
    void approveConnection
      .mutateAsync(connectionApproval)
      .then(() => {
        if (!approvalId) navigation.goBack();
      })
      .catch((error: Error) => {
        setApproving(false);
        showMessage({ message: matchRPCErrorMessage(error), type: 'danger' });
      });
  }

  function handleReject() {
    if (approving) return;
    if (approvalId) getApprovalService().reject({ approvalId });
    else navigation.goBack();
  }

  return (
    <ConnectDapp
      name={new URL(origin).hostname}
      url={origin}
      icons={iconUrl ? [iconUrl] : []}
      networks={selectedNetworks}
      onSelectNetworks={networkLocked ? undefined : openNetworkSelector}
      accounts={{
        items: selectedAccounts.map((account) => ({ name: account.nickname, address: account.address })),
        onSelect: openAccountSelector,
      }}
      onApprove={handleApprove}
      onReject={handleReject}
      approving={approving}
      rejecting={false}
      disabled={!connectionApproval}
    />
  );
}
