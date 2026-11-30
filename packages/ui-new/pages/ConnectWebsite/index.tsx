import ConnectDapp from '@modules/ConnectDapp';
import { ConnectionAccountSelectorStackName, type ConnectWebsiteStackName, type StackScreenProps } from '@router/configs';
import { useCurrentAccount } from '@service/account';
import { useConnectionAccounts } from '@service/connectionAccounts';
import { getExternalRequestsService } from '@service/core';
import { useNetworks } from '@service/network';
import { useEffect, useState } from 'react';

export default function ConnectWebsite({ navigation, route }: StackScreenProps<typeof ConnectWebsiteStackName>) {
  const { requestId, request, selection } = route.params;
  const accounts = useConnectionAccounts(request.caip2ChainId);
  const { data: currentAccount } = useCurrentAccount();
  const { data: networks = [] } = useNetworks();
  const [approving, setApproving] = useState(false);
  const initialAccountId = request.accountId ?? currentAccount?.id;
  const initialAddresses = accounts.data?.filter((account) => account.id === initialAccountId) ?? [];
  const selected = selection
    ? accounts.data?.find((account) => account.id === selection.accountId && account.addressId === selection.addressId)
    : initialAddresses.length === 1
      ? initialAddresses[0]
      : undefined;
  const network = networks.find((network) => network.caip2ChainId === request.caip2ChainId);
  const externalRequests = getExternalRequestsService();

  useEffect(() => () => externalRequests.cancel({ requestId }), [externalRequests, requestId]);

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
        void externalRequests.approve({ requestId, data: { accountId: selected.id, addressId: selected.addressId } }).catch((error) => console.warn(error));
      }}
      onReject={() => externalRequests.cancel({ requestId })}
      approving={approving}
      rejecting={false}
      disabled={!selected?.addressId || !network}
    />
  );
}
