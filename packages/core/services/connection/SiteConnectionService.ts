import { ChainRegistry } from '@core/chains';
import type { Database } from '@core/database';
import type { Account } from '@core/database/models/Account';
import type { Address } from '@core/database/models/Address';
import type { SiteAccountPermission } from '@core/database/models/SiteAccountPermission';
import type { SiteChainPermission } from '@core/database/models/SiteChainPermission';
import type { SiteConnection } from '@core/database/models/SiteConnection';
import type { SiteNetwork } from '@core/database/models/SiteNetwork';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import type { CoreEventMap, EventBus } from '@core/modules/eventBus';
import type { IChainProvider } from '@core/types';
import type { NetworkType } from '@core/utils/consts';
import { type Model, Q } from '@nozbe/watermelondb';
import { inject, injectable, optional } from 'inversify';
import type { IAddress } from '../address';
import { type INetwork, NetworkService } from '../network';

export type SiteProviderConnection = { accountId: string | null; network: INetwork | null; address: IAddress | null };
type AccountChoice = { origin: string; caip2ChainId: string; accountId: string; addressId: string };

@injectable()
export class SiteConnectionService {
  @inject(CORE_IDENTIFIERS.DB) private readonly database!: Database;
  @inject(ChainRegistry) private readonly chains!: ChainRegistry;
  @inject(NetworkService) private readonly networks!: NetworkService;
  @inject(CORE_IDENTIFIERS.EVENT_BUS) @optional() private readonly eventBus?: EventBus<CoreEventMap>;

  /** Public RPC queries need the site's network, without loading account permissions. */
  async getProviderNetwork(origin: string, networkType: NetworkType): Promise<INetwork | null> {
    return this.database.read(async () => {
      const site = await this.findSite(origin);
      const siteNetwork = await this.findSiteNetwork(site, networkType);

      return siteNetwork ? this.networks.getNetworkByCaip2ChainId(siteNetwork.caip2ChainId) : this.networks.getDefaultNetwork(networkType);
    });
  }

  async getProviderConnection(origin: string, networkType: NetworkType): Promise<SiteProviderConnection> {
    return this.database.read(async () => {
      const site = await this.findSite(origin);
      const siteNetwork = await this.findSiteNetwork(site, networkType);
      const network = siteNetwork ? await this.networks.getNetworkByCaip2ChainId(siteNetwork.caip2ChainId) : await this.networks.getDefaultNetwork(networkType);
      const address = await this.getAuthorizedAddress(site, siteNetwork, network);

      return { accountId: site?.accountId ?? null, network, address };
    });
  }

  /** Browser controls follow a saved SiteNetwork row; this does not select another provider's chain. */
  async getDisplayedConnection(origin: string): Promise<SiteProviderConnection | null> {
    return this.database.read(async () => {
      const site = await this.findSite(origin);
      if (!site?.selectedNetworkId) return null;

      const [siteNetwork] = await this.database
        .get<SiteNetwork>(TableName.SiteNetwork)
        .query(Q.where('id', site.selectedNetworkId), Q.where('site_id', site.id))
        .fetch();

      if (!siteNetwork) return null;

      const network = await this.networks.getNetworkByCaip2ChainId(siteNetwork.caip2ChainId);
      const address = await this.getAuthorizedAddress(site, siteNetwork, network);

      return { accountId: site.accountId, network, address };
    });
  }

  /** Called only after the user approves the displayed account, address and network. */
  async approveConnection(input: AccountChoice): Promise<IAddress> {
    const result = await this.database.write(async () => {
      const access = await this.loadAccountAccess(input);

      const { site, operations } = this.prepareConnection(access.site, access.siteNetworks, {
        origin: input.origin,
        accountId: input.accountId,
        network: access.network,
        addressId: access.address.id,
      });

      if (!access.accountAllowed) {
        operations.push(
          this.database.get<SiteAccountPermission>(TableName.SiteAccountPermission).prepareCreate((record) => {
            record.siteId = site.id;
            record.accountId = input.accountId;
            record.networkType = access.network.networkType;
            record.caip2ChainId = access.network.caip2ChainId;
            record.address = access.address.address;
          }),
        );
      }

      if (!access.chainAllowed) {
        operations.push(
          this.database.get<SiteChainPermission>(TableName.SiteChainPermission).prepareCreate((record) => {
            record.siteId = site.id;
            record.caip2ChainId = access.network.caip2ChainId;
          }),
        );
      }
      if (operations.length) {
        await this.database.batch(...operations);
      }

      return { address: this.toAddress(access.address), changed: operations.length > 0 };
    });
    if (result.changed) this.eventBus?.emit('site-connection/changed', { origin: input.origin, disconnected: false });

    return result.address;
  }

  /** False leaves the connection unchanged and asks the caller to present account approval. */
  async selectAccount(input: AccountChoice): Promise<boolean> {
    const result = await this.database.write(async () => {
      const access = await this.loadAccountAccess(input);

      if (!access.accountAllowed || !access.chainAllowed) {
        return { selected: false, changed: false };
      }

      const { operations } = this.prepareConnection(access.site, access.siteNetworks, {
        origin: input.origin,
        accountId: input.accountId,
        network: access.network,
        addressId: access.address.id,
      });
      if (operations.length) {
        await this.database.batch(...operations);
      }

      return { selected: true, changed: operations.length > 0 };
    });
    if (result.changed) this.eventBus?.emit('site-connection/changed', { origin: input.origin, disconnected: false });

    return result.selected;
  }

  /** Native selection is the user's network approval; it never grants account access. */
  async selectNetwork(input: { origin: string; caip2ChainId: string }): Promise<void> {
    const changed = await this.database.write(async () => {
      const network = await this.networks.getNetworkByCaip2ChainId(input.caip2ChainId);
      if (!network?.endpoint || !this.chains.getByCaip2ChainId(input.caip2ChainId)) {
        throw new Error('The selected network is unavailable.');
      }

      const site = await this.findSite(input.origin);
      const [siteNetworks, chainAllowed] = await Promise.all([this.getSiteNetworks(site), this.isChainAllowed(site, network.caip2ChainId)]);
      const siteNetwork = siteNetworks.find((entry) => entry.networkType === network.networkType);
      let addressId = siteNetwork?.addressId ?? null;

      if (siteNetwork?.caip2ChainId !== network.caip2ChainId) {
        const address = site?.accountId ? await this.findAuthorizedAddress(site, network, siteNetwork) : undefined;
        addressId = address?.id ?? null;
      }

      const prepared = this.prepareConnection(site, siteNetworks, {
        origin: input.origin,
        accountId: site?.accountId ?? null,
        network,
        addressId,
      });

      if (!chainAllowed) {
        prepared.operations.push(
          this.database.get<SiteChainPermission>(TableName.SiteChainPermission).prepareCreate((record) => {
            record.siteId = prepared.site.id;
            record.caip2ChainId = network.caip2ChainId;
          }),
        );
      }
      if (prepared.operations.length) {
        await this.database.batch(...prepared.operations);
      }

      return prepared.operations.length > 0;
    });
    if (changed) this.eventBus?.emit('site-connection/changed', { origin: input.origin, disconnected: false });
  }

  /** Webpage revocation disconnects both protocols at this origin; history and WC are separate. */
  async disconnect(origin: string): Promise<void> {
    await this.database.write(async () => {
      const site = await this.findSite(origin);
      if (!site) return;

      const children = await Promise.all(
        [TableName.SiteNetwork, TableName.SiteAccountPermission, TableName.SiteChainPermission].map((table) =>
          this.database.get(table).query(Q.where('site_id', site.id)).fetch(),
        ),
      );

      await this.database.batch(...[...children.flat(), site].map((record) => record.prepareDestroyPermanently()));
    });
    this.eventBus?.emit('site-connection/changed', { origin, disconnected: true });
  }

  /** Called inside VaultService's writer, so deletion and permission cleanup commit together. */
  async prepareAccountRemoval(accountIds: string[]): Promise<{ operations: Model[]; origins: string[] }> {
    if (!accountIds.length) return { operations: [], origins: [] };

    const [permissions, sites] = await Promise.all([
      this.database
        .get<SiteAccountPermission>(TableName.SiteAccountPermission)
        .query(Q.where('account_id', Q.oneOf(accountIds)))
        .fetch(),
      this.database
        .get<SiteConnection>(TableName.SiteConnection)
        .query(Q.where('account_id', Q.oneOf(accountIds)))
        .fetch(),
    ]);

    const siteNetworks = sites.length
      ? await this.database
          .get<SiteNetwork>(TableName.SiteNetwork)
          .query(Q.where('site_id', Q.oneOf(sites.map((site) => site.id))))
          .fetch()
      : [];

    const operations: Model[] = [
      ...permissions.map((permission) => permission.prepareDestroyPermanently()),
      ...sites.map((site) =>
        site.prepareUpdate((record) => {
          record.accountId = null;
        }),
      ),
      ...siteNetworks
        .filter((entry) => entry.addressId)
        .map((entry) =>
          entry.prepareUpdate((record) => {
            record.addressId = null;
          }),
        ),
    ];

    return { operations, origins: sites.map((site) => site.origin) };
  }

  private async findSiteNetwork(site: SiteConnection | undefined, networkType: NetworkType): Promise<SiteNetwork | undefined> {
    if (!site) return undefined;

    const [siteNetwork] = await this.database
      .get<SiteNetwork>(TableName.SiteNetwork)
      .query(Q.where('site_id', site.id), Q.where('network_type', networkType))
      .fetch();

    return siteNetwork;
  }

  private async getAuthorizedAddress(
    site: SiteConnection | undefined,
    siteNetwork: SiteNetwork | undefined,
    network: INetwork | null,
  ): Promise<IAddress | null> {
    if (!site?.accountId || !network?.endpoint) return null;
    if (!(await this.isChainAllowed(site, network.caip2ChainId))) return null;

    const address = await this.findAuthorizedAddress(site, network, siteNetwork);

    return address ? this.toAddress(address) : null;
  }

  private async findAuthorizedAddress(site: SiteConnection, network: INetwork, siteNetwork: SiteNetwork | undefined): Promise<Address | undefined> {
    const chain = this.chains.getByCaip2ChainId(network.caip2ChainId);

    if (!chain || !site.accountId) return undefined;

    const [permissions, addresses] = await Promise.all([
      this.getAccountPermissions(site, site.accountId, network.networkType),
      this.database.get<Address>(TableName.Address).query(Q.where('account_id', site.accountId), Q.where('caip2_chain_id', network.caip2ChainId)).fetch(),
    ]);
    const allowedAddresses = addresses.filter((address) => this.isAddressAllowed(chain, address.address, permissions));

    if (siteNetwork?.caip2ChainId === network.caip2ChainId) {
      if (siteNetwork.addressId) return allowedAddresses.find((address) => address.id === siteNetwork.addressId);
    } else if (siteNetwork?.addressId) {
      const [previousAddress] = await this.database
        .get<Address>(TableName.Address)
        .query(Q.where('id', siteNetwork.addressId), Q.where('account_id', site.accountId))
        .fetch();
      const translated = previousAddress ? chain.getAddressForChain(previousAddress) : null;

      if (translated) {
        const key = chain.getAddressComparisonKey(translated);
        const matchingAddresses = allowedAddresses.filter((address) => chain.getAddressComparisonKey(address.address) === key);

        if (matchingAddresses.length === 1) return matchingAddresses[0];
      }
    }

    return allowedAddresses.length === 1 ? allowedAddresses[0] : undefined;
  }

  private async loadAccountAccess(input: AccountChoice) {
    const [account, address, network, site] = await Promise.all([
      this.database.get<Account>(TableName.Account).find(input.accountId),
      this.database.get<Address>(TableName.Address).find(input.addressId),
      this.networks.getNetworkByCaip2ChainId(input.caip2ChainId),
      this.findSite(input.origin),
    ]);
    const chain = this.chains.getByCaip2ChainId(input.caip2ChainId);

    if (
      !network?.endpoint ||
      !chain ||
      address.account.id !== account.id ||
      address.caip2ChainId !== input.caip2ChainId ||
      !chain.validateAddress(address.address)
    ) {
      throw new Error('The selected address is not available on this chain.');
    }

    const [siteNetworks, permissions, chainAllowed] = await Promise.all([
      this.getSiteNetworks(site),
      this.getAccountPermissions(site, account.id, network.networkType),
      this.isChainAllowed(site, network.caip2ChainId),
    ]);

    return { site, siteNetworks, network, address, accountAllowed: this.isAddressAllowed(chain, address.address, permissions), chainAllowed };
  }

  /** Shared writes only; callers decide whether any new permissions are granted. */
  private prepareConnection(
    site: SiteConnection | undefined,
    siteNetworks: SiteNetwork[],
    input: { origin: string; accountId: string | null; network: INetwork; addressId: string | null },
  ): { site: SiteConnection; operations: Model[] } {
    const operations: Model[] = [];

    if (!site) {
      const created = this.database.get<SiteConnection>(TableName.SiteConnection).prepareCreate((record) => {
        record.origin = input.origin;
        record.accountId = input.accountId;
        const siteNetwork = this.database.get<SiteNetwork>(TableName.SiteNetwork).prepareCreate((entry) => {
          entry.siteId = record.id;
          entry.networkType = input.network.networkType;
          entry.caip2ChainId = input.network.caip2ChainId;
          entry.addressId = input.addressId;
        });
        record.selectedNetworkId = siteNetwork.id;
        operations.push(siteNetwork);
      });
      operations.unshift(created);

      return { site: created, operations };
    }

    const accountChanged = site.accountId !== input.accountId;
    const storedNetwork = siteNetworks.find((entry) => entry.networkType === input.network.networkType);
    const setNetwork = (entry: SiteNetwork) => {
      entry.siteId = site.id;
      entry.networkType = input.network.networkType;
      entry.caip2ChainId = input.network.caip2ChainId;
      entry.addressId = input.addressId;
    };
    const siteNetwork = storedNetwork ?? this.database.get<SiteNetwork>(TableName.SiteNetwork).prepareCreate(setNetwork);

    if (!storedNetwork) {
      operations.push(siteNetwork);
    } else if (storedNetwork.caip2ChainId !== input.network.caip2ChainId || storedNetwork.addressId !== input.addressId) {
      operations.push(storedNetwork.prepareUpdate(setNetwork));
    }

    if (accountChanged || site.selectedNetworkId !== siteNetwork.id) {
      operations.push(
        site.prepareUpdate((record) => {
          record.accountId = input.accountId;
          record.selectedNetworkId = siteNetwork.id;
        }),
      );
    }

    if (accountChanged) {
      siteNetworks.forEach((entry) => {
        if (entry !== siteNetwork && entry.addressId) {
          operations.push(
            entry.prepareUpdate((record) => {
              record.addressId = null;
            }),
          );
        }
      });
    }

    return { site, operations };
  }

  private async getSiteNetworks(site: SiteConnection | undefined): Promise<SiteNetwork[]> {
    if (!site) return [];

    return this.database.get<SiteNetwork>(TableName.SiteNetwork).query(Q.where('site_id', site.id)).fetch();
  }

  private async getAccountPermissions(site: SiteConnection | undefined, accountId: string, networkType: NetworkType): Promise<SiteAccountPermission[]> {
    if (!site) return [];

    return this.database
      .get<SiteAccountPermission>(TableName.SiteAccountPermission)
      .query(Q.where('site_id', site.id), Q.where('account_id', accountId), Q.where('network_type', networkType))
      .fetch();
  }

  private async isChainAllowed(site: SiteConnection | undefined, caip2ChainId: string): Promise<boolean> {
    if (!site) return false;

    const count = await this.database
      .get<SiteChainPermission>(TableName.SiteChainPermission)
      .query(Q.where('site_id', site.id), Q.where('caip2_chain_id', caip2ChainId))
      .fetchCount();

    return count > 0;
  }

  private isAddressAllowed(chain: IChainProvider, address: string, permissions: SiteAccountPermission[]): boolean {
    const key = chain.getAddressComparisonKey(address);

    return permissions.some((permission) => {
      const translated = chain.getAddressForChain(permission);
      return translated !== null && chain.getAddressComparisonKey(translated) === key;
    });
  }

  private toAddress(address: Address): IAddress {
    return { accountId: address.account.id, addressId: address.id, caip2ChainId: address.caip2ChainId, address: address.address };
  }

  private async findSite(origin: string): Promise<SiteConnection | undefined> {
    return (await this.database.get<SiteConnection>(TableName.SiteConnection).query(Q.where('origin', origin)).fetch())[0];
  }
}
