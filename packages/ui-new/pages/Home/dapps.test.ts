import type { INetwork } from '@core/services/network/types';
import { ChainType, Networks } from '@core/utils/consts';
import { BUILT_IN_DAPPS, type BuiltInDapp, getDappSupportedNetworks } from './dapps';

function requireDapp(id: BuiltInDapp['id']) {
  const dapp = BUILT_IN_DAPPS.find((dapp) => dapp.id === id);
  if (!dapp) throw new Error(`Missing built-in DApp: ${id}`);
  return dapp;
}

function network(definition: keyof typeof Networks, changes: Partial<INetwork> = {}): INetwork {
  const source = Networks[definition];
  return {
    ...source,
    id: source.caip2ChainId,
    endpointsList: [{ endpoint: source.endpoint, type: 'inner' }],
    ...changes,
  };
}

it('keeps fixed support independent of wallet networks', () => {
  const configured = [network('Ethereum Mainnet')];
  expect(getDappSupportedNetworks(requireDapp('abc-pool'), configured).map(({ caip2ChainId }) => caip2ChainId)).toEqual(['eip155:1030', 'conflux:cfx']);
});

it('uses configured EVM mainnets for all-network DApps, excluding Core, testnets and missing endpoints', () => {
  const configured = [
    network('Conflux Mainnet'),
    network('Conflux eSpace'),
    network('eSpace Testnet'),
    network('Ethereum Mainnet'),
    network('Ethereum Mainnet', { id: 'missing-rpc', caip2ChainId: 'eip155:56', name: 'BNB Chain', endpoint: '' }),
    network('Ethereum Mainnet', { id: 'custom', caip2ChainId: 'eip155:999', chainType: ChainType.Custom }),
  ];
  expect(getDappSupportedNetworks(requireDapp('meson'), configured).map(({ caip2ChainId }) => caip2ChainId)).toEqual(['eip155:1030', 'eip155:1']);
});
