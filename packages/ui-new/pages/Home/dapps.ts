import type { INetwork } from '@core/services/network/types';
import { ChainType, Networks, NetworkType } from '@core/utils/consts';

export type DappNetwork = Pick<INetwork, 'caip2ChainId' | 'name' | 'icon' | 'networkType' | 'netId'>;

const fixedDappNetworks = {
  'eip155:1030': {
    caip2ChainId: Networks['Conflux eSpace'].caip2ChainId,
    name: 'Conflux eSpace',
    icon: Networks['Conflux eSpace'].icon,
    networkType: Networks['Conflux eSpace'].networkType,
    netId: Networks['Conflux eSpace'].netId,
  },
  'conflux:cfx': {
    caip2ChainId: Networks['Conflux Mainnet'].caip2ChainId,
    name: 'Conflux Core Space',
    icon: Networks['Conflux Mainnet'].icon,
    networkType: Networks['Conflux Mainnet'].networkType,
    netId: Networks['Conflux Mainnet'].netId,
  },
} satisfies Record<string, DappNetwork>;

export const BUILT_IN_DAPPS = [
  {
    id: 'swappi',
    name: 'Swappi',
    descriptionKey: 'browser.dapps.swappi',
    url: 'https://app.swappi.io/#/swap',
    networkSupport: ['eip155:1030'],
  },
  {
    id: 'meson',
    name: 'Meson',
    descriptionKey: 'browser.dapps.meson',
    url: 'https://meson.fi/',
    networkSupport: 'all',
  },
  {
    id: 'wallfreex',
    name: 'WallFreeX',
    descriptionKey: 'browser.dapps.wallfreex',
    url: 'https://app.wallfreex.com/swap?sourceToken=CFX',
    networkSupport: ['eip155:1030'],
  },
  {
    id: 'dforce',
    name: 'Dforce',
    descriptionKey: 'browser.dapps.dforce',
    url: 'https://rwa.dforce.network/#/Earn',
    networkSupport: 'all',
  },
  {
    id: 'abc-pool',
    name: 'ABC Pool',
    descriptionKey: 'browser.dapps.abcPool',
    url: 'https://app.unitus.finance/#/lending',
    networkSupport: ['eip155:1030', 'conflux:cfx'],
  },
  {
    id: 'bitunion',
    name: 'Bitunion',
    descriptionKey: 'browser.dapps.bitunion',
    url: 'https://bitunion.io/',
    networkSupport: ['eip155:1030'],
  },
] as const;

export type BuiltInDapp = (typeof BUILT_IN_DAPPS)[number];

export function findBuiltInDapp(url: string): BuiltInDapp | undefined {
  return BUILT_IN_DAPPS.find((dapp) => dapp.url === url);
}

export function getDappSupportedNetworks(dapp: BuiltInDapp, networks: readonly INetwork[]): DappNetwork[] {
  if (dapp.networkSupport !== 'all') return dapp.networkSupport.map((chainId) => fixedDappNetworks[chainId]);

  return networks
    .filter((network) => network.networkType === NetworkType.Ethereum && network.chainType === ChainType.Mainnet && !!network.endpoint)
    .map(({ caip2ChainId, name, icon, networkType, netId }) => ({ caip2ChainId, name, icon, networkType, netId }));
}
