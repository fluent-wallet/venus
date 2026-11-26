import type { Database } from '@core/database';
import type { Network } from '@core/database/models/Network';
import { findNetworkByCaip2ChainId } from '@core/database/models/Network/find';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import type { CoreEventMap, EventBus } from '@core/modules/eventBus';
import { Networks, NetworkType } from '@core/utils/consts';
import { Q } from '@nozbe/watermelondb';
import { inject, injectable, optional } from 'inversify';
import type { INetwork, NetworkEndpointEntry } from './types';

const defaultCaip2ChainIds: Record<NetworkType, string> = {
  [NetworkType.Conflux]: Networks['Conflux Mainnet'].caip2ChainId,
  [NetworkType.Ethereum]: Networks['Ethereum Mainnet'].caip2ChainId,
};

@injectable()
export class NetworkService {
  @inject(CORE_IDENTIFIERS.DB)
  private readonly database!: Database;

  @inject(CORE_IDENTIFIERS.EVENT_BUS)
  @optional()
  private readonly eventBus?: EventBus<CoreEventMap>;

  async getAllNetworks(): Promise<INetwork[]> {
    const networks = await this.database.get<Network>(TableName.Network).query().fetch();
    return networks.map((network) => this.toInterface(network));
  }

  async getCurrentNetwork(): Promise<INetwork> {
    let selected = await this.getSelectedNetworkModel();
    if (!selected) {
      selected = await this.database.write(async () => {
        const current = await this.getSelectedNetworkModel();
        if (current) return current;

        const fallback = await this.chooseFallbackNetwork();
        await fallback.update((record) => {
          record.selected = true;
        });
        return fallback;
      });
    }

    return this.toInterface(selected);
  }

  async switchNetwork(networkId: string): Promise<void> {
    const network = await this.database.write(async () => {
      const target = await this.findNetworkOrThrow(networkId);
      if (target.selected) return null;

      const currentlySelected = await this.database.get<Network>(TableName.Network).query(Q.where('selected', true)).fetch();

      const operations = [
        ...currentlySelected.map((network) =>
          network.prepareUpdate((record) => {
            record.selected = false;
          }),
        ),
        target.prepareUpdate((record) => {
          record.selected = true;
        }),
      ];

      await this.database.batch(...operations);
      return this.toInterface(target);
    });

    if (network) this.eventBus?.emit('network/current-changed', { network });
  }

  async getDefaultNetwork(networkType: NetworkType): Promise<INetwork | null> {
    const network = await this.getNetworkByCaip2ChainId(defaultCaip2ChainIds[networkType]);
    return network?.endpoint ? network : null;
  }

  async getNetworkByCaip2ChainId(caip2ChainId: string): Promise<INetwork | null> {
    const network = await findNetworkByCaip2ChainId(this.database, caip2ChainId);
    return network ? this.toInterface(network) : null;
  }

  async getNetworkByChain(networkType: NetworkType, chainId: string): Promise<INetwork | null> {
    const networks = await this.database
      .get<Network>(TableName.Network)
      .query(Q.where('network_type', networkType), Q.where('chain_identification', chainId))
      .fetch();
    return networks.length === 1 ? this.toInterface(networks[0]) : null;
  }

  private async getSelectedNetworkModel(): Promise<Network | null> {
    const networks = await this.database.get<Network>(TableName.Network).query(Q.where('selected', true)).fetch();

    return networks[0] ?? null;
  }

  private async chooseFallbackNetwork(): Promise<Network> {
    const networks = await this.database.get<Network>(TableName.Network).query().fetch();

    if (!networks.length) {
      throw new Error('No networks configured.');
    }

    const builtin = networks.find((network) => network.builtin);
    return builtin ?? networks[0];
  }

  private async findNetworkOrThrow(networkId: string): Promise<Network> {
    try {
      return await this.database.get<Network>(TableName.Network).find(networkId);
    } catch {
      throw new Error(`Network ${networkId} not found.`);
    }
  }

  async updateEndpoint(networkId: string, endpoint: string): Promise<void> {
    const network = await this.findNetworkOrThrow(networkId);
    await network.updateEndpoint(endpoint);

    const updated = this.toInterface(network);
    this.eventBus?.emit('network/endpoint-changed', { network: updated });
    if (network.selected) {
      this.eventBus?.emit('network/current-changed', { network: updated });
    }
  }

  async addEndpoint(networkId: string, entry: NetworkEndpointEntry): Promise<boolean> {
    const network = await this.findNetworkOrThrow(networkId);
    return network.addEndpoint(entry);
  }

  async removeEndpoint(networkId: string, endpoint: string): Promise<boolean> {
    const network = await this.findNetworkOrThrow(networkId);
    return network.removeEndpoint(endpoint);
  }

  private toInterface(network: Network): INetwork {
    return {
      id: network.id,
      name: network.name,
      endpoint: network.endpoint,
      endpointsList: network.endpointsList,
      netId: network.netId,
      chainId: network.chainId,
      caip2ChainId: network.caip2ChainId,
      gasBuffer: network.gasBuffer,
      networkType: network.networkType,
      chainType: network.chainType,
      icon: network.icon,
      scanUrl: network.scanUrl,
      selected: network.selected,
      builtin: network.builtin,
    };
  }
}
