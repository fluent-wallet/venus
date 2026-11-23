import { CHAIN_PROVIDER_NOT_FOUND, CoreError, EXTERNAL_RPC_INVALID_PARAMS, EXTERNAL_RPC_METHOD_NOT_FOUND } from '@core/errors';
import { NodeRpcError } from '@core/rpc/NodeRpcError';
import type { Logger } from '@core/runtime/types';
import type { INetwork, NetworkService } from '@core/services/network';
import type { JsonRpcError, JsonRpcRequest } from '@core/types/rpc';
import { NetworkType } from '@core/utils/consts';
import type { ProviderInitialState, ProviderMessage, RequestBridgeResponse } from '@venus/providers/types';
import type { ExternalRpcService } from '../externalRpc/ExternalRpcService';

type ProviderProtocol = keyof ProviderInitialState;
type DefaultNetworks = Record<ProviderProtocol, INetwork | null>;

type DocumentConnection = { id: string; origin: string };
type MessageSender = { url: URL; isMainFrame?: boolean };

const networkTypes = { ethereum: NetworkType.Ethereum, conflux: NetworkType.Conflux };

function toInitialState(network: INetwork | null): ProviderInitialState[ProviderProtocol] {
  if (!network) return { connected: false, chainId: null, accounts: [] };
  return { connected: true, chainId: network.chainId, accounts: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toProviderError(error: unknown): JsonRpcError {
  if (error instanceof NodeRpcError) return error.rpcError;
  if (error instanceof CoreError) {
    switch (error.code) {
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

  constructor(
    private readonly networks: Promise<DefaultNetworks>,
    private readonly externalRpc: ExternalRpcService,
    private readonly logger: Logger,
    private readonly onClose: () => void,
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
      if (!matchesDocument) this.document = { id: documentId, origin };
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
    this.document = null;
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
    const network = (await this.networks)[provider];
    try {
      const result = await this.externalRpc.request(networkTypes[provider], network, method, params);
      return { ...envelope, result };
    } catch (error) {
      if (this.document === document) {
        this.logger.debug('DappProvider:query-failed', { network, method, code: error instanceof CoreError ? error.code : undefined });
      }
      return { ...envelope, error: toProviderError(error) };
    }
  }
}

export class DappProviderService {
  private readonly providers = new Set<DappProvider>();

  constructor(
    private readonly networks: Pick<NetworkService, 'getDefaultNetwork'>,
    private readonly externalRpc: ExternalRpcService,
    private readonly logger: Logger,
  ) {}

  createProvider(): DappProvider {
    const provider = new DappProvider(this.getDefaultNetworks(), this.externalRpc, this.logger, () => this.providers.delete(provider));
    this.providers.add(provider);
    return provider;
  }

  stop(): void {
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
