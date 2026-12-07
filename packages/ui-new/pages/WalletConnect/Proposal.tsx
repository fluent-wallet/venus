import useInAsync from '@hooks/useInAsync';
import ConnectDapp from '@modules/ConnectDapp';
import { ConnectionAccountSelectorStackName, type StackScreenProps, type WalletConnectProposalStackName } from '@router/configs';
import { useApproval } from '@service/approval';
import { useNetworks } from '@service/network';
import { useWalletConnectProposalAccounts } from '@service/walletConnect';
import matchRPCErrorMessage from '@utils/matchRPCErrorMssage';
import { showMessage } from 'react-native-flash-message';

export default function WalletConnectProposal({ navigation, route }: StackScreenProps<typeof WalletConnectProposalStackName>) {
  const { approvalId, request, selection } = route.params;
  const approval = useApproval(approvalId);
  const { data: accounts = [] } = useWalletConnectProposalAccounts(request);
  const { data: networks = [] } = useNetworks();
  const matches = accounts.filter((account) => account.id === request.accountId);
  const selected = selection
    ? accounts.find((account) => account.id === selection.accountId && account.addressId === selection.addressId)
    : matches.length === 1
      ? matches[0]
      : undefined;
  const approvedChains = selected?.chains ?? request.chains;
  const connectedNetworks = networks
    .filter((network) => approvedChains.includes(network.caip2ChainId))
    .map((network) => ({ id: network.id, name: network.name, icon: network.icon ?? '' }));
  const { inAsync, execAsync: handleApprove } = useInAsync(async () => {
    if (!selected) return;
    try {
      await approval.approve({ accounts: [{ accountId: selected.id, addressId: selected.addressId }] });
    } catch (error) {
      showMessage({ message: matchRPCErrorMessage(error as Parameters<typeof matchRPCErrorMessage>[0]), type: 'danger' });
    }
  });

  return (
    <ConnectDapp
      name={request.metadata.name}
      url={request.metadata.url || request.origin}
      icons={request.metadata.icons ?? []}
      networks={connectedNetworks}
      account={{
        name: selected?.nickname ?? '',
        address: selected?.address ?? '',
        onSelect: () =>
          navigation.navigate(ConnectionAccountSelectorStackName, {
            approvalId,
            caip2ChainId: selected?.caip2ChainId ?? request.chains[0],
            accountId: selected?.id ?? request.accountId,
            addressId: selected?.addressId ?? null,
            allowedAddressIds: accounts.map((account) => account.addressId),
            returnRouteKey: route.key,
          }),
      }}
      onApprove={handleApprove}
      onReject={() => approval.reject()}
      approving={inAsync || approval.processing}
      rejecting={false}
      disabled={!selected || connectedNetworks.length !== approvedChains.length}
    />
  );
}
