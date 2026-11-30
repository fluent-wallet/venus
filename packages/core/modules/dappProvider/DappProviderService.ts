import {
  CHAIN_PROVIDER_NOT_FOUND,
  CoreError,
  EXTERNAL_RPC_INVALID_PARAMS,
  EXTERNAL_RPC_METHOD_NOT_FOUND,
  EXTREQ_REQUEST_CANCELED,
  EXTREQ_REQUEST_TIMEOUT,
} from '@core/errors';
import { NodeRpcError } from '@core/rpc/NodeRpcError';
import type { Logger } from '@core/runtime/types';
import type { SiteConnectionService } from '@core/services/connection/SiteConnectionService';
import type { INetwork, NetworkService } from '@core/services/network';
import type { JsonRpcError, JsonRpcRequest } from '@core/types/rpc';
import { NetworkType } from '@core/utils/consts';
import type { ProviderInitialState, ProviderMessage, RequestBridgeResponse } from '@venus/providers/types';
import type { CoreEventMap, EventBus, Subscription } from '../eventBus';
import type { ExternalRequestsService } from '../externalRequests';
import type { ExternalRpcService } from '../externalRpc/ExternalRpcService';

type ProviderProtocol = keyof ProviderInitialState;
type DefaultNetworks = Record<ProviderProtocol, INetwork | null>;

type PendingConnection = { requestId: string; result: Promise<string[]> };
type DocumentConnection = { id: string; origin: string; requests: Map<ProviderProtocol, PendingConnection> };
type MessageSender = { url: URL; isMainFrame?: boolean };
type ProviderOptions = { sendMessage: (message: ProviderMessage, origin: string) => void; canRequest: () => boolean };
type Connections = Pick<SiteConnectionService, 'getProviderNetwork' | 'getProviderConnection' | 'approveConnection' | 'selectNetwork' | 'disconnect'>;

const networkTypes = { ethereum: NetworkType.Ethereum, conflux: NetworkType.Conflux };
const accountMethods = {
  ethereum: { read: 'eth_accounts', connect: 'eth_requestAccounts' },
  conflux: { read: 'cfx_accounts', connect: 'wallet_requestAccounts' },
};

class DappRequestError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

function toInitialState(network: INetwork | null): ProviderInitialState[ProviderProtocol] {
  if (!network) return { connected: false, chainId: null, accounts: [] };
  return { connected: true, chainId: network.chainId, accounts: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toProviderError(error: unknown): JsonRpcError {
  if (error instanceof DappRequestError) return { code: error.code, message: error.message };
  if (error instanceof NodeRpcError) return error.rpcError;
  if (error instanceof CoreError) {
    switch (error.code) {
      case EXTREQ_REQUEST_CANCELED:
      case EXTREQ_REQUEST_TIMEOUT:
        return { code: 4001, message: error.message };
      case EXTERNAL_RPC_METHOD_NOT_FOUND:
        return { code: -32601, message: error.message };
      case EXTERNAL_RPC_INVALID_PARAMS:
        return { code: -32602, message: error.message };
      case CHAIN_PROVIDER_NOT_FOUND:
        return { code: 4900, message: error.message };
    }
  }
  return { code: -32603, message: 'JSON-RPC query failed.' };
}

export class DappProvider {
  private document: DocumentConnection | null = null;
  private closed = false;
  // Service change events enqueue refreshes before their mutations return.
  private stateUpdates: Promise<void> = Promise.resolve();

  constructor(
    private readonly networks: Promise<DefaultNetworks>,
    private readonly externalRpc: ExternalRpcService,
    private readonly logger: Logger,
    private readonly onClose: () => void,
    private readonly connections: Connections,
    private readonly externalRequests: ExternalRequestsService,
    private readonly options: ProviderOptions,
  ) {}

  async getInitialState(): Promise<ProviderInitialState> {
    const { ethereum, conflux } = await this.networks;
    return { ethereum: toInitialState(ethereum), conflux: toInitialState(conflux) };
  }

  handleNavigation(origin: string): void {
    if (this.document?.origin !== origin) this.closeDocument();
  }

  async handleMessage(message: unknown, { url, isMainFrame }: MessageSender): Promise<ProviderMessage | undefined> {
    if (this.closed || isMainFrame !== true) return;
    const { protocol, origin } = url;
    if (protocol !== 'https:' && protocol !== 'http:') return;
    if (!isRecord(message) || message.origin !== origin) return;
    const { type, documentId } = message;
    if (typeof documentId !== 'string' || !documentId) return;

    const document = this.document;
    const matchesDocument = document?.id === documentId && document.origin === origin;
    if (type === 'bim-wallet:document-opened') {
      if (!matchesDocument) {
        this.closeDocument();
        this.document = { id: documentId, origin, requests: new Map() };
      }
      await this.refreshState();
      return;
    }

    if (type !== 'bim-wallet:request' || !matchesDocument) return;
    const { provider, request } = message;
    if ((provider !== 'ethereum' && provider !== 'conflux') || !isRecord(request)) return;

    const { id, jsonrpc, method, params } = request;
    if (typeof id !== 'number' || !Number.isSafeInteger(id)) return;
    let response: RequestBridgeResponse;
    if (jsonrpc !== '2.0' || typeof method !== 'string' || !method.trim()) {
      response = { id, jsonrpc: '2.0', error: { code: -32602, message: 'Invalid JSON-RPC request parameters.' } };
    } else {
      response = await this.query(document, provider, { id, jsonrpc, method, params });
    }
    if (this.document === document) return { type: 'bim-wallet:response', documentId, provider, response };
  }

  closeDocument(): void {
    const document = this.document;
    this.document = null;
    if (document) for (const pending of document.requests.values()) this.externalRequests.cancel({ requestId: pending.requestId });
  }

  refreshState(change?: CoreEventMap['site-connection/changed']): Promise<void> {
    const document = this.document;
    if (!document || (change?.origin && change.origin !== document.origin)) return Promise.resolve();
    if (change?.disconnected) for (const pending of document.requests.values()) this.externalRequests.cancel({ requestId: pending.requestId });
    this.stateUpdates = this.stateUpdates
      .then(async () => {
        const states = await Promise.all(
          Object.entries(networkTypes).map(async ([provider, networkType]) => {
            const state = await this.connections.getProviderConnection(document.origin, networkType);
            return {
              provider: provider as ProviderProtocol,
              state: { ...toInitialState(state.network), accounts: state.address ? [state.address.address] : [] },
            };
          }),
        );
        if (this.document !== document) return;
        for (const { provider, state } of states)
          this.options.sendMessage({ type: 'bim-wallet:state', documentId: document.id, provider, state }, document.origin);
      })
      .catch((error) => this.logger.warn('DappProvider:state-update-failed', { error }));
    return this.stateUpdates;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.closeDocument();
    this.onClose();
  }

  private async query(
    document: DocumentConnection,
    provider: ProviderProtocol,
    { id, jsonrpc, method, params }: JsonRpcRequest,
  ): Promise<RequestBridgeResponse> {
    const envelope = { id, jsonrpc };
    try {
      const methods = accountMethods[provider];
      if (method === 'wallet_revokePermissions') {
        const permission = Array.isArray(params) && isRecord(params[0]) ? params[0][methods.read] : undefined;
        if (
          !Array.isArray(params) ||
          params.length !== 1 ||
          !isRecord(params[0]) ||
          Object.keys(params[0]).length !== 1 ||
          !isRecord(permission) ||
          Object.keys(permission).length
        ) {
          throw new DappRequestError(-32602, 'An account permission is required.');
        }
        if (this.document !== document) throw new DappRequestError(4001, 'The requesting document closed.');
        await this.connections.disconnect(document.origin);
        await this.stateUpdates;
        return { ...envelope, result: null };
      }
      if (method === methods.read || method === methods.connect) {
        if (params !== undefined && (!Array.isArray(params) || params.length !== 0)) throw new DappRequestError(-32602, 'This method takes no parameters.');
        const state = await this.connections.getProviderConnection(document.origin, networkTypes[provider]);
        if (this.document !== document) throw new DappRequestError(4001, 'The requesting document closed.');
        if (method === methods.read) return { ...envelope, result: state.address ? [state.address.address] : [] };
        if (state.address) {
          await this.connections.selectNetwork({
            origin: document.origin,
            caip2ChainId: state.address.caip2ChainId,
          });
          await this.stateUpdates;
          return { ...envelope, result: [state.address.address] };
        }
        if (!state.network?.endpoint) throw new DappRequestError(4900, 'The provider is disconnected.');
        return { ...envelope, result: await this.requestConnection(document, provider, state.network, state.accountId) };
      }
      const network = await this.connections.getProviderNetwork(document.origin, networkTypes[provider]);
      if (this.document !== document) throw new DappRequestError(4001, 'The requesting document closed.');
      const result = await this.externalRpc.request(networkTypes[provider], network, method, params);
      return { ...envelope, result };
    } catch (error) {
      if (this.document === document) {
        this.logger.debug('DappProvider:query-failed', { method, code: error instanceof CoreError ? error.code : undefined });
      }
      return { ...envelope, error: toProviderError(error) };
    }
  }

  private async requestConnection(document: DocumentConnection, provider: ProviderProtocol, network: INetwork, accountId: string | null): Promise<string[]> {
    const pending = document.requests.get(provider);
    if (pending) return pending.result;
    if (!this.options.canRequest()) throw new DappRequestError(4100, 'Open this website to connect your wallet.');
    let requestId = '';
    const result = new Promise<string[]>((resolve, reject) => {
      requestId = this.externalRequests.request({
        key: `browser:${document.origin}`,
        request: { provider: 'browser', origin: document.origin, caip2ChainId: network.caip2ChainId, accountId },
        handlers: {
          onApprove: async (data) => {
            try {
              if (!isRecord(data) || typeof data.accountId !== 'string' || typeof data.addressId !== 'string')
                throw new DappRequestError(-32602, 'Select an account and address.');
              const address = await this.connections.approveConnection({
                origin: document.origin,
                caip2ChainId: network.caip2ChainId,
                accountId: data.accountId,
                addressId: data.addressId,
              });
              await this.stateUpdates;
              resolve([address.address]);
            } catch (error) {
              reject(error);
              throw error;
            }
          },
          onReject: reject,
        },
      });
    });
    document.requests.set(provider, { requestId, result });
    try {
      return await result;
    } finally {
      document.requests.delete(provider);
    }
  }
}

export class DappProviderService {
  private readonly providers = new Set<DappProvider>();
  private readonly connectionChanges: Subscription;

  constructor(
    private readonly networks: Pick<NetworkService, 'getDefaultNetwork'>,
    private readonly externalRpc: ExternalRpcService,
    private readonly logger: Logger,
    private readonly connections: Connections,
    private readonly externalRequests: ExternalRequestsService,
    eventBus: EventBus<CoreEventMap>,
  ) {
    this.connectionChanges = eventBus.on('site-connection/changed', (change) => {
      for (const provider of this.providers) void provider.refreshState(change);
    });
  }

  createProvider(options: ProviderOptions): DappProvider {
    const provider = new DappProvider(
      this.getDefaultNetworks(),
      this.externalRpc,
      this.logger,
      () => this.providers.delete(provider),
      this.connections,
      this.externalRequests,
      options,
    );
    this.providers.add(provider);
    return provider;
  }

  stop(): void {
    this.connectionChanges.unsubscribe();
    for (const provider of this.providers) provider.close();
  }

  private async getDefaultNetworks(): Promise<DefaultNetworks> {
    try {
      const [ethereum, conflux] = await Promise.all([
        this.networks.getDefaultNetwork(NetworkType.Ethereum),
        this.networks.getDefaultNetwork(NetworkType.Conflux),
      ]);
      return { ethereum, conflux };
    } catch (error) {
      this.logger.warn('DappProvider:network-resolution-failed', { error });
      return { ethereum: null, conflux: null };
    }
  }
}
