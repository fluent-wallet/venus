import { CHAIN_PROVIDER_NOT_FOUND, CoreError, EXTERNAL_RPC_INVALID_PARAMS, EXTERNAL_RPC_METHOD_NOT_FOUND } from '@core/errors';
import { NodeRpcError } from '@core/rpc/NodeRpcError';
import type { Logger } from '@core/runtime/types';
import type { INetwork, NetworkService } from '@core/services/network';
import type { JsonRpcError } from '@core/types/rpc';
import { NetworkType } from '@core/utils/consts';
import type Client from '@reown/walletkit';
import { getChainsFromNamespaces, isValidNamespacesRequest } from '@walletconnect/utils';
import type { ExternalRpcService } from '../externalRpc/ExternalRpcService';

type SessionQuery = { topic: string; id: number; chainId: string; method: string; params?: unknown };
type SessionResponse = Parameters<Client['respondSessionRequest']>[0]['response'];
type SessionResponseError = Extract<SessionResponse, { error: unknown }>['error'];
type SessionNetworks = Map<string, Promise<INetwork | null>>;
type ActiveSession = ReturnType<Client['getActiveSessions']>[string];

function getSessionQueryError(session: ActiveSession | undefined, { chainId, method }: SessionQuery): Pick<JsonRpcError, 'code' | 'message'> | undefined {
  if (!/^eip155:(?:0|[1-9][0-9]*)$/.test(chainId) || !session?.namespaces || !getChainsFromNamespaces(session.namespaces).includes(chainId)) {
    return { code: 4902, message: 'Chain is unavailable in this session.' };
  }
  if (!isValidNamespacesRequest(session.namespaces, chainId, method)) return { code: 4200, message: 'Unsupported method in this session.' };
}

function toSessionResponseError(error: unknown): SessionResponseError {
  if (error instanceof NodeRpcError) return error.rpcError as SessionResponseError;
  if (error instanceof CoreError) {
    switch (error.code) {
      case EXTERNAL_RPC_METHOD_NOT_FOUND:
        return { code: 4200, message: error.message };
      case EXTERNAL_RPC_INVALID_PARAMS:
        return { code: -32602, message: error.message };
      case CHAIN_PROVIDER_NOT_FOUND:
        return { code: 4902, message: error.message };
    }
  }
  return { code: -32603, message: 'JSON-RPC query failed.' };
}

export class WalletConnectQueries {
  private readonly networksByTopic = new Map<string, SessionNetworks>();

  constructor(
    private readonly networks: Pick<NetworkService, 'getNetworkByChain'>,
    private readonly externalRpc: ExternalRpcService,
    private readonly logger: Logger,
  ) {}

  supportsMethod(method: string): boolean {
    return this.externalRpc.supports(NetworkType.Ethereum, method);
  }

  tryHandle(client: Client, query: SessionQuery): boolean {
    if (!this.supportsMethod(query.method)) return false;

    void this.respond(client, query);
    return true;
  }

  private async respond(client: Client, query: SessionQuery): Promise<void> {
    const { topic, id } = query;
    const envelope = { jsonrpc: '2.0', id } as const;
    try {
      const sessionError = getSessionQueryError(client.getActiveSessions()[topic], query);
      if (sessionError) {
        await client.respondSessionRequest({ topic, response: { ...envelope, error: sessionError } });
        return;
      }

      const sessionNetworks = this.networksByTopic.get(topic) ?? new Map();
      this.networksByTopic.set(topic, sessionNetworks);
      const response = await this.query(client, query, sessionNetworks);
      if (!response || this.networksByTopic.get(topic) !== sessionNetworks) return;

      const session = client.getActiveSessions()[topic];
      if (!session) return;
      const updatedError = getSessionQueryError(session, query);
      await client.respondSessionRequest({ topic, response: updatedError ? { ...envelope, error: updatedError } : response });
    } catch (error) {
      this.logger.warn('WalletConnectQueries:response-failed', { topic, id, error });
    }
  }

  closeSession(topic: string): void {
    this.networksByTopic.delete(topic);
  }

  stop(): void {
    this.networksByTopic.clear();
  }

  private async query(client: Client, query: SessionQuery, sessionNetworks: SessionNetworks): Promise<SessionResponse | undefined> {
    const { topic, id, chainId, method, params } = query;
    const envelope = { jsonrpc: '2.0', id } as const;
    try {
      const network = await this.getNetwork(sessionNetworks, query);
      if (this.networksByTopic.get(topic) !== sessionNetworks) return;
      const session = client.getActiveSessions()[topic];
      if (!session) return;
      const sessionError = getSessionQueryError(session, query);
      if (sessionError) return { ...envelope, error: sessionError };

      const result = await this.externalRpc.request(NetworkType.Ethereum, network, method, params);
      return { ...envelope, result };
    } catch (error) {
      if (this.networksByTopic.get(topic) !== sessionNetworks) return;
      this.logger.debug('WalletConnectQueries:query-failed', { topic, chainId, method, code: error instanceof CoreError ? error.code : undefined });
      return { ...envelope, error: toSessionResponseError(error) };
    }
  }

  private getNetwork(networks: SessionNetworks, { topic, chainId }: SessionQuery): Promise<INetwork | null> {
    const existing = networks.get(chainId);
    if (existing) return existing;

    const networkChainId = `0x${BigInt(chainId.slice('eip155:'.length)).toString(16)}`;
    const resolution = this.networks.getNetworkByChain(NetworkType.Ethereum, networkChainId);
    networks.set(chainId, resolution);
    void resolution.then(
      (network) => {
        if (network) this.logger.debug('WalletConnectQueries:network-resolved', { topic, network });
        else networks.delete(chainId);
      },
      () => networks.delete(chainId),
    );
    return resolution;
  }
}
