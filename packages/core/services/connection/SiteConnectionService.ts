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

export type SiteProviderState = { accountId: string | null; network: INetwork | null; address: IAddress | null };

@injectable()
export class SiteConnectionService {
  @inject(CORE_IDENTIFIERS.DB) private readonly database!: Database;
  @inject(ChainRegistry) private readonly chains!: ChainRegistry;
  @inject(NetworkService) private readonly networks!: NetworkService;
  @inject(CORE_IDENTIFIERS.EVENT_BUS) @optional() private readonly eventBus?: EventBus<CoreEventMap>;

  /** Used by the native origin handshake and account reads; never creates a connection. */
  async getState(origin: string, networkType: NetworkType): Promise<SiteProviderState> {
    this.checkOrigin(origin);
    return this.database.read(async () => {
      const site = await this.findSite(origin);
      const choices = site
        ? await this.database.get<SiteNetwork>(TableName.SiteNetwork).query(Q.where('site_id', site.id), Q.where('network_type', networkType)).fetch()
        : [];
      const choice = choices[0];
      const network = choice ? await this.networks.getNetworkByCaip2ChainId(choice.caip2ChainId) : await this.networks.getDefaultNetwork(networkType);
      const state: SiteProviderState = { accountId: site?.accountId ?? null, network, address: null };
      if (!site?.accountId || !network?.endpoint || network.networkType !== networkType) return state;
      const chain = this.chains.getByCaip2ChainId(network.caip2ChainId);
      if (!chain) return state;

      const [chainPermissions, accountPermissions, addresses] = await Promise.all([
        this.database
          .get<SiteChainPermission>(TableName.SiteChainPermission)
          .query(Q.where('site_id', site.id), Q.where('caip2_chain_id', network.caip2ChainId))
          .fetch(),
        this.database
          .get<SiteAccountPermission>(TableName.SiteAccountPermission)
          .query(Q.where('site_id', site.id), Q.where('account_id', site.accountId), Q.where('network_type', networkType))
          .fetch(),
        this.database.get<Address>(TableName.Address).query(Q.where('account_id', site.accountId), Q.where('caip2_chain_id', network.caip2ChainId)).fetch(),
      ]);
      if (!chainPermissions.length) return state;
      const allowed = addresses.filter((address) => this.isAddressAllowed(chain, address.address, accountPermissions));
      const address = choice?.addressId ? allowed.find((address) => address.id === choice.addressId) : allowed.length === 1 ? allowed[0] : undefined;
      if (address) state.address = { accountId: site.accountId, addressId: address.id, caip2ChainId: address.caip2ChainId, address: address.address };
      return state;
    });
  }

  /** The approval callback saves exactly the account and persisted address shown to the user. */
  async connect(input: { origin: string; caip2ChainId: string; accountId: string; addressId: string }): Promise<IAddress> {
    this.checkOrigin(input.origin);
    const result = await this.database.write(async () => {
      const [account, address, network] = await Promise.all([
        this.database.get<Account>(TableName.Account).find(input.accountId),
        this.database.get<Address>(TableName.Address).find(input.addressId),
        this.networks.getNetworkByCaip2ChainId(input.caip2ChainId),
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

      const operations: Model[] = [];
      const existing = await this.findSite(input.origin);
      const site =
        existing ??
        this.database.get<SiteConnection>(TableName.SiteConnection).prepareCreate((record) => {
          record.origin = input.origin;
          record.accountId = account.id;
        });
      if (!existing) operations.push(site);
      const [choices, permissions, chainPermissions] = await Promise.all([
        this.database.get<SiteNetwork>(TableName.SiteNetwork).query(Q.where('site_id', site.id)).fetch(),
        this.database
          .get<SiteAccountPermission>(TableName.SiteAccountPermission)
          .query(Q.where('site_id', site.id), Q.where('account_id', account.id), Q.where('network_type', network.networkType))
          .fetch(),
        this.database
          .get<SiteChainPermission>(TableName.SiteChainPermission)
          .query(Q.where('site_id', site.id), Q.where('caip2_chain_id', network.caip2ChainId))
          .fetch(),
      ]);
      if (existing && existing.accountId !== account.id) {
        operations.push(
          existing.prepareUpdate((record) => {
            record.accountId = account.id;
          }),
        );
        for (const choice of choices) {
          if (choice.networkType !== network.networkType && choice.addressId) {
            operations.push(
              choice.prepareUpdate((record) => {
                record.addressId = null;
              }),
            );
          }
        }
      }
      const choice = choices.find((choice) => choice.networkType === network.networkType);
      const setChoice = (record: SiteNetwork) => {
        record.siteId = site.id;
        record.networkType = network.networkType;
        record.caip2ChainId = network.caip2ChainId;
        record.addressId = address.id;
      };
      operations.push(choice ? choice.prepareUpdate(setChoice) : this.database.get<SiteNetwork>(TableName.SiteNetwork).prepareCreate(setChoice));
      if (!this.isAddressAllowed(chain, address.address, permissions)) {
        operations.push(
          this.database.get<SiteAccountPermission>(TableName.SiteAccountPermission).prepareCreate((record) => {
            record.siteId = site.id;
            record.accountId = account.id;
            record.networkType = network.networkType;
            record.caip2ChainId = network.caip2ChainId;
            record.address = address.address;
          }),
        );
      }
      if (!chainPermissions.length) {
        operations.push(
          this.database.get<SiteChainPermission>(TableName.SiteChainPermission).prepareCreate((record) => {
            record.siteId = site.id;
            record.caip2ChainId = network.caip2ChainId;
          }),
        );
      }
      await this.database.batch(...operations);
      return { accountId: account.id, addressId: address.id, caip2ChainId: address.caip2ChainId, address: address.address };
    });
    this.eventBus?.emit('site-connection/changed', { origin: input.origin, disconnected: false });
    return result;
  }

  /** Webpage revocation disconnects both protocols at this origin; history and WC are separate. */
  async disconnect(origin: string): Promise<void> {
    this.checkOrigin(origin);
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
    const [permissions, selectedSites] = await Promise.all([
      this.database
        .get<SiteAccountPermission>(TableName.SiteAccountPermission)
        .query(Q.where('account_id', Q.oneOf(accountIds)))
        .fetch(),
      this.database
        .get<SiteConnection>(TableName.SiteConnection)
        .query(Q.where('account_id', Q.oneOf(accountIds)))
        .fetch(),
    ]);
    const operations: Model[] = permissions.map((permission) => permission.prepareDestroyPermanently());
    for (const site of selectedSites) {
      operations.push(
        site.prepareUpdate((record) => {
          record.accountId = null;
        }),
      );
      const choices = await this.database.get<SiteNetwork>(TableName.SiteNetwork).query(Q.where('site_id', site.id)).fetch();
      operations.push(
        ...choices.map((choice) =>
          choice.prepareUpdate((record) => {
            record.addressId = null;
          }),
        ),
      );
    }
    return { operations, origins: selectedSites.map((site) => site.origin) };
  }

  private isAddressAllowed(chain: IChainProvider, address: string, permissions: SiteAccountPermission[]): boolean {
    const key = chain.getAddressComparisonKey(address);
    return permissions.some((permission) => {
      const translated = chain.getAddressForChain(permission);
      return translated !== null && chain.getAddressComparisonKey(translated) === key;
    });
  }

  private async findSite(origin: string): Promise<SiteConnection | undefined> {
    return (await this.database.get<SiteConnection>(TableName.SiteConnection).query(Q.where('origin', origin)).fetch())[0];
  }

  private checkOrigin(origin: string): void {
    const url = new URL(origin);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.origin !== origin) throw new Error('A native HTTP(S) origin is required.');
  }
}
