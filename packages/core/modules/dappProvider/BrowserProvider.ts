import { BROWSER_TAB_INACTIVE, CoreError } from '@core/errors';
import type { Logger } from '@core/runtime/types';
import type { SiteConnectionService } from '@core/services/connection/SiteConnectionService';
import type { INetwork, NetworkService } from '@core/services/network';
import type { NetworkType } from '@core/utils/consts';
import type { ProviderInitialState, ProviderMessage, RequestBridgeResponse } from '@venus/providers/types';
import type { ApprovalService } from '../approvals';
import type { DappRpcService } from '../dappRpc/DappRpcService';
import { invalidRequestError, methodNotFoundError, RpcRequestError } from '../dappRpc/errors';
import type { SiteApprovalInput, SiteRequestApproval } from '../dappRpc/handlers/siteApproval';
import type { CoreEventMap } from '../eventBus';
import { BrowserApprovals } from './BrowserApprovals';
import { type DocumentOpenedMessage, parseBrowserMessage, type RpcRequestMessage, rpcRequestBodySchema } from './browserMessages';

type ProviderProtocol = keyof ProviderInitialState;
type BrowserDocument = {
  id: string;
  origin: string;
  approvals: Map<NetworkType, BrowserApprovals>;
  stateUpdates: Promise<void>;
};
type MessageSender = { url: URL; isMainFrame?: boolean };
export type BrowserProviderOptions = {
  sendMessage: (message: ProviderMessage, origin: string) => void;
  canRequestApproval: () => boolean;
};
export type BrowserConnections = Pick<SiteConnectionService, 'getProviderConnection'>;

export class BrowserProvider {
  private readonly providerProtocols: readonly ProviderProtocol[];
  private document: BrowserDocument | null = null;
  private closed = false;

  constructor(
    private readonly networks: Pick<NetworkService, 'getDefaultNetwork'>,
    private readonly dappRpc: DappRpcService,
    private readonly logger: Logger,
    private readonly onClose: () => void,
    private readonly connections: BrowserConnections,
    private readonly approvals: ApprovalService,
    private readonly options: BrowserProviderOptions,
  ) {
    this.providerProtocols = Object.keys(dappRpc.browserProviders) as ProviderProtocol[];
  }

  async getInitialState(): Promise<ProviderInitialState> {
    // The origin is not verified yet, so inject default networks without accounts.
    const initialStates = await Promise.all(this.providerProtocols.map(async (provider) => [provider, await this.getInitialProviderState(provider)] as const));

    return Object.fromEntries(initialStates) as { [Provider in ProviderProtocol]: ProviderInitialState[Provider] };
  }

  handleNavigation(origin: string): void {
    if (this.document?.origin !== origin) this.closeDocument();
  }

  async handleMessage(value: unknown, { url, isMainFrame }: MessageSender): Promise<ProviderMessage | undefined> {
    if (this.closed || isMainFrame !== true) return;
    const { protocol, origin } = url;
    if (protocol !== 'https:' && protocol !== 'http:') return;
    const message = parseBrowserMessage(value);
    if (!message || message.origin !== origin) return;

    switch (message.type) {
      case 'bim-wallet:document-opened':
        await this.openDocument(message);
        return;
      case 'bim-wallet:request': {
        const document = this.document;
        if (!document || document.id !== message.documentId || document.origin !== origin) return;
        const response = await this.handleRpcRequest(document, message.provider, message.request);
        if (this.document === document) return { type: 'bim-wallet:response', documentId: document.id, provider: message.provider, response };
      }
    }
  }

  closeDocument(): void {
    const document = this.document;
    this.document = null;
    document?.approvals.forEach((approvals) => {
      approvals.close();
    });
  }

  handleConnectionChange(change: CoreEventMap['site-connection/changed']): Promise<void> {
    const document = this.document;
    if (!document || (change.origin && change.origin !== document.origin)) return Promise.resolve();

    if (change.disconnected || change.accountChanged) {
      document.approvals.forEach((approvals) => {
        approvals.close();
      });
      document.approvals.clear();
    } else if (change.networkChanged || change.addressChanged) {
      document.approvals.get(change.network.networkType)?.close();
      document.approvals.delete(change.network.networkType);
    }

    return this.queueStateNotification(document);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.closeDocument();
    this.onClose();
  }

  private async getInitialProviderState(provider: ProviderProtocol): Promise<ProviderInitialState[ProviderProtocol]> {
    let network: INetwork | null = null;
    try {
      network = await this.networks.getDefaultNetwork(this.dappRpc.browserProviders[provider].networkType);
    } catch (error) {
      this.logger.warn('DappProvider:network-resolution-failed', { provider, error });
    }

    if (!network) return { connected: false, chainId: null, accounts: [] };

    return { connected: true, chainId: network.chainId, accounts: [] };
  }

  private queueStateNotification(document: BrowserDocument): Promise<void> {
    document.stateUpdates = document.stateUpdates.then(async () => {
      if (this.document !== document) return;

      await Promise.all(this.providerProtocols.map((provider) => this.notifyProvider(document, provider)));
    });

    return document.stateUpdates;
  }

  private async notifyProvider(document: BrowserDocument, provider: ProviderProtocol): Promise<void> {
    try {
      const { networkType } = this.dappRpc.browserProviders[provider];
      const { network, address } = await this.connections.getProviderConnection(document.origin, networkType);
      if (this.document !== document) return;

      const state: ProviderInitialState[ProviderProtocol] = network
        ? { connected: true, chainId: network.chainId, accounts: address ? [address.address] : [] }
        : { connected: false, chainId: null, accounts: [] };
      this.options.sendMessage({ type: 'bim-wallet:state', documentId: document.id, provider, state }, document.origin);
    } catch (error) {
      this.logger.warn('DappProvider:state-update-failed', { provider, error });
    }
  }

  private async openDocument({ documentId, origin }: DocumentOpenedMessage): Promise<void> {
    const current = this.document;
    if (current?.id === documentId && current.origin === origin) {
      await this.queueStateNotification(current);
      return;
    }

    this.closeDocument();
    const document: BrowserDocument = {
      id: documentId,
      origin,
      stateUpdates: Promise.resolve(),
      approvals: new Map(),
    };

    this.document = document;
    await this.queueStateNotification(document);
  }

  private async handleRpcRequest(document: BrowserDocument, provider: ProviderProtocol, request: RpcRequestMessage['request']): Promise<RequestBridgeResponse> {
    const envelope = { id: request.id, jsonrpc: '2.0' } as const;
    const parsed = rpcRequestBodySchema.safeParse(request);
    if (!parsed.success) return { ...envelope, error: invalidRequestError };

    const { method, params } = parsed.data;
    const { networkType, methods, formatError } = this.dappRpc.browserProviders[provider];

    try {
      const handler = methods.get(method);
      if (!handler) throw new RpcRequestError(methodNotFoundError);

      // Bind before handler preparation so a closed connection cannot enqueue a late approval.
      const approvals = document.approvals.get(networkType) ?? new BrowserApprovals(this.approvals);
      document.approvals.set(networkType, approvals);

      const requestApproval: SiteRequestApproval = async <TResult, TData = void>(approval: SiteApprovalInput<TResult, TData>) => {
        if (this.document !== document) throw new Error('The requesting document is no longer active.');
        if (!this.options.canRequestApproval()) throw new CoreError({ code: BROWSER_TAB_INACTIVE, message: 'The tab is not active' });

        return approvals.request(approval);
      };

      const result = await handler(params, { origin: document.origin, metadata: { name: document.origin, url: document.origin } }, requestApproval);
      await document.stateUpdates;
      return { ...envelope, result };
    } catch (error) {
      if (this.document === document) this.logger.debug('DappProvider:request-failed', { provider, method });
      return { ...envelope, error: formatError(error) };
    }
  }
}
