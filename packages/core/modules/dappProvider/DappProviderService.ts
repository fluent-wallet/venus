import type { Logger } from '@core/runtime/types';
import type { NetworkService } from '@core/services/network';
import type { ApprovalService } from '../approvals';
import type { DappRpcService } from '../dappRpc/DappRpcService';
import type { CoreEventMap, EventBus, Subscription } from '../eventBus';
import { type BrowserConnections, BrowserProvider, type BrowserProviderOptions } from './BrowserProvider';

export class DappProviderService {
  private readonly providers = new Set<BrowserProvider>();
  private readonly connectionChanges: Subscription;

  constructor(
    private readonly networks: Pick<NetworkService, 'getDefaultNetwork'>,
    private readonly dappRpc: DappRpcService,
    private readonly logger: Logger,
    private readonly connections: BrowserConnections,
    private readonly approvals: ApprovalService,
    eventBus: EventBus<CoreEventMap>,
  ) {
    this.connectionChanges = eventBus.on('site-connection/changed', (change) => {
      for (const provider of this.providers) void provider.handleConnectionChange(change);
    });
  }

  createProvider(options: BrowserProviderOptions): BrowserProvider {
    const provider = new BrowserProvider(
      this.networks,
      this.dappRpc,
      this.logger,
      () => this.providers.delete(provider),
      this.connections,
      this.approvals,
      options,
    );
    this.providers.add(provider);
    return provider;
  }

  stop(): void {
    this.connectionChanges.unsubscribe();
    for (const provider of this.providers) provider.close();
  }
}
