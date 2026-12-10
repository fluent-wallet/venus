import { useCurrentNetwork, useNetworks } from './network';

export function useSelectableNetworks() {
  const { data: networks } = useNetworks();
  const { data: currentNetwork } = useCurrentNetwork();
  return { networks: networks ?? [], currentNetworkId: currentNetwork?.id };
}
