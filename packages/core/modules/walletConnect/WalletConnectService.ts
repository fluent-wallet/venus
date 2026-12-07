import {
  APPROVAL_CANCELED,
  CoreError,
  DAPP_ACCOUNT_UNAUTHORIZED,
  WC_DISCONNECT_FAILED,
  WC_PAIR_FAILED,
  WC_PAIR_URI_VERSION_NOT_SUPPORTED,
  WC_PAIRING_ALREADY_EXISTS,
} from '@core/errors';
import type { CoreEventMap, EventBus, Subscription } from '@core/modules/eventBus';
import type { Logger } from '@core/runtime/types';
import type { AccountService, NetworkService } from '@core/services';
import type { AccountPermissionService } from '@core/services/connection/AccountPermissionService';
import { NetworkType } from '@core/types';
import type Client from '@reown/walletkit';
import type { WalletKitTypes } from '@reown/walletkit';
import { buildApprovedNamespaces, getChainsFromNamespaces, getSdkError, parseUri } from '@walletconnect/utils';
import type { ApprovalService } from '../approvals';
import type { DappRpcService } from '../dappRpc/DappRpcService';
import { RpcRequestError } from '../dappRpc/errors';
import type { EthereumOperationApproval } from '../dappRpc/ethereum/approvals';
import type { RequestApproval, RpcHandler, RpcRequestInfo } from '../dappRpc/types';
import { getProposalNetworks, walletConnectEvents } from './proposal';
import { toWalletConnectProposalError, toWalletConnectRpcError, unrecognizedChain, unsupportedMethod } from './rpcErrors';
import type { WalletConnectProposalNetworks, WalletConnectProposalRequest, WalletConnectSession } from './types';
import type { WalletConnectProposalAccounts } from './WalletConnectProposalAccounts';

type WalletConnectRpcInfo = RpcRequestInfo & { topic: string; chainId: string };
type SessionProposal = Pick<WalletKitTypes.SessionProposal, 'id' | 'params'> & { verifyContext?: WalletKitTypes.SessionProposal['verifyContext'] };
type ProposalRecord = { approvalId?: string; result: Promise<void>; reply?: Promise<void> };
type RequestRecord = {
  topic: string;
  id: number;
  accountId?: string;
  approvalId?: string;
  result: Promise<unknown>;
  reply?: Promise<void>;
};

export type WalletConnectServiceOptions = {
  eventBus: EventBus<CoreEventMap>;
  logger: Logger;
  clientFactory: () => Promise<Client>;
  closeTransportOnStop: boolean;
  allowedEip155Chains?: string[];
  approvals: ApprovalService;
  accountService: Pick<AccountService, 'getCurrentAccount' | 'getAccountById'>;
  networkService: Pick<NetworkService, 'getAllNetworks' | 'getNetworkByCaip2ChainId'>;
  proposalAccounts: WalletConnectProposalAccounts;
  permissions: Pick<AccountPermissionService, 'getApprovedAddresses' | 'getConnectionKeys' | 'grant' | 'revoke'>;
  dappRpc: Pick<DappRpcService, 'createMethods'>;
};

const requestKey = (topic: string, id: number) => `${topic}:${id}`;
const permissionKey = (topic: string) => `wc:${topic}`;

export class WalletConnectService {
  private readonly methods: ReadonlyMap<string, RpcHandler<WalletConnectRpcInfo>>;
  private readonly proposals = new Map<number, ProposalRecord>();
  // Keep completed operations until the SDK accepts their response.
  private readonly requests = new Map<string, RequestRecord>();
  private client: Client | null = null;
  private started = false;
  private startInFlight: Promise<void> | null = null;
  private accountSubscription?: Subscription;

  constructor(private readonly options: WalletConnectServiceOptions) {
    this.methods = options.dappRpc.createMethods<WalletConnectRpcInfo>(
      NetworkType.Ethereum,
      (info) => this.getRequestNetwork(info),
      (info, address) => this.getAuthorizedRequestAccount(info, address),
    );
  }

  private readonly onSessionProposal = (proposal: WalletKitTypes.SessionProposal) => {
    this.handleSessionProposal(proposal);
  };

  private readonly onSessionRequest = (request: WalletKitTypes.SessionRequest) => {
    this.handleSessionRequest(request);
  };

  private readonly onSessionDelete = ({ topic }: WalletKitTypes.SessionDelete) => {
    void this.closeSession(topic, 'session_delete').catch((error) => this.options.logger.warn('WalletConnectService:session-delete-failed', { error }));
  };

  private readonly onProposalExpire = ({ id }: { id: number }) => {
    const pending = this.proposals.get(id);
    this.proposals.delete(id);
    if (pending?.approvalId) this.options.approvals.cancel({ approvalIds: [pending.approvalId], reason: 'expired' });
  };

  private readonly onSessionRequestExpire = ({ id }: { id: number }) => {
    const approvalIds: string[] = [];
    for (const [key, pending] of this.requests) {
      if (pending.id !== id) continue;
      this.requests.delete(key);
      if (pending.approvalId) approvalIds.push(pending.approvalId);
    }
    this.options.approvals.cancel({ approvalIds, reason: 'expired' });
  };

  async start(): Promise<void> {
    if (this.started) {
      this.replayPending();
      return;
    }
    if (this.startInFlight) return this.startInFlight;

    const run = (async () => {
      const client = await this.options.clientFactory();
      this.client = client;
      this.subscribe(client);
      this.accountSubscription = this.options.eventBus.on('account/removed', ({ accountIds, connectionKeys }) => {
        void this.updateSessionAccounts(connectionKeys, accountIds).catch((error) =>
          this.options.logger.warn('WalletConnectService:account-removal-failed', { error }),
        );
      });
      this.started = true;
      this.replayPending();
      this.publish('init');
    })();
    this.startInFlight = run;

    try {
      await run;
    } catch (error) {
      await this.stopClient();
      throw error;
    } finally {
      this.startInFlight = null;
    }
  }

  async stop(): Promise<void> {
    try {
      await this.startInFlight;
    } catch {
      // A failed start still needs normal cleanup.
    }
    await this.stopClient();
  }

  async getSessions({ addressId }: { addressId?: string } = {}): Promise<WalletConnectSession[]> {
    const sessions = Object.values(this.client?.getActiveSessions() ?? {});
    const connections = new Set(await this.options.permissions.getConnectionKeys({ addressId }));
    return sessions
      .filter((session) => connections.has(permissionKey(session.topic)))
      .map((session) => {
        const metadata = session.peer.metadata;
        return { topic: session.topic, name: metadata.name, url: metadata.url, icon: metadata.icons[0] ?? null };
      })
      .sort((a, b) => a.topic.localeCompare(b.topic));
  }

  getProposalAccounts(networks: WalletConnectProposalNetworks) {
    return this.options.proposalAccounts.getProposalAccounts(networks);
  }

  async pair(uri: string): Promise<void> {
    if (typeof uri !== 'string' || !uri.startsWith('wc:')) throw new CoreError({ code: WC_PAIR_FAILED, message: 'WalletConnect URI must start with wc:.' });
    await this.start();
    const client = this.client;
    if (!client) throw new CoreError({ code: WC_PAIR_FAILED, message: 'WalletConnect client is not available.' });

    try {
      if (parseUri(uri).version === 1) throw new CoreError({ code: WC_PAIR_URI_VERSION_NOT_SUPPORTED, message: 'WalletConnect v1 is not supported.' });
      await client.pair({ uri, activatePairing: true });
    } catch (error) {
      if (error instanceof CoreError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new CoreError({
        code: message.includes('Pairing already exists') ? WC_PAIRING_ALREADY_EXISTS : WC_PAIR_FAILED,
        message: 'WalletConnect pair failed.',
        cause: error,
      });
    }
  }

  async disconnect(topic: string): Promise<void> {
    try {
      const client = this.client;
      if (client?.getActiveSessions()[topic]) await client.disconnectSession({ topic, reason: getSdkError('USER_DISCONNECTED') });
    } catch (error) {
      throw new CoreError({ code: WC_DISCONNECT_FAILED, message: 'WalletConnect disconnect failed.', cause: error });
    } finally {
      await this.closeSession(topic);
    }
  }

  async disconnectAll(): Promise<void> {
    const topics = Object.keys(this.client?.getActiveSessions() ?? {});
    const results = await Promise.allSettled(topics.map((topic) => this.disconnect(topic)));
    for (const result of results) {
      if (result.status === 'rejected') this.options.logger.warn('WalletConnectService:disconnect-failed', { error: result.reason });
    }
    this.cancelRequests();
  }

  async revokeAccountPermissions(accountIds: string[]): Promise<void> {
    const connections = (await this.options.permissions.getConnectionKeys({ accountIds })).filter((key) => key.startsWith('wc:'));
    for (const key of connections) await this.options.permissions.revoke(key, accountIds);
    await this.updateSessionAccounts(connections, accountIds);
  }

  private async updateSessionAccounts(connectionKeys: string[], accountIds: string[]): Promise<void> {
    const client = this.client;
    if (!client) return;
    const removed = new Set(accountIds);
    const affected = new Set(connectionKeys);
    for (const session of Object.values(client.getActiveSessions())) {
      if (!affected.has(permissionKey(session.topic))) continue;
      const remaining = await this.options.permissions.getApprovedAddresses(permissionKey(session.topic));

      const approvalIds = [...this.requests.values()]
        .filter((request) => request.topic === session.topic && request.accountId && removed.has(request.accountId))
        .flatMap((request) => (request.approvalId ? [request.approvalId] : []));
      this.options.approvals.cancel({ approvalIds });

      if (!remaining.length) {
        try {
          await this.disconnect(session.topic);
        } catch (error) {
          this.options.logger.warn('WalletConnectService:removed-account-disconnect-failed', { error });
        }
        continue;
      }

      const allowed = new Set(remaining.map((address) => `${address.caip2ChainId}:${address.address}`.toLowerCase()));
      const namespaces = Object.fromEntries(
        Object.entries(session.namespaces).map(([key, value]) => [
          key,
          { ...value, accounts: value.accounts.filter((account) => allowed.has(account.toLowerCase())) },
        ]),
      );
      try {
        await client.updateSession({ topic: session.topic, namespaces });
        for (const chainId of getChainsFromNamespaces(namespaces)) {
          const namespace = Object.values(namespaces).find(
            (value) => value.events.includes('accountsChanged') && value.accounts.some((account) => account.startsWith(`${chainId}:`)),
          );
          if (!namespace) continue;
          await client.emitSessionEvent({
            topic: session.topic,
            chainId,
            event: {
              name: 'accountsChanged',
              data: namespace.accounts.filter((account) => account.startsWith(`${chainId}:`)).map((account) => account.slice(chainId.length + 1)),
            },
          });
        }
      } catch (error) {
        this.options.logger.warn('WalletConnectService:account-update-failed', { error });
      }
      this.publish('update', session.topic);
    }
  }

  private async processProposal(client: Client, proposal: SessionProposal, pending: ProposalRecord): Promise<void> {
    const networks = getProposalNetworks(proposal, await this.getSupportedChains(), [...this.methods.keys()]);
    if ('reason' in networks) throw networks.reason;
    const account = await this.options.accountService.getCurrentAccount();
    if (this.proposals.get(proposal.id) !== pending) return;

    const approval = this.options.approvals.request({
      request: {
        provider: 'wallet-connect',
        type: 'proposal',
        origin: proposal.verifyContext?.verified?.origin ?? proposal.params.proposer.metadata.url,
        metadata: proposal.params.proposer.metadata,
        ...networks,
        accountId: account?.id ?? null,
      } satisfies WalletConnectProposalRequest,
      onApprove: async (data) => {
        const prepared = await this.options.proposalAccounts.prepareAccounts(data, networks);
        const namespaces = buildApprovedNamespaces({
          proposal: proposal.params,
          supportedNamespaces: {
            eip155: {
              chains: prepared.chains,
              accounts: prepared.addresses.map((address) => `${address.caip2ChainId}:${address.address}`),
              methods: [...this.methods.keys()],
              events: walletConnectEvents,
            },
          },
        });
        const allowed = new Set(Object.values(namespaces).flatMap((namespace) => namespace.accounts.map((account) => account.toLowerCase())));
        const approved = prepared.addresses.filter((address) => allowed.has(`${address.caip2ChainId}:${address.address}`.toLowerCase()));
        const session = await client.approveSession({ id: proposal.id, namespaces });
        try {
          await this.options.permissions.grant(permissionKey(session.topic), approved, NetworkType.Ethereum);
        } catch (error) {
          try {
            await client.disconnectSession({ topic: session.topic, reason: getSdkError('USER_DISCONNECTED') });
          } catch (disconnectError) {
            this.options.logger.warn('WalletConnectService:approval-cleanup-failed', { error: disconnectError });
          }
          throw error;
        }
        this.publish('approve', session.topic);
      },
    });
    pending.approvalId = approval.approvalId;
    await approval.result;
  }

  private handleSessionProposal(proposal: SessionProposal): void {
    const client = this.client;
    if (!this.started || !client) return;
    let pending = this.proposals.get(proposal.id);
    if (!pending) {
      const { promise: result, resolve, reject } = Promise.withResolvers<void>();
      pending = { result };
      this.proposals.set(proposal.id, pending);
      void this.processProposal(client, proposal, pending).then(resolve, reject);
    }
    this.handleProposalResult(client, proposal.id, pending);
  }

  private handleProposalResult(client: Client, id: number, pending: ProposalRecord): void {
    if (pending.reply) return;
    pending.reply = (async () => {
      try {
        await pending.result;
        if (this.proposals.get(id) === pending) this.proposals.delete(id);
      } catch (error) {
        if (this.proposals.get(id) !== pending || this.client !== client) return;

        // The SDK removes an approved proposal before local permissions are saved.
        if (!Object.values(client.getPendingSessionProposals()).some((proposal) => proposal.id === id)) {
          this.proposals.delete(id);
          return;
        }

        try {
          await client.rejectSession({ id, reason: toWalletConnectProposalError(error) });
          this.proposals.delete(id);
        } catch (replyError) {
          this.options.logger.warn('WalletConnectService:proposal-reply-failed', { error: replyError });
        }
      }
    })().finally(() => {
      pending.reply = undefined;
    });
  }

  private handleSessionRequest(request: WalletKitTypes.SessionRequest): void {
    const client = this.client;
    if (!this.started || !client) return;
    const {
      topic,
      id,
      params: { chainId, request: rpc },
    } = request;
    const key = requestKey(topic, id);
    let pending = this.requests.get(key);
    if (!pending) {
      const session = client.getActiveSessions()[topic];
      if (!session) return;
      const info: WalletConnectRpcInfo = {
        origin: request.verifyContext?.verified?.origin ?? session.peer.metadata.url,
        metadata: session.peer.metadata,
        topic,
        chainId,
      };
      const { promise: result, resolve, reject } = Promise.withResolvers<unknown>();
      pending = { topic, id, result };
      this.requests.set(key, pending);
      void this.executeRequest(rpc, info, pending).then(resolve, reject);
    }
    this.replyToRequest(client, key, pending);
  }

  private async executeRequest(rpc: WalletKitTypes.SessionRequest['params']['request'], info: WalletConnectRpcInfo, pending: RequestRecord): Promise<unknown> {
    const handler = this.methods.get(rpc.method);
    if (!handler) throw new RpcRequestError(unsupportedMethod);

    const key = requestKey(pending.topic, pending.id);
    const requestApproval: RequestApproval = (input) => {
      if (this.requests.get(key) !== pending) {
        throw new CoreError({ code: APPROVAL_CANCELED, message: 'Approval canceled.', context: { reason: 'source-closed' } });
      }

      const operation = input.request as EthereumOperationApproval;
      pending.accountId = operation.account.id;

      const approval = this.options.approvals.request(input);
      pending.approvalId = approval.approvalId;
      return approval.result;
    };

    return handler(rpc.params, info, requestApproval);
  }

  private replyToRequest(client: Client, key: string, pending: RequestRecord): void {
    if (pending.reply) return;
    pending.reply = (async () => {
      const response = await pending.result.then(
        (result) => ({ id: pending.id, jsonrpc: '2.0' as const, result }),
        (error) => ({ id: pending.id, jsonrpc: '2.0' as const, error: toWalletConnectRpcError(error) }),
      );
      if (this.requests.get(key) !== pending || this.client !== client) return;
      try {
        await client.respondSessionRequest({ topic: pending.topic, response });
        this.requests.delete(key);
      } catch (error) {
        this.options.logger.warn('WalletConnectService:request-reply-failed', { error });
      }
    })().finally(() => {
      pending.reply = undefined;
    });
  }

  private async getRequestNetwork({ chainId }: WalletConnectRpcInfo) {
    const network = await this.options.networkService.getNetworkByCaip2ChainId(chainId);
    if (!network || network.networkType !== NetworkType.Ethereum) throw new RpcRequestError(unrecognizedChain);
    return network;
  }

  private async getAuthorizedRequestAccount(info: WalletConnectRpcInfo, requestedAddress: string) {
    const approved = await this.options.permissions.getApprovedAddresses(permissionKey(info.topic));
    const address = approved.find((address) => address.caip2ChainId === info.chainId && address.address.toLowerCase() === requestedAddress.toLowerCase());
    const account = address ? await this.options.accountService.getAccountById(address.accountId) : null;
    if (!address || !account) throw new CoreError({ code: DAPP_ACCOUNT_UNAUTHORIZED, message: 'The requested account is not authorized for this session.' });
    const session = this.client?.getActiveSessions()[info.topic];
    const accountId = `${info.chainId}:${requestedAddress}`.toLowerCase();
    if (!session || !Object.values(session.namespaces).some((namespace) => namespace.accounts.some((account) => account.toLowerCase() === accountId))) {
      throw new CoreError({ code: DAPP_ACCOUNT_UNAUTHORIZED, message: 'The requested account is not authorized for this session.' });
    }
    return { account, address, network: await this.getRequestNetwork(info) };
  }

  private async getSupportedChains(): Promise<string[]> {
    const networks = await this.options.networkService.getAllNetworks();
    const chains = networks.filter((network) => network.networkType === NetworkType.Ethereum).map((network) => network.caip2ChainId);
    const allowed = this.options.allowedEip155Chains;
    return allowed?.length ? chains.filter((chain) => allowed.includes(chain)) : chains;
  }

  private replayPending(): void {
    const client = this.client;
    if (!client) return;
    // Stored proposals are params; SDK events wrap them in an envelope.
    for (const proposal of Object.values(client.getPendingSessionProposals())) {
      this.handleSessionProposal({ id: proposal.id, params: proposal });
    }
    for (const request of client.getPendingSessionRequests()) {
      this.handleSessionRequest(request);
    }
  }

  private cancelRequests(topic?: string): void {
    const approvalIds: string[] = [];
    for (const [key, pending] of this.requests) {
      if (topic && pending.topic !== topic) continue;
      if (pending.approvalId) approvalIds.push(pending.approvalId);
      this.requests.delete(key);
    }
    if (!topic) {
      for (const pending of this.proposals.values()) if (pending.approvalId) approvalIds.push(pending.approvalId);
      this.proposals.clear();
    }
    this.options.approvals.cancel({ approvalIds });
  }

  private async closeSession(topic: string, reason: 'disconnect' | 'session_delete' = 'disconnect'): Promise<void> {
    this.cancelRequests(topic);
    await this.options.permissions.revoke(permissionKey(topic));
    this.publish(reason, topic);
  }

  private publish(reason: CoreEventMap['wallet-connect/sessions-changed']['reason'], topic?: string): void {
    this.options.eventBus.emit('wallet-connect/sessions-changed', topic ? { reason, topic } : { reason });
  }

  private subscribe(client: Client): void {
    client.on('session_proposal', this.onSessionProposal);
    client.on('session_request', this.onSessionRequest);
    client.on('session_delete', this.onSessionDelete);
    client.on('proposal_expire', this.onProposalExpire);
    client.on('session_request_expire', this.onSessionRequestExpire);
  }

  private async stopClient(): Promise<void> {
    this.started = false;
    this.cancelRequests();
    this.accountSubscription?.unsubscribe();
    this.accountSubscription = undefined;
    const client = this.client;
    this.client = null;
    if (!client) return;

    client.off('session_proposal', this.onSessionProposal);
    client.off('session_request', this.onSessionRequest);
    client.off('session_delete', this.onSessionDelete);
    client.off('proposal_expire', this.onProposalExpire);
    client.off('session_request_expire', this.onSessionRequestExpire);
    if (this.options.closeTransportOnStop) {
      try {
        await client.core.relayer.transportClose();
      } catch (error) {
        this.options.logger.warn('WalletConnectService:transport-close-failed', { error });
      }
    }
  }
}
