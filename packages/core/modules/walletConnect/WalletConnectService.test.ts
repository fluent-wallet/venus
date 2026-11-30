import 'reflect-metadata';

import { SignType } from '@core/database/models/Signature/type';
import { type CoreEventMap, type EventBus, InMemoryEventBus } from '@core/modules/eventBus';
import { ExternalRequestsService } from '@core/modules/externalRequests';
import { ExternalRpcService } from '@core/modules/externalRpc/ExternalRpcService';
import { NodeRpcError } from '@core/rpc/NodeRpcError';
import type { Logger, RuntimeScheduler } from '@core/runtime/types';
import type { AddressService } from '@core/services/address';
import type { INetwork } from '@core/services/network';
import { createSilentLogger } from '@core/testUtils/mocks';
import type { IChainRegistry } from '@core/types';
import { ChainType, NetworkType } from '@core/utils/consts';
import type { WalletKitTypes } from '@reown/walletkit';
import { WalletConnectQueries } from './WalletConnectQueries';
import { WalletConnectService } from './WalletConnectService';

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
    const set = handlers.get(event);
    if (!set) return;
    for (const fn of Array.from(set)) fn(payload);
  };
  const approveSession = jest.fn().mockResolvedValue(undefined);
  const rejectSession = jest.fn().mockResolvedValue(undefined);
  const respondSessionRequest = jest.fn().mockResolvedValue(undefined);
  const pair = jest.fn().mockResolvedValue(undefined);
  const disconnectSession = jest.fn().mockResolvedValue(undefined);

  const client: MockWalletKitClient = {
    on: on as unknown as MockWalletKitClient['on'],
    off: off as unknown as MockWalletKitClient['off'],
    getActiveSessions: options.getActiveSessions,
    getPendingSessionProposals: options.getPendingSessionProposals,
    getPendingSessionRequests: options.getPendingSessionRequests,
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
        accounts: [`eip155:1:0x${topic.padEnd(40, '0')}`],
        chains: ['eip155:1'],
        methods: ['personal_sign'],
        events: [],
      },
    },
  };
};

const createScheduler = (): RuntimeScheduler => {
  return {
    setTimeout: (handler, timeoutMs) => setTimeout(handler, timeoutMs),
    clearTimeout: (id) => clearTimeout(id),
    setInterval: (handler, intervalMs) => setInterval(handler, intervalMs),
    clearInterval: (id) => clearInterval(id),
  };
};

const flushPromises = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) {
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

describe('WalletConnectService', () => {
  let eventBus: EventBus<CoreEventMap>;
  let logger: Logger;
  let signingService: any;
  let addressService: AddressService;

  beforeEach(() => {
    addressService = {
      getAddressByAccountAndChain: jest.fn(async ({ accountId, caip2ChainId }: { accountId: string; caip2ChainId: string }) => ({
        accountId,
        caip2ChainId,
        addressId: 'addr1',
        address: accountId === 'a1' ? '0x00' : '0x0000000000000000000000000000000000000001',
      })),
    } as unknown as AddressService;
    logger = createSilentLogger();
    eventBus = new InMemoryEventBus<CoreEventMap>({ logger });
    signingService = {
      signPersonalMessage: jest.fn(),
      signTypedDataV4: jest.fn(),
    };
  });

  it('emits init and refreshes sessions on session_delete', async () => {
    const transportClose = jest.fn().mockResolvedValue(undefined);

    let activeSessions: Record<string, ReturnType<typeof session>> = { t1: session('t1', 'https://a.example') };
    const { client } = createMockClient({ getActiveSessions: () => activeSessions, transportClose });

    const events: CoreEventMap['wallet-connect/sessions-changed'][] = [];
    eventBus.on('wallet-connect/sessions-changed', (payload) => events.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: true,
      signingService,
    });

    await service.start();

    expect(service.getSessions().map((s) => s.topic)).toEqual(['t1']);
    expect(events).toEqual([{ reason: 'init' }]);

    activeSessions = { t2: session('t2', 'https://b.example') };

    client.__emit('session_delete', { id: 1, topic: 't1' });
    await Promise.resolve();

    expect(service.getSessions().map((s) => s.topic)).toEqual(['t2']);
    expect(events).toEqual([{ reason: 'init' }, { reason: 'session_delete', topic: 't1' }]);

    await service.stop();

    expect(transportClose).toHaveBeenCalledTimes(1);
  });

  it('removes listener on stop (no more events after stop)', async () => {
    const { client } = createMockClient({ getActiveSessions: () => ({ t1: session('t1', 'https://a.example') }) });

    const events: CoreEventMap['wallet-connect/sessions-changed'][] = [];
    eventBus.on('wallet-connect/sessions-changed', (payload) => events.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      signingService,
    });

    await service.start();
    await service.stop();

    client.__emit('session_delete', { id: 1, topic: 't1' });

    expect(events).toEqual([{ reason: 'init' }]);
  });

  it('responds 4200 Unsupported method for unsupported session_request and does not enqueue ExternalRequests', async () => {
    const { client, respondSessionRequest } = createMockClient({ getActiveSessions: () => ({ t1: session('t1', 'https://a.example') }) });
    const requested: CoreEventMap['external-requests/requested'][] = [];
    eventBus.on('external-requests/requested', (payload) => requested.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      signingService,
    });

    await service.start();

    client.__emit('session_request', {
      id: 1,
      topic: 't1',
      params: { chainId: 'eip155:1', request: { method: 'eth_sign', params: [] } },
    });

    await flushPromises();

    expect(requested).toHaveLength(0);
    expect(respondSessionRequest).toHaveBeenCalledTimes(1);
    expect(respondSessionRequest.mock.calls[0]?.[0]).toMatchObject({
      topic: 't1',
      response: { id: 1, jsonrpc: '2.0', error: { code: 4200, message: 'Unsupported method.' } },
    });

    await service.stop();
  });

  it('answers queries on their approved session chain and drops replies after session deletion', async () => {
    const approved = session('t1', 'https://dapp.example');
    approved.namespaces.eip155.chains.push('eip155:1030');
    approved.namespaces.eip155.accounts.push('eip155:1030:0x0000000000000000000000000000000000000001');
    approved.namespaces.eip155.methods.push('eth_blockNumber');
    let activeSessions: Record<string, ReturnType<typeof session>> = { t1: approved };
    const { client, respondSessionRequest } = createMockClient({ getActiveSessions: () => activeSessions });
    const getNetworkByChain = jest.fn(
      async (networkType: NetworkType, chainId: string): Promise<INetwork> =>
        createNetwork({
          id: `network-${BigInt(chainId).toString(10)}`,
          chainId,
          caip2ChainId: `eip155:${BigInt(chainId).toString(10)}`,
          netId: Number(BigInt(chainId)),
          networkType,
        }),
    );
    const mainnetRequest = jest.fn(async (): Promise<unknown> => '0xa123');
    const espaceRequest = jest.fn(async () => '0xc789');
    const get = jest.fn((chainId: string) => ({
      networkId: `network-${BigInt(chainId).toString(10)}`,
      rpc: { request: chainId === ethereumNetwork.chainId ? mainnetRequest : espaceRequest },
    }));
    const externalRpc = new ExternalRpcService({ get: get as unknown as IChainRegistry['get'] });
    const getCurrentNetwork = jest.fn();
    const externalRequest = jest.fn();
    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      signingService,
      networkService: { getCurrentNetwork } as any,
      externalRequests: { request: externalRequest } as any,
      rpcQueries: new WalletConnectQueries({ getNetworkByChain }, externalRpc, logger),
    });
    const send = (id: number, chainId: string, method = 'eth_blockNumber', params: unknown = []) =>
      client.__emit('session_request', { topic: 't1', id, params: { chainId, request: { method, params } } });

    await service.start();
    try {
      send(1, 'eip155:1');
      send(1, 'eip155:1');
      send(2, 'eip155:1030');
      send(3, 'eip155:71');
      send(4, 'eip155:1', 'eth_getBalance');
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
        response: { id: 7, jsonrpc: '2.0', error: expect.objectContaining({ code: 4200 }) },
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
      expect(getNetworkByChain).toHaveBeenCalledTimes(2);
    } finally {
      await service.stop();
    }
  });

  it.each([
    {
      requiredMethods: ['personal_sign', 'eth_chainId'],
      optionalMethods: ['eth_blockNumber'],
      approvedMethods: ['personal_sign', 'eth_chainId'],
    },
    {
      requiredMethods: [],
      optionalMethods: ['personal_sign', 'eth_blockNumber', 'eth_subscribe'],
      approvedMethods: ['personal_sign', 'eth_blockNumber'],
    },
  ])('approves supported proposal methods $approvedMethods', async ({ requiredMethods, optionalMethods, approvedMethods }) => {
    const logger: Logger = {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };

    const { client, approveSession, rejectSession } = createMockClient({ getActiveSessions: () => ({}) });

    const externalRequests = new ExternalRequestsService({
      eventBus,
      scheduler: createScheduler(),
      now: () => 1_700_000_000_000,
      logger,
      defaultTtlMs: 10_000,
      sweepIntervalMs: 10_000,
      maxActiveRequests: 1,
    });

    const networkService = {
      getAllNetworks: async () => [ethereumNetwork],
      getCurrentNetwork: async () => ethereumNetwork,
      getNetworkByChain: async () => ethereumNetwork,
    } as any;

    const accountService = {
      getCurrentAccount: async () => ({ address: '0x0000000000000000000000000000000000000001' }),
    } as any;

    const requested: CoreEventMap['external-requests/requested'][] = [];
    eventBus.on('external-requests/requested', (payload) => requested.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      externalRequests,
      networkService,
      accountService,
      signingService,
      rpcQueries: new WalletConnectQueries(networkService, new ExternalRpcService({ get: () => undefined }), logger),
    } as any);

    await service.start();

    const chains = ['eip155:1'];
    const proposal = makeProposal({ id: 123, chains });
    proposal.params.requiredNamespaces = requiredMethods.length ? { eip155: { chains, methods: requiredMethods, events: [] } } : {};
    proposal.params.optionalNamespaces = { eip155: { chains, methods: optionalMethods, events: [] } };
    client.__emit('session_proposal', proposal);
    await flushPromises();

    expect(requested).toHaveLength(1);
    expect(requested[0].request).toMatchObject({ kind: 'session_proposal' });

    await externalRequests.approve({ requestId: requested[0].requestId });
    await flushPromises();

    expect(approveSession).toHaveBeenCalledWith({
      id: 123,
      namespaces: { eip155: expect.objectContaining({ methods: approvedMethods }) },
    });
    expect(rejectSession).not.toHaveBeenCalled();

    await service.stop();
  });

  it('replays pending session_request on start', async () => {
    const { client } = createMockClient({
      getActiveSessions: () => ({ t1: session('t1', 'https://a.example') }),
      getPendingSessionRequests: () => [
        {
          id: 1,
          topic: 't1',
          params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: ['0xdeadbeef', '0x00'] } },
          verifyContext: { verified: { origin: 'https://a.example' } },
        },
      ],
    });

    const externalRequests = new ExternalRequestsService({
      eventBus,
      scheduler: createScheduler(),
      now: () => 1_700_000_000_000,
      logger,
      defaultTtlMs: 10_000,
      sweepIntervalMs: 10_000,
      maxActiveRequests: 10,
    });

    const requested: CoreEventMap['external-requests/requested'][] = [];
    eventBus.on('external-requests/requested', (payload) => requested.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      externalRequests,
      signingService,
      networkService: { getCurrentNetwork: async () => ethereumNetwork } as any,
      accountService: { getCurrentAccount: async () => ({ id: 'a1' }) } as any,
    });

    await service.start();
    await flushPromises();

    expect(requested).toHaveLength(1);
    expect(requested[0]?.request.provider).toBe('wallet-connect');
    expect(requested[0]?.request).toMatchObject({ kind: 'session_request' });
    expect((requested[0]?.request as any).method).toBe('personal_sign');

    await service.stop();
  });

  it('replays pending session_proposal on start and de-dupes on subsequent start()', async () => {
    const proposal = makeProposal({ id: 123, chains: ['eip155:1'], url: 'https://dapp.example' });
    const { client } = createMockClient({
      getActiveSessions: () => ({}),
      getPendingSessionProposals: () => ({ 123: proposal }),
    });

    const externalRequests = new ExternalRequestsService({
      eventBus,
      scheduler: createScheduler(),
      now: () => 1_700_000_000_000,
      logger,
      defaultTtlMs: 10_000,
      sweepIntervalMs: 10_000,
      maxActiveRequests: 10,
    });

    const requested: CoreEventMap['external-requests/requested'][] = [];
    eventBus.on('external-requests/requested', (payload) => requested.push(payload));

    const networkService = {
      getAllNetworks: async () => [ethereumNetwork],
      getCurrentNetwork: async () => ethereumNetwork,
    } as any;

    const accountService = {
      getCurrentAccount: async () => ({ address: '0x0000000000000000000000000000000000000001' }),
    } as any;

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      externalRequests,
      signingService,
      networkService,
      accountService,
    });

    await service.start();
    await flushPromises();

    expect(requested).toHaveLength(1);
    expect(requested[0]?.request.provider).toBe('wallet-connect');
    expect(requested[0]?.request).toMatchObject({ kind: 'session_proposal' });

    await service.start();
    await flushPromises();
    expect(requested).toHaveLength(1);

    await service.stop();
  });

  it('rejects immediately when required chains are not supported (no ExternalRequests)', async () => {
    const logger: Logger = {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };

    const { client, approveSession, rejectSession } = createMockClient({ getActiveSessions: () => ({}) });

    const externalRequests = new ExternalRequestsService({
      eventBus,
      scheduler: createScheduler(),
      now: () => 1_700_000_000_000,
      logger,
      defaultTtlMs: 10_000,
      sweepIntervalMs: 10_000,
      maxActiveRequests: 1,
    });

    const networkService = {
      getAllNetworks: async () => [ethereumNetwork],
      getCurrentNetwork: async () => ethereumNetwork,
    } as any;

    const accountService = {
      getCurrentAccount: async () => ({ address: '0x0000000000000000000000000000000000000001' }),
    } as any;

    const requested: CoreEventMap['external-requests/requested'][] = [];
    eventBus.on('external-requests/requested', (payload) => requested.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      externalRequests,
      networkService,
      accountService,
      signingService,
    } as any);

    await service.start();

    client.__emit('session_proposal', makeProposal({ id: 124, chains: ['eip155:999'] }));
    await flushPromises();

    expect(requested).toHaveLength(0);
    expect(approveSession).toHaveBeenCalledTimes(0);
    expect(rejectSession).toHaveBeenCalledTimes(1);

    await service.stop();
  });

  it('rejects on approve when current network is not EVM (fallback safety)', async () => {
    const logger: Logger = {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };

    const { client, approveSession, rejectSession } = createMockClient({ getActiveSessions: () => ({}) });

    const externalRequests = new ExternalRequestsService({
      eventBus,
      scheduler: createScheduler(),
      now: () => 1_700_000_000_000,
      logger,
      defaultTtlMs: 10_000,
      sweepIntervalMs: 10_000,
      maxActiveRequests: 1,
    });

    const networkService = {
      getAllNetworks: async () => [ethereumNetwork],
      getCurrentNetwork: async () => confluxNetwork,
    } as any;

    const accountService = {
      getCurrentAccount: async () => ({ address: '0x0000000000000000000000000000000000000001' }),
    } as any;

    const requested: CoreEventMap['external-requests/requested'][] = [];
    eventBus.on('external-requests/requested', (payload) => requested.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      externalRequests,
      networkService,
      accountService,
      signingService,
    } as any);

    await service.start();

    client.__emit('session_proposal', makeProposal({ id: 125, chains: ['eip155:1'] }));
    await flushPromises();

    expect(requested).toHaveLength(1);

    await externalRequests.approve({ requestId: requested[0].requestId });
    await flushPromises();

    expect(approveSession).toHaveBeenCalledTimes(0);
    expect(rejectSession).toHaveBeenCalledTimes(1);

    const warnCalls = (logger.warn as jest.Mock).mock.calls;
    expect(JSON.stringify(warnCalls)).toContain('WC_UNSUPPORTED_NETWORK');

    await service.stop();
  });

  it('routes session_request(sign) via ExternalRequests, does not crash without verifyContext, and responds with result/error', async () => {
    const { client, respondSessionRequest } = createMockClient({
      getActiveSessions: () => ({ t1: session('t1', 'https://a.example') }),
    });

    const externalRequests = new ExternalRequestsService({
      eventBus,
      scheduler: createScheduler(),
      now: () => 1_700_000_000_000,
      logger,
      defaultTtlMs: 10_000,
      sweepIntervalMs: 10_000,
      maxActiveRequests: 1,
    });

    const networkService = {
      getCurrentNetwork: async () => ethereumNetwork,
      getAllNetworks: async () => [ethereumNetwork],
    } as unknown as any;

    const accountService = {
      getCurrentAccount: async () => ({ id: 'acc1' }),
    } as unknown as any;

    const signingService = {
      signPersonalMessage: jest.fn().mockResolvedValue('0xsig_personal'),
      signTypedDataV4: jest.fn().mockResolvedValue('0xsig_typed'),
    } as unknown as any;

    const transactionService = {
      sendDappTransaction: jest.fn().mockResolvedValue({ id: 'tx1', hash: '0xhash_dapp' }),
    } as unknown as any;

    const signatureRecordService = {
      createRecord: jest.fn().mockResolvedValue({ id: 'sig1' }),
    } as unknown as any;

    const requested: CoreEventMap['external-requests/requested'][] = [];

    eventBus.on('external-requests/requested', (payload) => requested.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      externalRequests,
      networkService,
      accountService,
      signingService,
      transactionService,
      signatureRecordService,
    } as any);

    await service.start();

    // 1) personal_sign, verifyContext omitted -> should not crash, origin falls back to session metadata.url
    client.__emit('session_request', {
      id: 9,
      topic: 't1',
      params: {
        chainId: 'eip155:1',
        request: { method: 'personal_sign', params: ['0xdeadbeef', '0x0000000000000000000000000000000000000001'] },
      },
    } as unknown as WalletKitTypes.SessionRequest);
    await flushPromises();

    expect(requested).toHaveLength(1);
    expect(requested[0].request).toMatchObject({ kind: 'session_request' });
    expect(requested[0].request.origin).toBe('https://a.example');

    await externalRequests.approve({ requestId: requested[0].requestId });
    await flushPromises();

    expect(respondSessionRequest).toHaveBeenCalledTimes(1);
    expect(respondSessionRequest.mock.calls[0]?.[0]).toMatchObject({
      topic: 't1',
      response: { id: 9, jsonrpc: '2.0', result: '0xsig_personal' },
    });

    expect(signatureRecordService.createRecord).toHaveBeenCalledTimes(1);
    expect(signatureRecordService.createRecord).toHaveBeenCalledWith({ addressId: 'addr1', signType: SignType.STR, message: '0xdeadbeef' });

    // 2) typedData_v4
    const typedDataJson = JSON.stringify({
      domain: { name: 'Test', version: '1', chainId: 1, verifyingContract: '0x0000000000000000000000000000000000000001' },
      primaryType: 'Mail',
      types: { EIP712Domain: [{ name: 'name', type: 'string' }], Mail: [{ name: 'contents', type: 'string' }] },
      message: { contents: 'hello' },
    });

    client.__emit('session_request', {
      id: 10,
      topic: 't1',
      params: {
        chainId: 'eip155:1',
        request: {
          method: 'eth_signTypedData_v4',
          params: ['0x0000000000000000000000000000000000000001', typedDataJson],
        },
      },
    } as unknown as WalletKitTypes.SessionRequest);
    await flushPromises();

    expect(requested).toHaveLength(2);
    await externalRequests.approve({ requestId: requested[1].requestId });
    await flushPromises();

    expect(respondSessionRequest).toHaveBeenCalledTimes(2);
    expect(respondSessionRequest.mock.calls[1]?.[0]).toMatchObject({
      topic: 't1',
      response: { id: 10, jsonrpc: '2.0', result: '0xsig_typed' },
    });

    expect(signatureRecordService.createRecord).toHaveBeenCalledTimes(2);
    expect(signatureRecordService.createRecord).toHaveBeenCalledWith({ addressId: 'addr1', signType: SignType.JSON, message: typedDataJson });

    // 3) eth_sendTransaction
    client.__emit('session_request', {
      id: 12,
      topic: 't1',
      params: {
        chainId: 'eip155:1',
        request: {
          method: 'eth_sendTransaction',
          params: [
            {
              from: '0x0000000000000000000000000000000000000001',
              to: '0x0000000000000000000000000000000000000002',
              data: '0x',
              value: '0x0',
              gas: '0x5208',
            },
          ],
        },
      },
    } as unknown as WalletKitTypes.SessionRequest);
    await flushPromises();

    expect(requested).toHaveLength(3);
    await externalRequests.approve({ requestId: requested[2].requestId });
    await flushPromises();

    expect(transactionService.sendDappTransaction).toHaveBeenCalledTimes(1);
    expect(transactionService.sendDappTransaction).toHaveBeenCalledWith({
      addressId: 'addr1',
      request: expect.objectContaining({ from: '0x0000000000000000000000000000000000000001' }),
    });

    expect(respondSessionRequest).toHaveBeenCalledTimes(3);
    expect(respondSessionRequest.mock.calls[2]?.[0]).toMatchObject({
      topic: 't1',
      response: { id: 12, jsonrpc: '2.0', result: '0xhash_dapp' },
    });

    // 4) chainId mismatch -> rejected immediately (no ExternalRequests UI)
    client.__emit('session_request', {
      id: 11,
      topic: 't1',
      params: { chainId: 'eip155:999', request: { method: 'personal_sign', params: ['0xdeadbeef', '0x0000000000000000000000000000000000000001'] } },
    } as unknown as WalletKitTypes.SessionRequest);
    await flushPromises();

    expect(respondSessionRequest).toHaveBeenCalledTimes(4);
    expect(respondSessionRequest.mock.calls[3]?.[0]).toMatchObject({
      topic: 't1',
      response: { id: 11, jsonrpc: '2.0', error: { code: 4902, message: 'network is not match' } },
    });

    await service.stop();
  });

  it('responds -32602 Invalid params for eth_sendTransaction and does not call TransactionService', async () => {
    const { client, respondSessionRequest } = createMockClient({ getActiveSessions: () => ({ t1: session('t1', 'https://a.example') }) });

    const externalRequests = new ExternalRequestsService({
      eventBus,
      scheduler: createScheduler(),
      now: () => 1_700_000_000_000,
      logger,
      defaultTtlMs: 10_000,
      sweepIntervalMs: 10_000,
      maxActiveRequests: 1,
    });

    const networkService = {
      getCurrentNetwork: async () => ethereumNetwork,
      getAllNetworks: async () => [ethereumNetwork],
    } as unknown as any;

    const accountService = {
      getCurrentAccount: async () => ({ id: 'acc1' }),
    } as unknown as any;

    const transactionService = {
      sendDappTransaction: jest.fn(),
    } as unknown as any;

    const requested: CoreEventMap['external-requests/requested'][] = [];
    eventBus.on('external-requests/requested', (payload) => requested.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      externalRequests,
      networkService,
      accountService,
      signingService,
      transactionService,
    } as any);

    await service.start();

    client.__emit('session_request', {
      id: 20,
      topic: 't1',
      params: { chainId: 'eip155:1', request: { method: 'eth_sendTransaction', params: [] } },
    } as unknown as WalletKitTypes.SessionRequest);
    await flushPromises();
    await externalRequests.approve({ requestId: requested[0].requestId });
    await flushPromises();

    expect(transactionService.sendDappTransaction).toHaveBeenCalledTimes(0);
    expect(respondSessionRequest).toHaveBeenCalledTimes(1);
    expect(respondSessionRequest.mock.calls[0]?.[0]).toMatchObject({
      topic: 't1',
      response: { id: 20, jsonrpc: '2.0', error: { code: -32602, message: 'Invalid params.' } },
    });

    await service.stop();
  });

  it('keeps same-session serial (same topic) and advances FIFO on approve', async () => {
    const { client, respondSessionRequest } = createMockClient({
      getActiveSessions: () => ({ t1: session('t1', 'https://a.example') }),
    });

    const externalRequests = new ExternalRequestsService({
      eventBus,
      scheduler: createScheduler(),
      now: () => 1_700_000_000_000,
      logger,
      defaultTtlMs: 10_000,
      sweepIntervalMs: 10_000,
      maxActiveRequests: 1,
    });

    const networkService = {
      getCurrentNetwork: async () => ethereumNetwork,
    } as unknown as any;

    const accountService = {
      getCurrentAccount: async () => ({ id: 'acc1' }),
    } as unknown as any;

    const signingService = {
      signPersonalMessage: jest.fn().mockResolvedValue('0xsig_personal'),
    } as unknown as any;

    const requested: CoreEventMap['external-requests/requested'][] = [];
    eventBus.on('external-requests/requested', (payload) => requested.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      externalRequests,
      networkService,
      accountService,
      signingService,
    } as any);

    await service.start();

    client.__emit('session_request', {
      id: 1,
      topic: 't1',
      params: {
        chainId: 'eip155:1',
        request: { method: 'personal_sign', params: ['0xdeadbeef', '0x0000000000000000000000000000000000000001'] },
      },
    } as unknown as WalletKitTypes.SessionRequest);

    client.__emit('session_request', {
      id: 2,
      topic: 't1',
      params: {
        chainId: 'eip155:1',
        request: { method: 'personal_sign', params: ['0xdeadbeef', '0x0000000000000000000000000000000000000001'] },
      },
    } as unknown as WalletKitTypes.SessionRequest);

    await flushPromises();

    expect(requested).toHaveLength(1);
    expect(requested[0].request).toMatchObject({ kind: 'session_request', sessionId: 't1' });

    await externalRequests.approve({ requestId: requested[0].requestId });
    await flushPromises();

    expect(respondSessionRequest).toHaveBeenCalledTimes(1);
    expect(respondSessionRequest.mock.calls[0]?.[0]).toMatchObject({
      topic: 't1',
      response: { id: 1, jsonrpc: '2.0', result: '0xsig_personal' },
    });

    expect(requested).toHaveLength(2);

    await externalRequests.approve({ requestId: requested[1].requestId });
    await flushPromises();

    expect(respondSessionRequest).toHaveBeenCalledTimes(2);
    expect(respondSessionRequest.mock.calls[1]?.[0]).toMatchObject({
      topic: 't1',
      response: { id: 2, jsonrpc: '2.0', result: '0xsig_personal' },
    });

    await service.stop();
    externalRequests.stop();
  });

  it('enforces global serial (maxActiveRequests=1) across sessions and advances on approve', async () => {
    const { client, respondSessionRequest } = createMockClient({
      getActiveSessions: () => ({
        t1: session('t1', 'https://a.example'),
        t2: session('t2', 'https://b.example'),
      }),
    });

    const externalRequests = new ExternalRequestsService({
      eventBus,
      scheduler: createScheduler(),
      now: () => 1_700_000_000_000,
      logger,
      defaultTtlMs: 10_000,
      sweepIntervalMs: 10_000,
      maxActiveRequests: 1,
    });

    const networkService = {
      getCurrentNetwork: async () => ethereumNetwork,
    } as unknown as any;

    const accountService = {
      getCurrentAccount: async () => ({ id: 'acc1' }),
    } as unknown as any;

    const signingService = {
      signPersonalMessage: jest.fn().mockResolvedValue('0xsig_personal'),
    } as unknown as any;

    const requested: CoreEventMap['external-requests/requested'][] = [];
    eventBus.on('external-requests/requested', (payload) => requested.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      externalRequests,
      networkService,
      accountService,
      signingService,
    } as any);

    await service.start();

    client.__emit('session_request', {
      id: 1,
      topic: 't1',
      params: {
        chainId: 'eip155:1',
        request: { method: 'personal_sign', params: ['0xdeadbeef', '0x0000000000000000000000000000000000000001'] },
      },
    } as unknown as WalletKitTypes.SessionRequest);

    client.__emit('session_request', {
      id: 2,
      topic: 't2',
      params: {
        chainId: 'eip155:1',
        request: { method: 'personal_sign', params: ['0xdeadbeef', '0x0000000000000000000000000000000000000001'] },
      },
    } as unknown as WalletKitTypes.SessionRequest);

    await flushPromises();

    expect(requested).toHaveLength(1);
    expect(requested[0].request).toMatchObject({ kind: 'session_request', sessionId: 't1' });

    await externalRequests.approve({ requestId: requested[0].requestId });
    await flushPromises();

    expect(respondSessionRequest).toHaveBeenCalledTimes(1);
    expect(respondSessionRequest.mock.calls[0]?.[0]).toMatchObject({
      topic: 't1',
      response: { id: 1, jsonrpc: '2.0', result: '0xsig_personal' },
    });

    expect(requested).toHaveLength(2);
    expect(requested[1].request).toMatchObject({ kind: 'session_request', sessionId: 't2' });

    await externalRequests.approve({ requestId: requested[1].requestId });
    await flushPromises();

    expect(respondSessionRequest).toHaveBeenCalledTimes(2);
    expect(respondSessionRequest.mock.calls[1]?.[0]).toMatchObject({
      topic: 't2',
      response: { id: 2, jsonrpc: '2.0', result: '0xsig_personal' },
    });

    await service.stop();
    externalRequests.stop();
  });

  it('rejects via TTL sweep and responds with EIP-1193 compatible error code', async () => {
    jest.useFakeTimers();

    const { client, respondSessionRequest } = createMockClient({
      getActiveSessions: () => ({ t1: session('t1', 'https://a.example') }),
    });

    let now = 1_700_000_000_000;

    const externalRequests = new ExternalRequestsService({
      eventBus,
      scheduler: createScheduler(),
      now: () => now,
      logger,
      defaultTtlMs: 50,
      sweepIntervalMs: 10,
      maxActiveRequests: 1,
    });

    externalRequests.start();

    const requested: CoreEventMap['external-requests/requested'][] = [];
    eventBus.on('external-requests/requested', (payload) => requested.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      externalRequests,
      signingService,
    } as any);

    await service.start();

    client.__emit('session_request', {
      id: 1,
      topic: 't1',
      params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: ['0xdeadbeef', '0x0000000000000000000000000000000000000001'] } },
    } as unknown as WalletKitTypes.SessionRequest);

    await flushPromises();

    expect(requested).toHaveLength(1);

    now += 60;
    jest.advanceTimersByTime(60);
    await flushPromises();

    expect(respondSessionRequest).toHaveBeenCalledTimes(1);
    expect(respondSessionRequest.mock.calls[0]?.[0]).toMatchObject({
      topic: 't1',
      response: { id: 1, jsonrpc: '2.0', error: { code: 4001, message: 'Request expired.' } },
    });
    await service.stop();
    externalRequests.stop();
    jest.useRealTimers();
  });

  it('responds Request canceled when ExternalRequestsService stops while WalletConnectService is running', async () => {
    const { client, respondSessionRequest } = createMockClient({
      getActiveSessions: () => ({ t1: session('t1', 'https://a.example') }),
    });

    const externalRequests = new ExternalRequestsService({
      eventBus,
      scheduler: createScheduler(),
      now: () => 1_700_000_000_000,
      logger,
      defaultTtlMs: 10_000,
      sweepIntervalMs: 10_000,
      maxActiveRequests: 1,
    });

    const requested: CoreEventMap['external-requests/requested'][] = [];
    eventBus.on('external-requests/requested', (payload) => requested.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      externalRequests,
      signingService,
    } as any);

    await service.start();

    client.__emit('session_request', {
      id: 1,
      topic: 't1',
      params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: ['0xdeadbeef', '0x0000000000000000000000000000000000000001'] } },
    } as unknown as WalletKitTypes.SessionRequest);

    await flushPromises();
    expect(requested).toHaveLength(1);

    externalRequests.stop();
    await flushPromises();

    expect(respondSessionRequest).toHaveBeenCalledTimes(1);
    expect(respondSessionRequest.mock.calls[0]?.[0]).toMatchObject({
      topic: 't1',
      response: { id: 1, jsonrpc: '2.0', error: { code: 4001, message: 'Request canceled.' } },
    });

    await service.stop();
  });

  it('does not respond if approved after WalletConnectService.stop()', async () => {
    const { client, respondSessionRequest } = createMockClient({
      getActiveSessions: () => ({ t1: session('t1', 'https://a.example') }),
    });

    const externalRequests = new ExternalRequestsService({
      eventBus,
      scheduler: createScheduler(),
      now: () => 1_700_000_000_000,
      logger,
      defaultTtlMs: 10_000,
      sweepIntervalMs: 10_000,
      maxActiveRequests: 1,
    });

    const requested: CoreEventMap['external-requests/requested'][] = [];
    eventBus.on('external-requests/requested', (payload) => requested.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      externalRequests,
      signingService,
    } as any);

    await service.start();

    client.__emit('session_request', {
      id: 1,
      topic: 't1',
      params: { chainId: 'eip155:1', request: { method: 'personal_sign', params: ['0xdeadbeef', '0x0000000000000000000000000000000000000001'] } },
    } as unknown as WalletKitTypes.SessionRequest);

    await flushPromises();

    expect(requested).toHaveLength(1);

    await service.stop();

    await externalRequests.approve({ requestId: requested[0].requestId });
    await flushPromises();

    expect(respondSessionRequest).toHaveBeenCalledTimes(0);

    externalRequests.stop();
  });

  it('pair() rejects invalid URIs and unsupported WalletConnect versions', async () => {
    const { client } = createMockClient({ getActiveSessions: () => ({}) });

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      signingService,
    });

    await expect(service.pair('http://example.com')).rejects.toMatchObject({ code: 'WC_PAIR_FAILED' });

    const v1 =
      'wc:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef@1?bridge=https%3A%2F%2Fbridge.walletconnect.org&key=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    await expect(service.pair(v1)).rejects.toMatchObject({ code: 'WC_PAIR_URI_VERSION_NOT_SUPPORTED' });
  });

  it('pair() maps Pairing already exists to WC_PAIRING_ALREADY_EXISTS', async () => {
    const { client, pair } = createMockClient({ getActiveSessions: () => ({}) });
    pair.mockRejectedValueOnce(new Error('Pairing already exists'));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      signingService,
    });

    const v2 =
      'wc:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef@2?relay-protocol=irn&symKey=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    await expect(service.pair(v2)).rejects.toMatchObject({ code: 'WC_PAIRING_ALREADY_EXISTS' });
  });

  it("disconnect() emits sessions-changed with reason 'disconnect'", async () => {
    const { client, disconnectSession } = createMockClient({ getActiveSessions: () => ({}) });

    const events: CoreEventMap['wallet-connect/sessions-changed'][] = [];
    eventBus.on('wallet-connect/sessions-changed', (payload) => events.push(payload));

    const service = new WalletConnectService({
      addressService,
      eventBus,
      logger,
      clientFactory: async () => client as any,
      closeTransportOnStop: false,
      signingService,
    });

    await service.disconnect('t1');

    expect(disconnectSession).toHaveBeenCalledTimes(1);
    expect(events).toEqual([{ reason: 'init' }, { reason: 'disconnect', topic: 't1' }]);
  });
});
