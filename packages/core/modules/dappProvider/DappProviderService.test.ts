import { HttpJsonRpcClient } from '@core/rpc/HttpJsonRpcClient';
import type { INetwork } from '@core/services/network';
import { createSilentLogger } from '@core/testUtils/mocks';
import type { IChainRegistry } from '@core/types';
import { ChainType, NetworkType } from '@core/utils/consts';
import { type CoreEventMap, InMemoryEventBus } from '../eventBus';
import { ExternalRequestsService } from '../externalRequests';
import { ExternalRpcService } from '../externalRpc/ExternalRpcService';
import { type DappProvider, DappProviderService } from './DappProviderService';

function createNetwork(overrides: Partial<INetwork>): INetwork {
  return {
    id: 'network',
    name: 'Network',
    endpoint: 'https://rpc.example/',
    endpointsList: [],
    netId: 1,
    chainId: '0x1',
    caip2ChainId: 'eip155:1',
    gasBuffer: 1,
    networkType: NetworkType.Ethereum,
    chainType: ChainType.Mainnet,
    icon: null,
    scanUrl: null,
    selected: true,
    builtin: true,
    ...overrides,
  };
}

const ethereum = createNetwork({ id: 'eth-mainnet', chainId: '0x1', netId: 1, networkType: NetworkType.Ethereum });
const conflux = createNetwork({ id: 'core-mainnet', chainId: '0x405', caip2ChainId: 'conflux:cfx', netId: 1029, networkType: NetworkType.Conflux });
const sender = { url: new URL('https://dapp.example/page'), isMainFrame: true };
const origin = 'https://dapp.example';

function open(provider: DappProvider, documentId: string) {
  return provider.handleMessage({ type: 'bim-wallet:document-opened', documentId, origin }, sender);
}

function query(documentId: string, provider: 'ethereum' | 'conflux', method: string, params?: unknown) {
  return { type: 'bim-wallet:request', origin, documentId, provider, request: { jsonrpc: '2.0', id: 1, method, params } };
}

function setup(get: jest.Mock) {
  const getDefaultNetwork = jest.fn(async (networkType: NetworkType): Promise<INetwork | null> => (networkType === NetworkType.Ethereum ? ethereum : conflux));
  const externalRpc = new ExternalRpcService({ get: get as IChainRegistry['get'] });
  const eventBus = new InMemoryEventBus<CoreEventMap>();
  const externalRequests = new ExternalRequestsService({
    eventBus,
    scheduler: { setTimeout, clearTimeout, setInterval, clearInterval },
    now: Date.now,
    defaultTtlMs: 300000,
    sweepIntervalMs: 60000,
    maxActiveRequests: 1,
  });
  const connections = {
    getProviderNetwork: async (_origin: string, networkType: NetworkType) => getDefaultNetwork(networkType),
    getProviderConnection: async (_origin: string, networkType: NetworkType) => ({
      accountId: null,
      network: await getDefaultNetwork(networkType),
      address: null,
    }),
    approveConnection: jest.fn(),
    selectNetwork: jest.fn(),
    disconnect: jest.fn(),
  };
  const service = new DappProviderService({ getDefaultNetwork }, externalRpc, createSilentLogger(), connections, externalRequests, eventBus);
  return { service, getDefaultNetwork };
}

function defaultProviders(rpc: { request: (method: string, params?: unknown) => Promise<unknown> }) {
  return jest.fn((_chainId: string, networkType: NetworkType) => ({ networkId: networkType === NetworkType.Conflux ? conflux.id : ethereum.id, rpc }));
}

it('starts with each protocol default and reads its effective network after the origin handshake', async () => {
  const mainnetRpc = { request: jest.fn(async () => '0xa123') };
  const confluxRpc = { request: jest.fn(async () => '0xb456') };
  const get = jest.fn((_chainId: string, networkType: NetworkType) => {
    if (networkType === NetworkType.Conflux) return { networkId: conflux.id, rpc: confluxRpc };
    return { networkId: ethereum.id, rpc: mainnetRpc };
  });
  const { service, getDefaultNetwork } = setup(get);
  const provider = service.createProvider({ sendMessage: jest.fn(), canRequest: () => true });
  try {
    await expect(provider.getInitialState()).resolves.toEqual({
      ethereum: { connected: true, accounts: [], chainId: '0x1' },
      conflux: { connected: true, accounts: [], chainId: '0x405' },
    });
    await open(provider, 'original-document');

    const ethQuery = query('original-document', 'ethereum', 'eth_blockNumber');
    await expect(provider.handleMessage(ethQuery, { ...sender, isMainFrame: false })).resolves.toBeUndefined();
    await expect(provider.handleMessage(ethQuery, { url: sender.url })).resolves.toBeUndefined();
    await expect(provider.handleMessage(ethQuery, { ...sender, url: new URL('https://other.example/page') })).resolves.toBeUndefined();
    expect(get).not.toHaveBeenCalled();
    await expect(provider.handleMessage(ethQuery, sender)).resolves.toMatchObject({ provider: 'ethereum', response: { id: 1, result: '0xa123' } });
    await expect(provider.handleMessage(query('original-document', 'conflux', 'cfx_epochNumber'), sender)).resolves.toMatchObject({
      provider: 'conflux',
      response: { id: 1, result: '0xb456' },
    });

    getDefaultNetwork.mockImplementation(async (networkType) => (networkType === NetworkType.Ethereum ? null : conflux));
    await open(provider, 'next-document');
    await expect(provider.handleMessage(query('next-document', 'ethereum', 'eth_chainId'), sender)).resolves.toMatchObject({
      response: { error: { code: 4900 } },
    });

    const nextProvider = service.createProvider({ sendMessage: jest.fn(), canRequest: () => true });
    await expect(nextProvider.getInitialState()).resolves.toMatchObject({ ethereum: { connected: false, chainId: null } });
    await open(nextProvider, 'new-webview');
    await expect(nextProvider.handleMessage(query('new-webview', 'ethereum', 'eth_chainId'), sender)).resolves.toMatchObject({
      response: { error: { code: 4900 } },
    });
  } finally {
    service.stop();
  }
});

it('serves local chain state, forwards node results and errors, and blocks unlisted methods', async () => {
  const rpcError = { code: -32602, message: 'Invalid address', data: { parameter: 'address' } };
  const fetchFn = jest
    .fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result: '100' }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 2, error: rpcError }) })
    .mockResolvedValueOnce({ ok: false, status: 503 });
  const rpc = new HttpJsonRpcClient(ethereum.endpoint, { fetchFn });
  const { service } = setup(defaultProviders(rpc));
  try {
    const provider = service.createProvider({ sendMessage: jest.fn(), canRequest: () => true });
    await open(provider, 'document');

    await expect(provider.handleMessage(query('document', 'ethereum', 'eth_chainId'), sender)).resolves.toMatchObject({ response: { result: '0x1' } });
    await expect(provider.handleMessage(query('document', 'conflux', 'wallet_chainId'), sender)).resolves.toMatchObject({ response: { result: '0x405' } });
    await expect(provider.handleMessage(query('document', 'conflux', 'net_version'), sender)).resolves.toMatchObject({ response: { result: '1029' } });
    await expect(provider.handleMessage(query('document', 'ethereum', 'eth_getBalance', 'invalid'), sender)).resolves.toMatchObject({
      response: { id: 1, error: { code: -32602 } },
    });
    await expect(provider.handleMessage(query('document', 'ethereum', 'eth_sendRawTransaction', ['0xdeadbeef']), sender)).resolves.toMatchObject({
      response: { error: { code: -32601 } },
    });
    expect(fetchFn).not.toHaveBeenCalled();

    await expect(provider.handleMessage(query('document', 'ethereum', 'net_version', {}), sender)).resolves.toMatchObject({ response: { result: '100' } });
    expect(JSON.parse(fetchFn.mock.calls[0][1].body).params).toEqual({});
    const params = [12, 'latest'];
    await expect(provider.handleMessage(query('document', 'ethereum', 'eth_getBalance', params), sender)).resolves.toMatchObject({
      response: { error: rpcError },
    });
    expect(JSON.parse(fetchFn.mock.calls[1][1].body)).toMatchObject({ method: 'eth_getBalance', params });
    await expect(provider.handleMessage(query('document', 'ethereum', 'eth_blockNumber'), sender)).resolves.toMatchObject({
      response: { error: { code: -32603 } },
    });
  } finally {
    service.stop();
  }
});

it.each([origin, 'https://other.example'])('drops an obsolete reply when navigating to %s without affecting another WebView', async (nextOrigin) => {
  const completions: (() => void)[] = [];
  const request = jest.fn(() => new Promise((resolve) => completions.push(() => resolve('0x91'))));
  const { service } = setup(defaultProviders({ request }));
  try {
    const first = service.createProvider({ sendMessage: jest.fn(), canRequest: () => true });
    const second = service.createProvider({ sendMessage: jest.fn(), canRequest: () => true });
    await Promise.all([first.getInitialState(), second.getInitialState()]);
    await open(first, 'first-document');
    await open(second, 'second-document');
    const firstQuery = first.handleMessage(query('first-document', 'ethereum', 'eth_blockNumber'), sender);
    const secondQuery = second.handleMessage(query('second-document', 'ethereum', 'eth_blockNumber'), sender);

    await new Promise((resolve) => setTimeout(resolve, 0));
    first.handleNavigation(nextOrigin);
    if (nextOrigin === origin) await open(first, 'next-document');
    for (const complete of completions) complete();
    await expect(firstQuery).resolves.toBeUndefined();
    await expect(secondQuery).resolves.toMatchObject({ documentId: 'second-document', response: { result: '0x91' } });
  } finally {
    service.stop();
  }
});
