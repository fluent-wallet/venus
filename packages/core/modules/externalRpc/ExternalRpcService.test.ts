import 'reflect-metadata';

import { ChainRegistry } from '@core/chains/ChainRegistry';
import { CHAIN_PROVIDER_NOT_FOUND } from '@core/errors';
import type { INetwork } from '@core/services/network';
import { StubChainProvider } from '@core/testUtils/mocks/chainProviders';
import { ChainType, NetworkType } from '@core/utils/consts';
import { ExternalRpcService } from './ExternalRpcService';
import { createMethodMap } from './methods';

it('rejects queries when the registered provider belongs to another network record', async () => {
  const network: INetwork = {
    id: 'network-selected-for-query',
    networkType: NetworkType.Ethereum,
    chainType: ChainType.Mainnet,
    chainId: '0x1',
    caip2ChainId: 'eip155:1',
    netId: 1,
    name: 'Ethereum',
    endpoint: 'https://rpc.example/',
    endpointsList: [],
    gasBuffer: 1,
    icon: null,
    scanUrl: null,
    selected: true,
    builtin: true,
  };
  const provider = new StubChainProvider({ networkId: 'other-network', chainId: network.chainId, networkType: network.networkType });
  const request = jest.spyOn(provider.rpc, 'request');
  const service = new ExternalRpcService(new ChainRegistry().register(provider));

  await expect(service.request(network.networkType, network, 'eth_blockNumber')).rejects.toMatchObject({ code: CHAIN_PROVIDER_NOT_FOUND });
  expect(request).not.toHaveBeenCalled();
});

it('rejects duplicate methods when composing a protocol', () => {
  expect(() => createMethodMap([['eth_chainId', () => '0x1']], [['eth_chainId', () => '0x2']])).toThrow('Duplicate external RPC method: eth_chainId');
});
