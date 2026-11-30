import { NetworkType } from '@core/utils/consts';
import useInAsync from '@hooks/useInAsync';
import ConnectDapp from '@modules/ConnectDapp';
import { AccountSelectorStackName, type StackScreenProps, type WalletConnectProposalStackName } from '@router/configs';
import { useCurrentAccount, useCurrentAddress } from '@service/account';
import { getExternalRequestsService, getRuntimeConfig } from '@service/core';
import { useNetworks } from '@service/network';
import { useCallback, useEffect, useRef } from 'react';

const extractEip155Chains = (requiredNamespaces: unknown, optionalNamespaces: unknown): string[] => {
  const chains = new Set<string>();

  const collectFromNamespaces = (namespaces: unknown) => {
    if (!namespaces || typeof namespaces !== 'object') return;
    for (const [key, value] of Object.entries(namespaces as Record<string, unknown>)) {
      if (!key.startsWith('eip155')) continue;

      if (key.includes(':')) {
        chains.add(key);
        continue;
      }

      if (!value || typeof value !== 'object') continue;
      const list = (value as { chains?: unknown }).chains;
      if (Array.isArray(list)) {
        for (const item of list) {
          if (typeof item === 'string' && item.startsWith('eip155:')) chains.add(item);
        }
      }
    }
  };

  collectFromNamespaces(requiredNamespaces);
  collectFromNamespaces(optionalNamespaces);

  return Array.from(chains);
};

export default function WalletConnectProposal({ navigation, route }: StackScreenProps<typeof WalletConnectProposalStackName>) {
  const { requestId: runtimeRequestId, request: runtimeRequest } = route.params;
  const requestSettledRef = useRef(false);

  const metadata = runtimeRequest?.metadata ?? {};

  const name = typeof metadata?.name === 'string' ? metadata.name : '';
  const url = typeof metadata?.url === 'string' && metadata.url ? metadata.url : (runtimeRequest?.origin ?? '');
  const icons = Array.isArray(metadata?.icons) ? (metadata.icons as unknown[]).filter((x): x is string => typeof x === 'string') : [];

  const networksQuery = useNetworks();
  const networks = networksQuery.data ?? [];

  const allowedEip155Chains = getRuntimeConfig().walletConnect?.allowedEip155Chains ?? null;
  const requestedChains = extractEip155Chains(runtimeRequest?.requiredNamespaces, runtimeRequest?.optionalNamespaces);
  const displayChains =
    Array.isArray(allowedEip155Chains) && allowedEip155Chains.length > 0 ? requestedChains.filter((c) => allowedEip155Chains.includes(c)) : requestedChains;

  const connectedNetworks = networks
    .filter((n) => n.networkType === NetworkType.Ethereum && displayChains.includes(n.caip2ChainId))
    .map((n) => ({ icon: n.icon ?? '', name: n.name, netId: n.netId, id: n.id, networkType: n.networkType }));

  const { data: currentAccount } = useCurrentAccount();
  const { data: currentAddress } = useCurrentAddress();
  const currentAddressValue = currentAddress?.value ?? '';

  const _handleApprove = useCallback(async () => {
    if (requestSettledRef.current) return;
    requestSettledRef.current = true;
    navigation.goBack();
    try {
      await getExternalRequestsService().approve({ requestId: runtimeRequestId });
    } catch (error) {
      console.log(error);
    }
  }, [navigation, runtimeRequestId]);

  const _handleReject = useCallback(async () => {
    if (requestSettledRef.current) return;
    navigation.goBack();
  }, [navigation]);

  useEffect(
    () => () => {
      if (requestSettledRef.current) return;
      requestSettledRef.current = true;
      try {
        getExternalRequestsService().reject({ requestId: runtimeRequestId });
      } catch (error) {
        console.log(error);
      }
    },
    [runtimeRequestId],
  );

  const { inAsync: inApproving, execAsync: handleApprove } = useInAsync(_handleApprove);
  const { inAsync: inRejecting, execAsync: handleReject } = useInAsync(_handleReject);

  return (
    <ConnectDapp
      name={name}
      url={url}
      icons={icons}
      accountName={currentAccount?.nickname ?? ''}
      address={currentAddressValue}
      networks={connectedNetworks}
      onSelectAccount={() => navigation.navigate(AccountSelectorStackName)}
      onApprove={handleApprove}
      onReject={handleReject}
      approving={inApproving}
      rejecting={inRejecting}
    />
  );
}
