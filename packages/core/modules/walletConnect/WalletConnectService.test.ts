import 'reflect-metadata';

import { SignType } from '@core/database/models/Signature/type';
import { AUTH_PASSWORD_REQUEST_CANCELED, CoreError } from '@core/errors';
import { ApprovalService } from '@core/modules/approvals';
import { DappRpcService } from '@core/modules/dappRpc/DappRpcService';
import type { EthereumTransactionApproval } from '@core/modules/dappRpc/ethereum/approvals';
import { type CoreEventMap, type EventBus, InMemoryEventBus } from '@core/modules/eventBus';
import { NodeRpcError } from '@core/rpc/NodeRpcError';
import type { Logger } from '@core/runtime/types';
import type { IAccount, IAddress } from '@core/services';
import type { INetwork } from '@core/services/network';
import { createSilentLogger } from '@core/testUtils/mocks';
import type { IChainRegistry, ISigner } from '@core/types';
import { ChainType, NetworkType } from '@core/utils/consts';
import type { WalletKitTypes } from '@reown/walletkit';
import { getSdkError } from '@walletconnect/utils';
import { WalletConnectProposalAccounts } from './WalletConnectProposalAccounts';
import { WalletConnectService } from './WalletConnectService';

function createRpcConnections() {
  return {
    getProviderNetwork: jest.fn(),
    getProviderConnection: jest.fn(),
    hasChainPermission: jest.fn(),
    approveConnection: jest.fn(),
    selectNetwork: jest.fn(),
    approveNetworkSwitch: jest.fn(),
    disconnect: jest.fn(),
  };
}

type MockWalletKitClient = {
  on: (event: WalletKitTypes.Event, listener: (args: any) => void) => void;
  off: (event: WalletKitTypes.Event, listener: (args: any) => void) => void;
  getActiveSessions: () => Record<string, any>;
  getPendingSessionProposals?: () => Record<number, any>;
  getPendingSessionRequests?: () => any[];
  approveSession: (args: any) => Promise<any>;
  rejectSession: (args: any) => Promise<any>;
  respondSessionRequest: (args: any) => Promise<any>;
  pair: (args: any) => Promise<any>;
  disconnectSession: (args: any) => Promise<any>;
  core?: { relayer?: { transportClose?: () => Promise<void> } };
  __emit: (event: WalletKitTypes.Event, payload: any) => void;
};
const createMockClient = (options: {
  getActiveSessions: () => Record<string, any>;
  getPendingSessionProposals?: () => Record<number, any>;
  getPendingSessionRequests?: () => any[];
  transportClose?: jest.Mock<Promise<void>, []>;
}): {
  client: MockWalletKitClient;
  on: jest.Mock;
  off: jest.Mock;
  approveSession: jest.Mock;
  rejectSession: jest.Mock;
  respondSessionRequest: jest.Mock;
  pair: jest.Mock;
  disconnectSession: jest.Mock;
} => {
  const handlers = new Map<string, Set<(args: any) => void>>();
  const proposals = { ...options.getPendingSessionProposals?.() };

  const on = jest.fn((event: string, listener: (args: any) => void) => {
    const set = handlers.get(event) ?? new Set();
    set.add(listener);
    handlers.set(event, set);
  });

  const off = jest.fn((event: string, listener: (args: any) => void) => {
    const set = handlers.get(event);
    if (!set) return;
    set.delete(listener);
    if (set.size === 0) handlers.delete(event);
  });

  const __emit = (event: string, payload: any) => {
    if (event === 'session_proposal') proposals[payload.id] = payload.params;
    if (event === 'proposal_expire') delete proposals[payload.id];
    const set = handlers.get(event);
    if (!set) return;
    for (const fn of Array.from(set)) fn(payload);
  };
  const approveSession = jest.fn(async ({ id, namespaces }) => {
    delete proposals[id];
    return { ...session('approved-topic', 'https://dapp.example'), namespaces };
  });
  const rejectSession = jest.fn(async ({ id }) => {
    delete proposals[id];
  });
  const respondSessionRequest = jest.fn().mockResolvedValue(undefined);
  const pair = jest.fn().mockResolvedValue(undefined);
  const disconnectSession = jest.fn().mockResolvedValue(undefined);

  const client: MockWalletKitClient = {
    on: on as unknown as MockWalletKitClient['on'],
    off: off as unknown as MockWalletKitClient['off'],
    getActiveSessions: options.getActiveSessions,
    getPendingSessionProposals: () => proposals,
    getPendingSessionRequests: () => options.getPendingSessionRequests?.() ?? [],
    approveSession: approveSession as unknown as MockWalletKitClient['approveSession'],
    rejectSession: rejectSession as unknown as MockWalletKitClient['rejectSession'],
    respondSessionRequest: respondSessionRequest as unknown as MockWalletKitClient['respondSessionRequest'],
    pair: pair as unknown as MockWalletKitClient['pair'],
    disconnectSession: disconnectSession as unknown as MockWalletKitClient['disconnectSession'],
    core: {
      relayer: {
        transportClose: options.transportClose as unknown as (() => Promise<void>) | undefined,
      },
    },
    __emit: __emit as unknown as MockWalletKitClient['__emit'],
  };

  return { client, on, off, approveSession, rejectSession, respondSessionRequest, pair, disconnectSession };
};

const session = (topic: string, url: string) => {
  return {
    topic,
    peer: { metadata: { name: 'dapp', url, icons: ['https://example.com/icon.png'] } },
    namespaces: {
      eip155: {
        accounts: ['eip155:1:0x0000000000000000000000000000000000000001'],
        chains: ['eip155:1'],
        methods: ['personal_sign', 'eth_signTypedData_v4', 'eth_sendTransaction'],
        events: [],
      },
    },
  };
};

const flushPromises = async (): Promise<void> => {
  for (let i = 0; i < 30; i += 1) {
    await Promise.resolve();
  }
};

const makeProposal = (params: { id: number; chains: string[]; url?: string }) => {
  return {
    id: params.id,
    params: {
      id: params.id,
      proposer: { metadata: { name: 'dapp', url: params.url ?? 'https://dapp.example', icons: ['https://example.com/icon.png'] } },
      requiredNamespaces: {
        eip155: {
          chains: params.chains,
          methods: ['personal_sign'],
          events: [],
        },
      },
      optionalNamespaces: {},
    },
    verifyContext: { verified: { origin: params.url ?? 'https://dapp.example' } },
  } as any;
};

const createNetwork = (overrides: Partial<INetwork>): INetwork => ({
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
});

const ethereumNetwork = createNetwork({ id: 'ethereum', chainId: '0x1', netId: 1 });
const confluxNetwork = createNetwork({ id: 'conflux', chainId: '0x1', caip2ChainId: 'conflux:cfxtest', netId: 1, networkType: NetworkType.Conflux });

const from = '0x0000000000000000000000000000000000000001';
const account: IAccount = {
  id: 'account1',
  nickname: 'Test',
  balance: '0',
  formattedBalance: '0',
  isHardwareWallet: false,
  vaultType: 'HierarchicalDeterministic' as IAccount['vaultType'],
  accountGroupId: 'group1',
  index: 0,
  hidden: false,
  selected: true,
};
const address: IAddress = { accountId: account.id, addressId: 'addr1', caip2ChainId: 'eip155:1', address: from };
const selection = { accountId: account.id, addressId: address.addressId };
const approvalInput = { accounts: [selection], chains: ['eip155:1'] };

function signRequest(id: number, topic = 't1'): WalletKitTypes.SessionRequest {
  return { id, topic, params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: ['0xdeadbeef', from] } } } as WalletKitTypes.SessionRequest;
}

describe('WalletConnectService', () => {
  let eventBus: EventBus<CoreEventMap>;
  let logger: Logger;
  const fixtures: Array<{ service: WalletConnectService; approvals: ApprovalService }> = [];

  beforeEach(() => {
    jest.useFakeTimers();
    logger = createSilentLogger();
    eventBus = new InMemoryEventBus<CoreEventMap>({ logger });
  });
  afterEach(async () => {
    for (const fixture of fixtures.splice(0)) {
      await fixture.service.stop();
      fixture.approvals.stop();
    }
    await flushPromises();
    jest.useRealTimers();
  });

  function setup(
    options: { client?: MockWalletKitClient; chainRegistry?: Pick<IChainRegistry, 'get'>; networkService?: any; approvals?: ApprovalService } = {},
  ) {
    const sdk = createMockClient({ getActiveSessions: () => ({ t1: session('t1', 'https://a.example'), t2: session('t2', 'https://b.example') }) });
    const client = options.client ?? sdk.client;
    const permissionValues = new Map<string, IAddress[]>(
      ['t1', 't2'].map((topic) => [`wc:${topic}`, [address, { ...address, caip2ChainId: 'eip155:1030', addressId: 'addr1030' }]]),
    );
    const permissions = {
      getApprovedAddresses: jest.fn(async (key: string) => permissionValues.get(key) ?? []),
      getConnectionKeys: jest.fn(async (filter: { addressId?: string; accountIds?: string[] } = {}) =>
        [...permissionValues]
          .filter(([, accounts]) =>
            accounts.some(
              (account) =>
                (!filter.addressId || account.addressId === filter.addressId) && (!filter.accountIds || filter.accountIds.includes(account.accountId)),
            ),
          )
          .map(([key]) => key),
      ),
      grant: jest.fn(async (key: string, accounts: IAddress[]) => {
        permissionValues.set(key, accounts);
      }),
      revoke: jest.fn(async (key: string, accountIds?: string[]) => {
        if (!accountIds) permissionValues.delete(key);
        else
          permissionValues.set(
            key,
            (permissionValues.get(key) ?? []).filter((account) => !accountIds.includes(account.accountId)),
          );
      }),
    };
    const accountService = {
      getCurrentAccount: jest.fn(async () => account),
      getAccountById: jest.fn(async () => account),
      listAccounts: jest.fn(async () => [account]),
    };
    const addressService = {
      getAddressById: jest.fn(async () => address),
      getAddressesBySourceAddressAndChains: jest.fn(async ({ sourceAddress, caip2ChainIds }: { sourceAddress: IAddress; caip2ChainIds: string[] }) =>
        caip2ChainIds.map((caip2ChainId) => ({
          ...sourceAddress,
          addressId: caip2ChainId === sourceAddress.caip2ChainId ? sourceAddress.addressId : 'addr1030',
          caip2ChainId,
        })),
      ),
      getAddressesByAccountsAndChain: jest.fn(async () => [address]),
    };
    const networkService = options.networkService ?? {
      getAvailableNetworks: jest.fn(async () => [ethereumNetwork]),
      getAvailableNetworkByCaip2ChainId: jest.fn(async () => ethereumNetwork),
      getCurrentNetwork: jest.fn(async () => confluxNetwork),
    };
    const signer: ISigner = { type: 'software', getPrivateKey: () => 'test-key' };
    const signingService = {
      getSigner: jest.fn(async (): Promise<ISigner> => signer),
      signPersonalMessage: jest.fn(async () => '0xsignature'),
      signTypedDataV4: jest.fn(async () => '0xtyped'),
    };
    const transactionService = { sendDappTransaction: jest.fn(async () => '0xhash'), isPendingTxsFull: jest.fn(async () => false) };
    const signingHistory = { add: jest.fn(async () => 'signature-record') };
    const addressValidation = { isContractAddress: jest.fn(async () => false) };
    const approvals = options.approvals ?? new ApprovalService({ eventBus });
    const proposalAccounts = new WalletConnectProposalAccounts({
      accounts: accountService,
      addresses: addressService,
    });
    const dappRpc = new DappRpcService({
      chainRegistry: options.chainRegistry ?? { get: jest.fn() },
      connections: createRpcConnections(),
      networks: networkService,
      accounts: accountService,
      approvals,
      signing: signingService,
      transactions: transactionService,
      signingHistory,
      addressValidation,
      logger,
    });
    const service = new WalletConnectService({
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: true,
      approvals,
      accountService,
      networkService,
      proposalAccounts,
      permissions,
      dappRpc,
    });
    fixtures.push({ service, approvals });
    return {
      ...sdk,
      client,
      service,
      approvals,
      dappRpc,
      permissions,
      permissionValues,
      accountService,
      addressService,
      networkService,
      signingService,
      transactionService,
      signingHistory,
    };
  }

  it('refreshes sessions on deletion and removes all SDK listeners and transport on stop', async () => {
    let activeSessions = { t1: session('t1', 'https://a.example') };
    const transportClose = jest.fn(async () => undefined);
    const sdk = createMockClient({ getActiveSessions: () => activeSessions, transportClose });
    const { service, permissions } = setup({ client: sdk.client });
    const events: CoreEventMap['wallet-connect/sessions-changed'][] = [];
    eventBus.on('wallet-connect/sessions-changed', (event) => events.push(event));
    await service.start();
    expect((await service.getSessions()).map(({ topic }) => topic)).toEqual(['t1']);
    activeSessions = {} as typeof activeSessions;
    sdk.client.__emit('session_delete', { id: 1, topic: 't1' });
    await flushPromises();
    expect(await service.getSessions()).toEqual([]);
    expect(permissions.revoke).toHaveBeenCalledWith('wc:t1');
    expect(events).toEqual([{ reason: 'init' }, { reason: 'session_delete', topic: 't1' }]);
    await service.stop();
    expect(transportClose).toHaveBeenCalledTimes(1);
    expect(sdk.off).toHaveBeenCalledTimes(5);
    sdk.client.__emit('session_request', signRequest(2));
    expect(await service.getSessions()).toEqual([]);
  });

  it('rejects unsupported methods, invalid params and unavailable networks before approval', async () => {
    const f = setup();
    await f.service.start();
    f.client.__emit('session_request', { ...signRequest(1), params: { chainId: 'eip155:1', request: { method: 'eth_sign', params: [] } } });
    f.client.__emit('session_request', { ...signRequest(2), params: { chainId: 'eip155:1', request: { method: 'eth_sendTransaction', params: [] } } });
    f.networkService.getAvailableNetworkByCaip2ChainId.mockResolvedValueOnce(null);
    f.client.__emit('session_request', signRequest(3));
    await flushPromises();
    expect(f.approvals.activeApproval).toBeNull();
    expect(f.respondSessionRequest).toHaveBeenCalledWith({ topic: 't1', response: { id: 1, jsonrpc: '2.0', error: expect.objectContaining({ code: 4200 }) } });
    expect(f.respondSessionRequest).toHaveBeenCalledWith({
      topic: 't1',
      response: { id: 2, jsonrpc: '2.0', error: expect.objectContaining({ code: -32602 }) },
    });
    expect(f.respondSessionRequest).toHaveBeenCalledWith({
      topic: 't1',
      response: { id: 3, jsonrpc: '2.0', error: expect.objectContaining({ code: 4902 }) },
    });
    expect(f.transactionService.sendDappTransaction).not.toHaveBeenCalled();
    expect(f.signingService.signPersonalMessage).not.toHaveBeenCalled();
  });

  it.each([
    {
      requiredMethods: ['personal_sign', 'eth_chainId'],
      optionalMethods: ['eth_blockNumber'],
      approvedMethods: ['personal_sign', 'eth_chainId', 'eth_blockNumber'],
    },
    {
      requiredMethods: [],
      optionalMethods: ['personal_sign', 'eth_blockNumber', 'eth_subscribe', 'wallet_switchEthereumChain'],
      approvedMethods: ['personal_sign', 'eth_blockNumber'],
    },
  ])(
    'approves only supported proposal methods $approvedMethods and persists the exact selected addresses',
    async ({ requiredMethods, optionalMethods, approvedMethods }) => {
      const sdk = createMockClient({ getActiveSessions: () => ({}) });
      const g = setup({ client: sdk.client });
      g.networkService.getAvailableNetworks.mockResolvedValue([ethereumNetwork, { ...ethereumNetwork, caip2ChainId: 'eip155:1030', chainId: '0x406' }]);
      await g.service.start();
      const proposal = makeProposal({ id: 123, chains: ['eip155:1'] });
      proposal.params.requiredNamespaces = requiredMethods.length ? { eip155: { chains: ['eip155:1'], methods: requiredMethods, events: [] } } : {};
      proposal.params.optionalNamespaces = { eip155: { chains: ['eip155:1', 'eip155:1030'], methods: optionalMethods, events: [] } };
      sdk.client.__emit('session_proposal', proposal);
      await flushPromises();
      const current = g.approvals.activeApproval;
      expect(current?.request).toMatchObject({ type: 'proposal', chains: ['eip155:1', 'eip155:1030'] });
      await g.approvals.approve({ approvalId: current!.approvalId, data: approvalInput });
      expect(sdk.approveSession).toHaveBeenCalledWith({
        id: 123,
        namespaces: {
          eip155: expect.objectContaining({ chains: ['eip155:1'], methods: expect.arrayContaining(approvedMethods), accounts: [`eip155:1:${from}`] }),
        },
      });
      expect(sdk.approveSession.mock.calls[0][0].namespaces.eip155.methods).toHaveLength(approvedMethods.length);
      expect(g.permissions.grant).toHaveBeenCalledWith('wc:approved-topic', [address], NetworkType.Ethereum);
      expect(g.networkService.getCurrentNetwork).not.toHaveBeenCalled();
      expect(sdk.rejectSession).not.toHaveBeenCalled();
    },
  );

  it('replays pending proposals and requests once across repeated starts', async () => {
    const sdk = createMockClient({
      getActiveSessions: () => ({ t1: session('t1', 'https://a.example') }),
      getPendingSessionProposals: () => ({ 123: makeProposal({ id: 123, chains: ['eip155:1'] }).params }),
      getPendingSessionRequests: () => [signRequest(1)],
    });
    const f = setup({ client: sdk.client });
    await f.service.start();
    await f.service.start();
    await flushPromises();
    expect(f.approvals.activeApproval?.request).toMatchObject({ type: 'proposal' });
    await f.approvals.approve({ approvalId: f.approvals.activeApproval!.approvalId, data: approvalInput });
    expect(f.approvals.activeApproval?.request).toMatchObject({ type: 'signature' });
    await f.dappRpc.approveRequest({ networkType: NetworkType.Ethereum, approvalId: f.approvals.activeApproval!.approvalId });
    expect(f.approvals.activeApproval).toBeNull();
    expect(f.signingService.signPersonalMessage).toHaveBeenCalledTimes(1);
  });

  it('rejects proposals outside the available wallet networks without presenting them', async () => {
    const f = setup();
    await f.service.start();
    f.client.__emit('session_proposal', makeProposal({ id: 123, chains: ['eip155:999'] }));
    await flushPromises();
    expect(f.approvals.activeApproval).toBeNull();
    expect(f.rejectSession).toHaveBeenCalledWith({ id: 123, reason: getSdkError('UNSUPPORTED_CHAINS') });
    expect(f.approveSession).not.toHaveBeenCalled();
  });

  it('executes signing and edited transactions with the requested second authorized account independently of home selection', async () => {
    const secondAccount = { ...account, id: 'account2', selected: false };
    const secondAddress = { ...address, accountId: secondAccount.id, addressId: 'addr2', address: '0x0000000000000000000000000000000000000002' };
    const approved = session('t1', 'https://a.example');
    approved.namespaces.eip155.accounts.push(`eip155:1:${secondAddress.address}`);
    const sdk = createMockClient({ getActiveSessions: () => ({ t1: approved }) });
    const f = setup({ client: sdk.client });
    f.permissionValues.set('wc:t1', [address, secondAddress]);
    f.accountService.getAccountById.mockImplementation(async (id?: string) => (id === secondAccount.id ? secondAccount : account));
    f.addressService.getAddressById.mockImplementation(async (id?: string) => (id === secondAddress.addressId ? secondAddress : address));
    await f.service.start();
    // A 20-byte message also looks like an address. The second parameter is the signer.
    const message = '0x000102030405060708090a0b0c0d0e0f10111213';
    f.client.__emit('session_request', {
      ...signRequest(1),
      params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: [message, secondAddress.address] } },
    });
    await flushPromises();
    const signature = f.approvals.activeApproval!;
    expect(signature.request).toMatchObject({
      type: 'signature',
      origin: 'https://a.example',
      account: secondAccount,
      address: secondAddress,
      network: ethereumNetwork,
    });
    await f.dappRpc.approveRequest({ networkType: NetworkType.Ethereum, approvalId: signature.approvalId });
    expect(f.signingService.signPersonalMessage).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: secondAccount.id, addressId: secondAddress.addressId }),
    );
    expect(f.signingHistory.add).toHaveBeenCalledWith(expect.objectContaining({ addressId: secondAddress.addressId, signType: SignType.STR, message }));

    const transfer = { from: secondAddress.address, to: from, value: '0x2', gas: '0x5208' };
    f.client.__emit('session_request', {
      ...signRequest(2),
      params: { chainId: 'eip155:1', request: { method: 'eth_sendTransaction', params: [{ ...transfer, gasPrice: '0x1' }] } },
    });
    await flushPromises();
    const pending = f.approvals.activeApproval!;
    const { gasPrice: _legacyPrice, ...transaction } = (pending.request as EthereumTransactionApproval).transaction;
    const edits = { maxFeePerGas: '0x2', maxPriorityFeePerGas: '0x1', type: '0x2', nonce: '0x0' } as const;
    await f.dappRpc.approveRequest({
      networkType: NetworkType.Ethereum,
      approvalId: pending.approvalId,
      data: { transaction: { ...transaction, ...edits } },
    });
    expect(f.transactionService.sendDappTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        addressId: secondAddress.addressId,
        request: { ...transfer, ...edits },
      }),
    );
    await flushPromises();
    expect(sdk.respondSessionRequest).toHaveBeenCalledWith({ topic: 't1', response: { id: 2, jsonrpc: '2.0', result: '0xhash' } });
    expect(f.accountService.getCurrentAccount).not.toHaveBeenCalled();
    expect(f.networkService.getCurrentNetwork).not.toHaveBeenCalled();
  });

  it('requires an actual account reference and the requested authorized address before presenting', async () => {
    const f = setup();
    await f.service.start();
    f.permissionValues.clear();
    f.client.__emit('session_request', signRequest(1));
    await flushPromises();
    f.permissionValues.set('wc:t1', [address]);
    f.client.__emit('session_request', {
      ...signRequest(2),
      params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: ['0xdeadbeef', '0x0000000000000000000000000000000000000099'] } },
    });
    await flushPromises();
    expect(f.approvals.activeApproval).toBeNull();
    expect(f.respondSessionRequest).toHaveBeenCalledWith({ topic: 't1', response: { id: 1, jsonrpc: '2.0', error: expect.objectContaining({ code: 4100 }) } });
    expect(f.respondSessionRequest).toHaveBeenCalledWith({ topic: 't1', response: { id: 2, jsonrpc: '2.0', error: expect.objectContaining({ code: 4100 }) } });
    expect(f.signingService.signPersonalMessage).not.toHaveBeenCalled();
  });

  it('keeps same-session FIFO and presents only one interactive request across sessions', async () => {
    const f = setup();
    await f.service.start();
    for (const request of [signRequest(1), signRequest(2), signRequest(3, 't2')]) f.client.__emit('session_request', request);
    await flushPromises();
    for (const id of [1, 2, 3]) {
      await f.dappRpc.approveRequest({ networkType: NetworkType.Ethereum, approvalId: f.approvals.activeApproval!.approvalId });
      await flushPromises();
      expect(f.respondSessionRequest).toHaveBeenLastCalledWith(expect.objectContaining({ response: { id, jsonrpc: '2.0', result: '0xsignature' } }));
    }
    expect(f.approvals.activeApproval).toBeNull();
  });

  it('keeps authentication cancellation pending, permits an explicit retry and never reexecutes on a duplicate SDK event or failed reply', async () => {
    const f = setup();
    await f.service.start();
    f.signingService.getSigner.mockRejectedValueOnce(new CoreError({ code: AUTH_PASSWORD_REQUEST_CANCELED, message: 'Canceled' }));
    const approve = jest.spyOn(f.approvals, 'approve');
    const request = signRequest(1);
    f.client.__emit('session_request', request);
    await flushPromises();
    const id = f.approvals.activeApproval!.approvalId;
    await expect(f.dappRpc.approveRequest({ networkType: NetworkType.Ethereum, approvalId: id })).rejects.toMatchObject({
      code: AUTH_PASSWORD_REQUEST_CANCELED,
    });
    expect(f.respondSessionRequest).not.toHaveBeenCalled();
    expect(f.approvals.activeApproval?.approvalId).toBe(id);
    expect(approve).not.toHaveBeenCalled();
    expect(f.signingService.signPersonalMessage).not.toHaveBeenCalled();
    f.client.__emit('session_request', request);
    f.respondSessionRequest.mockRejectedValueOnce(new Error('Relay unavailable'));
    await f.dappRpc.approveRequest({ networkType: NetworkType.Ethereum, approvalId: id });
    await flushPromises();
    f.client.__emit('session_request', request);
    await flushPromises();
    expect(f.signingService.signPersonalMessage).toHaveBeenCalledTimes(1);
    expect(f.signingService.getSigner).toHaveBeenCalledTimes(2);
    expect(f.respondSessionRequest).toHaveBeenCalledTimes(2);
    expect(f.approvals.activeApproval).toBeNull();

    f.client.__emit('session_request', signRequest(2));
    await flushPromises();
    let finishAuthentication!: (signer: ISigner) => void;
    f.signingService.getSigner.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishAuthentication = resolve;
        }),
    );
    const approvalAttempt = f.dappRpc.approveRequest({ networkType: NetworkType.Ethereum, approvalId: f.approvals.activeApproval!.approvalId });
    f.client.__emit('session_request_expire', { id: 2 });
    finishAuthentication({ type: 'software', getPrivateKey: () => 'test-key' });
    await expect(approvalAttempt).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' });
    await flushPromises();
    expect(f.signingService.signPersonalMessage).toHaveBeenCalledTimes(1);
    expect(f.approvals.activeApproval).toBeNull();
  });

  it('returns a terminal business error as an error rather than user rejection', async () => {
    const f = setup();
    await f.service.start();
    const rpcError = { code: -32000, message: 'Signing failed', data: { chainId: '0x1' } };
    f.signingService.signPersonalMessage.mockRejectedValueOnce(
      new CoreError({ code: 'SIGN_PERSONAL_MESSAGE_FAILED', message: 'Signing failed', cause: new NodeRpcError(rpcError) }),
    );
    f.client.__emit('session_request', signRequest(1));
    await flushPromises();
    await expect(f.dappRpc.approveRequest({ networkType: NetworkType.Ethereum, approvalId: f.approvals.activeApproval!.approvalId })).rejects.toThrow();
    await flushPromises();
    expect(f.respondSessionRequest).toHaveBeenCalledWith({
      topic: 't1',
      response: { id: 1, jsonrpc: '2.0', error: rpcError },
    });
    expect(f.approvals.activeApproval).toBeNull();
  });

  it('expires from SDK request/proposal events and cancels pending requests on session deletion', async () => {
    const f = setup();
    await f.service.start();
    f.client.__emit('session_request', signRequest(1));
    await flushPromises();
    f.client.__emit('session_request_expire', { id: 1 });
    await flushPromises();
    expect(f.respondSessionRequest).not.toHaveBeenCalled();
    f.client.__emit('session_request', signRequest(2));
    await flushPromises();
    f.client.__emit('session_request_expire', { id: 2 });
    expect(f.approvals.activeApproval).toBeNull();
    f.client.__emit('session_proposal', makeProposal({ id: 123, chains: ['eip155:1'] }));
    await flushPromises();
    f.client.__emit('proposal_expire', { id: 123 });
    expect(f.approvals.activeApproval).toBeNull();
    f.client.__emit('session_request', signRequest(3));
    await flushPromises();
    f.client.__emit('session_delete', { id: 4, topic: 't1' });
    await flushPromises();
    expect(f.approvals.activeApproval).toBeNull();
    expect(f.signingService.signPersonalMessage).not.toHaveBeenCalled();

    f.client.__emit('session_request', signRequest(5, 't2'));
    await flushPromises();
    const requestApprovalId = f.approvals.activeApproval!.approvalId;
    f.client.__emit('session_request_expire', { id: 5 });
    await expect(f.dappRpc.approveRequest({ networkType: NetworkType.Ethereum, approvalId: requestApprovalId })).rejects.toMatchObject({
      code: 'APPROVAL_NOT_FOUND',
    });
    await flushPromises();
    expect(f.respondSessionRequest).not.toHaveBeenCalled();
    expect(f.signingService.signPersonalMessage).not.toHaveBeenCalled();

    const timedProposal = makeProposal({ id: 124, chains: ['eip155:1'] });
    f.client.__emit('session_proposal', timedProposal);
    await flushPromises();
    const proposalApprovalId = f.approvals.activeApproval!.approvalId;
    f.client.__emit('proposal_expire', { id: 124 });
    await expect(f.approvals.approve({ approvalId: proposalApprovalId, data: approvalInput })).rejects.toMatchObject({ code: 'APPROVAL_NOT_FOUND' });
    expect(f.approveSession).not.toHaveBeenCalled();
  });

  it('cancels pending approvals on module stop and does not execute or reply for a stopped source', async () => {
    const f = setup();
    await f.service.start();
    f.client.__emit('session_request', signRequest(1));
    await flushPromises();
    const id = f.approvals.activeApproval!.approvalId;
    await f.service.stop();
    await expect(f.dappRpc.approveRequest({ networkType: NetworkType.Ethereum, approvalId: id })).rejects.toThrow();
    expect(f.approvals.activeApproval).toBeNull();
    expect(f.signingService.signPersonalMessage).not.toHaveBeenCalled();
    expect(f.respondSessionRequest).not.toHaveBeenCalled();
  });

  it('maps invalid pairing URIs, unsupported v1 and an existing pairing, and cancels requests on disconnect', async () => {
    const f = setup();
    await expect(f.service.pair('invalid')).rejects.toMatchObject({ code: 'WC_PAIR_FAILED' });
    await expect(f.service.pair('wc:topic@1?bridge=https%3A%2F%2Fexample.com&key=abc')).rejects.toMatchObject({ code: 'WC_PAIR_URI_VERSION_NOT_SUPPORTED' });
    f.pair.mockRejectedValueOnce(new Error('Pairing already exists'));
    await expect(f.service.pair('wc:topic@2?relay-protocol=irn&symKey=abc')).rejects.toMatchObject({ code: 'WC_PAIRING_ALREADY_EXISTS' });
    f.client.__emit('session_request', signRequest(1));
    await flushPromises();
    const events: CoreEventMap['wallet-connect/sessions-changed'][] = [];
    eventBus.on('wallet-connect/sessions-changed', (event) => events.push(event));
    await f.service.disconnect('t1');
    expect(f.approvals.activeApproval).toBeNull();
    expect(events).toContainEqual({ reason: 'disconnect', topic: 't1' });
  });
  it('answers queries on their approved session chain and drops replies after session deletion', async () => {
    const approved = session('t1', 'https://dapp.example');
    approved.namespaces.eip155.chains.push('eip155:1030');
    approved.namespaces.eip155.accounts.push('eip155:1030:0x0000000000000000000000000000000000000001');
    approved.namespaces.eip155.methods.push('eth_blockNumber');
    let activeSessions: Record<string, ReturnType<typeof session>> = { t1: approved };
    const { client, respondSessionRequest } = createMockClient({ getActiveSessions: () => activeSessions });
    const getAvailableNetworkByCaip2ChainId = jest.fn(async (caip2ChainId: string): Promise<INetwork | null> => {
      if (caip2ChainId !== 'eip155:1' && caip2ChainId !== 'eip155:1030') return null;
      const chainId = BigInt(caip2ChainId.slice('eip155:'.length));
      return createNetwork({
        id: `network-${chainId}`,
        chainId: `0x${chainId.toString(16)}`,
        caip2ChainId,
        netId: Number(chainId),
        networkType: NetworkType.Ethereum,
      });
    });
    const mainnetRequest = jest.fn(async (): Promise<unknown> => '0xa123');
    const espaceRequest = jest.fn(async () => '0xc789');
    const get = jest.fn((chainId: string) => ({
      networkId: `network-${BigInt(chainId).toString(10)}`,
      rpc: { request: chainId === ethereumNetwork.chainId ? mainnetRequest : espaceRequest },
    }));
    const getCurrentNetwork = jest.fn();
    const externalRequest = jest.fn();
    const { service } = setup({
      client,
      networkService: {
        getAvailableNetworks: jest.fn(async () => [ethereumNetwork, createNetwork({ caip2ChainId: 'eip155:1030', chainId: '0x406', netId: 1030 })]),
        getCurrentNetwork,
        getAvailableNetworkByCaip2ChainId,
      },
      approvals: { request: externalRequest, cancel: jest.fn(), stop: jest.fn() } as any,
      chainRegistry: { get: get as unknown as IChainRegistry['get'] },
    });
    const send = (id: number, chainId: string, method = 'eth_blockNumber', params: unknown = []) =>
      client.__emit('session_request', { topic: 't1', id, params: { chainId, request: { method, params } } });

    await service.start();
    try {
      send(1, 'eip155:1');
      send(1, 'eip155:1');
      send(2, 'eip155:1030');
      send(3, 'eip155:71');
      send(4, 'eip155:1', 'eth_subscribe');
      send(5, 'eip155:1', 'eth_blockNumber', 12);
      await flushPromises();
      expect(respondSessionRequest).toHaveBeenCalledTimes(5);
      for (const response of [
        { id: 1, result: '0xa123' },
        { id: 2, result: '0xc789' },
        { id: 3, error: expect.objectContaining({ code: 4902 }) },
        { id: 4, error: expect.objectContaining({ code: 4200 }) },
        { id: 5, error: expect.objectContaining({ code: -32602 }) },
      ]) {
        expect(respondSessionRequest).toHaveBeenCalledWith({ topic: 't1', response: { jsonrpc: '2.0', ...response } });
      }
      expect(mainnetRequest).toHaveBeenCalledTimes(1);
      expect(espaceRequest).toHaveBeenCalledTimes(1);
      expect(getCurrentNetwork).not.toHaveBeenCalled();
      expect(externalRequest).not.toHaveBeenCalled();

      const rpcError = { code: -32602, message: 'Unexpected parameter', data: { index: 0 } };
      mainnetRequest.mockRejectedValueOnce(new NodeRpcError(rpcError));
      send(6, 'eip155:1', 'eth_blockNumber', [12]);
      await flushPromises();
      expect(respondSessionRequest).toHaveBeenLastCalledWith({ topic: 't1', response: { id: 6, jsonrpc: '2.0', error: rpcError } });

      const deferMainnetRequest = () => {
        let complete!: (result: string) => void;
        mainnetRequest.mockReturnValueOnce(
          new Promise((resolve) => {
            complete = resolve;
          }),
        );
        return complete;
      };
      const completeRevoked = deferMainnetRequest();
      send(7, 'eip155:1');
      await flushPromises();
      approved.namespaces.eip155.methods.pop();
      completeRevoked('0xdead');
      await flushPromises();
      expect(respondSessionRequest).toHaveBeenLastCalledWith({
        topic: 't1',
        response: { id: 7, jsonrpc: '2.0', result: '0xdead' },
      });

      approved.namespaces.eip155.methods.push('eth_blockNumber');
      const complete = deferMainnetRequest();
      send(8, 'eip155:1');
      await flushPromises();
      activeSessions = {};
      client.__emit('session_delete', { id: 9, topic: 't1' });
      activeSessions = { t1: approved };
      complete('0xbeef');
      await flushPromises();
      expect(respondSessionRequest).toHaveBeenCalledTimes(7);
    } finally {
      await service.stop();
    }
  });
});
