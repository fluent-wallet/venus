import useInAsync from '@hooks/useInAsync';
import ConnectDapp from '@modules/ConnectDapp';
import {
  ConnectionAccountSelectorStackName,
  ConnectionNetworkSelectorStackName,
  type StackScreenProps,
  type WalletConnectProposalStackName,
} from '@router/configs';
import { useWalletConnectProposalApproval } from '@service/approval';
import matchRPCErrorMessage from '@utils/matchRPCErrorMssage';
import { showMessage } from 'react-native-flash-message';
import { useProposalSelection } from './useProposalSelection';

export default function WalletConnectProposal({ navigation, route }: StackScreenProps<typeof WalletConnectProposalStackName>) {
  const { approvalId, request } = route.params;
  const { selectedAccounts, selectedNetworks, selectedNetworkIds, availableAddressIds, availableNetworkIds, approvalInput } = useProposalSelection(
    route.params,
  );
  const approval = useWalletConnectProposalApproval(approvalId);
  const { inAsync, execAsync: handleApprove } = useInAsync(async () => {
    if (!approvalInput) return;
    await approval.approve(approvalInput).catch((error: Error) => {
      showMessage({ message: matchRPCErrorMessage(error), type: 'danger' });
    });
  });

  function openAccountSelector() {
    navigation.navigate(ConnectionAccountSelectorStackName, {
      approvalId,
      caip2ChainId: selectedAccounts[0]?.caip2ChainId ?? request.chains[0],
      mode: 'multiple',
      selectedAddressIds: selectedAccounts.map((account) => account.addressId),
      allowedAddressIds: availableAddressIds,
      returnRouteKey: route.key,
    });
  }

  function openNetworkSelector() {
    navigation.navigate(ConnectionNetworkSelectorStackName, {
      approvalId,
      allowedCaip2ChainIds: availableNetworkIds,
      selectedCaip2ChainIds: selectedNetworkIds,
      requiredCaip2ChainIds: request.requiredChains,
      returnRouteKey: route.key,
    });
  }

  return (
    <ConnectDapp
      name={request.metadata.name}
      url={request.metadata.url || request.origin}
      icons={request.metadata.icons ?? []}
      networks={selectedNetworks}
      onSelectNetworks={openNetworkSelector}
      accounts={{
        items: selectedAccounts.map((account) => ({ name: account.nickname, address: account.address })),
        onSelect: openAccountSelector,
      }}
      onApprove={handleApprove}
      onReject={approval.reject}
      approving={inAsync || approval.processing}
      rejecting={false}
      disabled={!approvalInput}
    />
  );
}
