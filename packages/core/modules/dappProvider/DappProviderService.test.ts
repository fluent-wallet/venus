import { HttpJsonRpcClient } from '@core/rpc/HttpJsonRpcClient';
import type { SiteProviderConnection } from '@core/services/connection/SiteConnectionService';
import type { INetwork } from '@core/services/network';
import { createSilentLogger } from '@core/testUtils/mocks';
import type { IChainRegistry } from '@core/types';
import { ChainType, NetworkType } from '@core/utils/consts';
import { ApprovalService } from '../approvals';
import { DappRpcService } from '../dappRpc/DappRpcService';
import { type CoreEventMap, InMemoryEventBus } from '../eventBus';
import type { BrowserProvider } from './BrowserProvider';
import { DappProviderService } from './DappProviderService';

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

function open(provider: BrowserProvider, documentId: string) {
  return provider.handleMessage({ type: 'bim-wallet:document-opened', documentId, origin }, sender);
}

function query(documentId: string, provider: 'ethereum' | 'conflux', method: string, params?: unknown) {
  return { type: 'bim-wallet:request', origin, documentId, provider, request: { jsonrpc: '2.0', id: 1, method, params } };
}

function setup(get: jest.Mock) {
  const getDefaultNetwork = jest.fn(async (networkType: NetworkType): Promise<INetwork | null> => (networkType === NetworkType.Ethereum ? ethereum : conflux));
  const eventBus = new InMemoryEventBus<CoreEventMap>();
  const approvals = new ApprovalService({
    eventBus,
  });
  const connections = {
    getProviderNetwork: jest.fn(async (_origin: string, networkType: NetworkType) => getDefaultNetwork(networkType)),
    getProviderConnection: jest.fn(
      async (_origin: string, networkType: NetworkType): Promise<SiteProviderConnection> => ({
        accountId: null,
        network: await getDefaultNetwork(networkType),
        address: null,
      }),
    ),
    approveConnection: jest.fn(),
    hasChainPermission: jest.fn(async () => false),
    selectNetwork: jest.fn(),
    approveNetworkSwitch: jest.fn(),
    disconnect: jest.fn(),
  };
  const networks = {
    getDefaultNetwork,
    getAvailableNetworkByChain: async (networkType: NetworkType, chainId: string) =>
      [ethereum, conflux].find((network) => network.networkType === networkType && network.chainId === chainId) ?? null,
  };
  const logger = createSilentLogger();
  const accounts = { getAccountById: jest.fn() };
  const transactions = { sendDappTransaction: jest.fn(), isPendingTxsFull: jest.fn() };
  const dappRpc = new DappRpcService({
    chainRegistry: { get: get as IChainRegistry['get'] },
    connections,
    networks,
    accounts,
    approvals,
    logger,
    signing: { getSigner: jest.fn(), signPersonalMessage: jest.fn(), signTypedDataV4: jest.fn() },
    transactions,
    signingHistory: { add: jest.fn() },
    addressValidation: { isContractAddress: jest.fn() },
  });
  const service = new DappProviderService(networks, dappRpc, logger, connections, approvals, eventBus);
  return { service, getDefaultNetwork, connections, approvals, eventBus, accounts, transactions };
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
  const provider = service.createProvider({ sendMessage: jest.fn(), canRequestApproval: () => true });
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
      response: { error: { code: 4900, message: 'The provider is disconnected from all chains.' } },
    });

    const nextProvider = service.createProvider({ sendMessage: jest.fn(), canRequestApproval: () => true });
    await expect(nextProvider.getInitialState()).resolves.toMatchObject({ ethereum: { connected: false, chainId: null } });
    await open(nextProvider, 'new-webview');
    await expect(nextProvider.handleMessage(query('new-webview', 'ethereum', 'eth_chainId'), sender)).resolves.toMatchObject({
      response: { error: { code: 4900 } },
    });
  } finally {
    service.stop();
  }
});

it('serves local chain state, forwards node results and errors, and rejects unsupported requests', async () => {
  const rpcError = { code: -32602, message: 'Invalid address', data: { parameter: 'address' } };
  const fetchFn = jest
    .fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 1, result: '100' }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 2, error: rpcError }) })
    .mockResolvedValueOnce({ ok: false, status: 503 });
  const rpc = new HttpJsonRpcClient(ethereum.endpoint, { fetchFn });
  const get = defaultProviders(rpc);
  const { service, connections } = setup(get);
  try {
    const provider = service.createProvider({ sendMessage: jest.fn(), canRequestApproval: () => false });
    await open(provider, 'document');

    await expect(provider.handleMessage(query('document', 'ethereum', 'eth_chainId'), sender)).resolves.toMatchObject({ response: { result: '0x1' } });
    await expect(provider.handleMessage(query('document', 'ethereum', 'eth_chainId', {}), sender)).resolves.toMatchObject({ response: { result: '0x1' } });
    await expect(provider.handleMessage(query('document', 'conflux', 'wallet_chainId'), sender)).resolves.toMatchObject({ response: { result: '0x405' } });
    await expect(provider.handleMessage(query('document', 'conflux', 'net_version'), sender)).resolves.toMatchObject({ response: { result: '1029' } });
    connections.getProviderNetwork.mockClear();
    const invalidRequest = query('document', 'ethereum', 'eth_chainId');
    await expect(provider.handleMessage({ ...invalidRequest, request: { ...invalidRequest.request, jsonrpc: '1.0' } }, sender)).resolves.toMatchObject({
      response: { id: 1, error: { code: -32600, message: 'The JSON sent is not a valid Request object.' } },
    });
    await expect(provider.handleMessage(query('document', 'ethereum', 'eth_getBalance', 'invalid'), sender)).resolves.toMatchObject({
      response: { id: 1, error: { code: -32602, message: 'Invalid method parameter(s).' } },
    });
    await expect(provider.handleMessage(query('document', 'ethereum', 'eth_sendRawTransaction', ['0xdeadbeef']), sender)).resolves.toMatchObject({
      response: { error: { code: -32601, message: 'The method does not exist / is not available.' } },
    });
    expect(connections.getProviderNetwork).not.toHaveBeenCalled();
    expect(fetchFn).not.toHaveBeenCalled();

    await expect(provider.handleMessage(query('document', 'ethereum', 'wallet_switchEthereumChain', [{ chainId: '0x406' }]), sender)).resolves.toMatchObject({
      response: { error: { code: 4902 } },
    });
    expect(connections.selectNetwork).not.toHaveBeenCalled();

    await expect(provider.handleMessage(query('document', 'ethereum', 'eth_requestAccounts'), sender)).resolves.toMatchObject({
      response: { error: { code: -32002, message: 'The tab is not active' } },
    });

    await expect(provider.handleMessage(query('document', 'ethereum', 'net_version', {}), sender)).resolves.toMatchObject({ response: { result: '100' } });
    expect(JSON.parse(fetchFn.mock.calls[0][1].body).params).toEqual({});
    const params = [12, 'latest'];
    await expect(provider.handleMessage(query('document', 'ethereum', 'eth_getBalance', params), sender)).resolves.toMatchObject({
      response: { error: rpcError },
    });
    expect(JSON.parse(fetchFn.mock.calls[1][1].body)).toMatchObject({ method: 'eth_getBalance', params });
    await expect(provider.handleMessage(query('document', 'ethereum', 'eth_blockNumber'), sender)).resolves.toMatchObject({
      response: { error: { code: -32603, message: 'Internal JSON-RPC error.' } },
    });
    get.mockReturnValue({ networkId: 'different-network', rpc });
    await expect(provider.handleMessage(query('document', 'ethereum', 'eth_chainId'), sender)).resolves.toMatchObject({
      response: { result: ethereum.chainId },
    });
    await expect(provider.handleMessage(query('document', 'ethereum', 'eth_blockNumber'), sender)).resolves.toMatchObject({
      response: { error: { code: -32603, message: 'Internal JSON-RPC error.' } },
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
    const first = service.createProvider({ sendMessage: jest.fn(), canRequestApproval: () => true });
    const second = service.createProvider({ sendMessage: jest.fn(), canRequestApproval: () => true });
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

it('cancels pending and preparing requests across A to B to A', async () => {
  const f = setup(jest.fn());
  const address = { accountId: 'account', addressId: 'address', address: '0x1111111111111111111111111111111111111111', caip2ChainId: ethereum.caip2ChainId };
  f.connections.getProviderConnection.mockResolvedValue({ accountId: address.accountId, address, network: ethereum });
  f.accounts.getAccountById.mockResolvedValue({ id: address.accountId });

  const preparing = Promise.withResolvers<void>();
  const pendingLimit = Promise.withResolvers<boolean>();
  f.transactions.isPendingTxsFull.mockImplementation(() => {
    preparing.resolve();
    return pendingLimit.promise;
  });

  const selectionChanged = {
    origin,
    disconnected: false,
    accountChanged: true,
    networkChanged: false,
    addressChanged: false,
    network: ethereum,
  } satisfies CoreEventMap['site-connection/changed'];
  const provider = f.service.createProvider({ sendMessage: jest.fn(), canRequestApproval: () => true });

  try {
    await open(provider, 'document');

    const signature = provider.handleMessage(query('document', 'ethereum', 'personal_sign', ['0x12', address.address]), sender);
    const transaction = provider.handleMessage(query('document', 'ethereum', 'eth_sendTransaction', [{ from: address.address, to: address.address }]), sender);
    await preparing.promise;
    expect(f.approvals.activeApproval?.request).toMatchObject({ type: 'signature' });

    f.connections.getProviderConnection.mockResolvedValue({ accountId: 'other-account', address: null, network: ethereum });
    f.eventBus.emit('site-connection/changed', selectionChanged);

    f.connections.getProviderConnection.mockResolvedValue({ accountId: address.accountId, address, network: ethereum });
    f.eventBus.emit('site-connection/changed', selectionChanged);

    pendingLimit.resolve(false);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(f.approvals.activeApproval).toBeNull();
    for (const result of await Promise.all([signature, transaction])) {
      expect(result).toMatchObject({ response: { error: { code: -32002 } } });
    }
  } finally {
    f.service.stop();
  }
});
