import ConnectDapp from '@modules/ConnectDapp';
import type { StackScreenProps, SwitchWebsiteNetworkStackName } from '@router/configs';
import { useAccountById } from '@service/account';
import { useNetworkSwitchApproval } from '@service/approval';
import { useBrowserSiteIcon } from '@service/browserTabs';
import { useNetworks } from '@service/network';
import { useTranslation } from 'react-i18next';

export default function SwitchWebsiteNetwork({ route }: StackScreenProps<typeof SwitchWebsiteNetworkStackName>) {
  const { approvalId, request } = route.params;
  const { data: networks = [] } = useNetworks();
  const { data: iconUrl } = useBrowserSiteIcon(request.origin);
  const { data: account } = useAccountById(request.currentAddress?.accountId);
  const { t } = useTranslation();
  const network = networks.find((network) => network.caip2ChainId === request.caip2ChainId);
  const approval = useNetworkSwitchApproval(approvalId);

  return (
    <ConnectDapp
      name={new URL(request.origin).hostname}
      url={request.origin}
      icons={iconUrl ? [iconUrl] : []}
      description={
        request.currentAddress && network ? t('browser.authorizeNetworkDescription', { network: network.name }) : t('browser.switchNetworkDescription')
      }
      approveLabel={t('browser.switchNetwork')}
      connectedAccount={request.currentAddress ? { name: account?.nickname ?? '', address: request.currentAddress.address } : undefined}
      networks={network ? [network] : []}
      onApprove={() => {
        if (!network || approval.processing) return;
        void approval.approve().catch(console.warn);
      }}
      onReject={() => {
        if (!approval.processing) approval.reject();
      }}
      approving={approval.processing}
      rejecting={false}
      disabled={!network}
    />
  );
}
