import ConnectDapp from '@modules/ConnectDapp';
import { ConnectionAccountSelectorStackName, type ConnectWebsiteStackName, type StackScreenProps } from '@router/configs';
import { useCurrentAccount } from '@service/account';
import { useConnectionAccounts } from '@service/connectionAccounts';
import { getExternalRequestsService } from '@service/core';
import { useNetworks } from '@service/network';
import { useApproveSiteConnection } from '@service/siteConnection';
import { useEffect, useState } from 'react';

export default function ConnectWebsite({ navigation, route }: StackScreenProps<typeof ConnectWebsiteStackName>) {
  const params = route.params;
  const requestId = 'requestId' in params ? params.requestId : undefined;
  const request = 'request' in params ? params.request : params;
  const { selection } = params;
  const accounts = useConnectionAccounts(request.caip2ChainId);
  const approveConnection = useApproveSiteConnection(request.origin, request.caip2ChainId);
  const { data: currentAccount } = useCurrentAccount();
  const { data: networks = [] } = useNetworks();
  const [approving, setApproving] = useState(false);
  const initialAccountId = request.accountId ?? currentAccount?.id;
  const initialAddresses = accounts.data?.filter((account) => account.id === initialAccountId) ?? [];
  const choice = selection ?? ('addressId' in params ? params : undefined);
  const selected = choice
    ? accounts.data?.find((account) => account.id === choice.accountId && account.addressId === choice.addressId)
    : initialAddresses.length === 1
      ? initialAddresses[0]
      : undefined;
  const network = networks.find((network) => network.caip2ChainId === request.caip2ChainId);
  const externalRequests = getExternalRequestsService();

  useEffect(
    () => () => {
      if (requestId) externalRequests.cancel({ requestId });
    },
    [externalRequests, requestId],
  );

  return (
    <ConnectDapp
      name={new URL(request.origin).hostname}
      url={request.origin}
      icons={[]}
      accountName={selected?.nickname ?? initialAddresses[0]?.nickname ?? ''}
      address={selected?.address ?? ''}
      networks={network ? [{ id: network.id, icon: network.icon ?? '', name: network.name }] : []}
      onSelectAccount={() =>
        navigation.navigate(ConnectionAccountSelectorStackName, {
          requestId,
          caip2ChainId: request.caip2ChainId,
          accountId: selected?.id ?? initialAccountId ?? null,
          addressId: selected?.addressId ?? null,
          returnRouteKey: route.key,
        })
      }
      onApprove={() => {
        if (!selected?.addressId || approving) return;
        setApproving(true);
        const data = { accountId: selected.id, addressId: selected.addressId };
        const approval = requestId ? externalRequests.approve({ requestId, data }) : approveConnection.mutateAsync(data).then(() => navigation.goBack());
        void approval.catch((error) => {
          setApproving(false);
          console.warn(error);
        });
      }}
      onReject={() => (requestId ? externalRequests.cancel({ requestId }) : navigation.goBack())}
      approving={approving}
      rejecting={false}
      disabled={!selected?.addressId || !network}
    />
  );
}
