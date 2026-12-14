import { ChainRegistry } from '@core/chains';
import type { Database } from '@core/database';
import type { Account } from '@core/database/models/Account';
import type { Address } from '@core/database/models/Address';
import type { SiteChainPermission } from '@core/database/models/SiteChainPermission';
import type { SiteConnection } from '@core/database/models/SiteConnection';
import type { SiteNetwork } from '@core/database/models/SiteNetwork';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import { CoreError, DAPP_ACCOUNT_UNAUTHORIZED } from '@core/errors';
import type { CoreEventMap, EventBus } from '@core/modules/eventBus';
import type { IChainProvider } from '@core/types';
import { NetworkType } from '@core/utils/consts';
import { type Model, Q } from '@nozbe/watermelondb';
import { inject, injectable, optional } from 'inversify';
import type { IAddress } from '../address';
import { AddressService } from '../address/AddressService';
import { type INetwork, NetworkService } from '../network';
import { AccountPermissionService } from './AccountPermissionService';

export type SiteProviderConnection = { accountId: string | null; network: INetwork | null; address: IAddress | null };

type SiteSelectionChange = Extract<CoreEventMap['site-connection/changed'], { disconnected: false }>;
type SiteState = { site: SiteConnection | undefined; siteNetworks: SiteNetwork[]; allowedChainIds: Set<string> };
type SiteSelection = { origin: string; accountId: string | null; network: INetwork; addressId: string | null };
type AccountChoice = { origin: string; caip2ChainId: string; accountId: string; addressId: string };
type NetworkChoice = { origin: string; caip2ChainId: string };

export type SiteConnectionApproval = {
  networkType: NetworkType;
  accounts: Array<{ accountId: string; addressId: string }>;
  caip2ChainIds: string[];
  selectedAddressId: string;
  selectedCaip2ChainId: string;
};

function buildSelectionChange(state: SiteState, selection: SiteSelection): SiteSelectionChange {
  const storedNetwork = state.siteNetworks.find((entry) => entry.networkType === selection.network.networkType);

  return {
    origin: selection.origin,
    disconnected: false,
    accountChanged: (state.site?.accountId ?? null) !== selection.accountId,
    networkChanged: storedNetwork?.caip2ChainId !== selection.network.caip2ChainId,
    addressChanged: (storedNetwork?.addressId ?? null) !== selection.addressId,
    network: { networkType: selection.network.networkType, caip2ChainId: selection.network.caip2ChainId },
  };
}

@injectable()
export class SiteConnectionService {
  @inject(CORE_IDENTIFIERS.DB) private readonly database!: Database;
  @inject(ChainRegistry) private readonly chains!: ChainRegistry;
  @inject(NetworkService) private readonly networks!: NetworkService;
  @inject(AddressService) private readonly addresses!: AddressService;
  @inject(AccountPermissionService) private readonly permissions!: AccountPermissionService;
  @inject(CORE_IDENTIFIERS.EVENT_BUS) @optional() private readonly eventBus?: EventBus<CoreEventMap>;

  async getProviderNetwork(origin: string, networkType: NetworkType): Promise<INetwork | null> {
    // EVM falls back to its default chain when the saved account has no usable address.
    if (networkType === NetworkType.Ethereum) return (await this.getProviderConnection(origin, networkType)).network;

    return this.database.read(async () => {
      const site = await this.findSite(origin);
      const siteNetwork = await this.findSiteNetwork(site, networkType);

      return siteNetwork ? this.networks.getAvailableNetworkByCaip2ChainId(siteNetwork.caip2ChainId) : this.networks.getDefaultNetwork(networkType);
    });
  }

  /** Webpage network requests need approval only when this site has not allowed the chain. */
  async hasChainPermission(origin: string, caip2ChainId: string): Promise<boolean> {
    return this.database.read(async () => {
      const site = await this.findSite(origin);

      return this.isChainAllowed(site, caip2ChainId);
    });
  }

  async getProviderConnection(origin: string, networkType: NetworkType): Promise<SiteProviderConnection> {
    return this.database.read(async () => {
      const site = await this.findSite(origin);
      const accountId = site?.accountId ?? null;
      const siteNetwork = await this.findSiteNetwork(site, networkType);

      if (siteNetwork) {
        const network = await this.networks.getAvailableNetworkByCaip2ChainId(siteNetwork.caip2ChainId);
        const address = await this.getAuthorizedAddress(site, siteNetwork, network);
        if (address || networkType !== NetworkType.Ethereum) return { accountId, network, address };
      }

      return { accountId, network: await this.networks.getDefaultNetwork(networkType), address: null };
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

      const network = await this.networks.getAvailableNetworkByCaip2ChainId(siteNetwork.caip2ChainId);
      const address = await this.getAuthorizedAddress(site, siteNetwork, network);

      return { accountId: site.accountId, network, address };
    });
  }

  async getAuthorizedAddresses(origin: string, caip2ChainId: string): Promise<IAddress[]> {
    return this.database.read(async () => {
      const network = await this.networks.getAvailableNetworkByCaip2ChainId(caip2ChainId);
      const chain = this.chains.getByCaip2ChainId(caip2ChainId);
      const site = await this.findSite(origin);

      if (!network?.endpoint || !chain || !(await this.isChainAllowed(site, caip2ChainId))) return [];

      const permissions = await this.permissions.getApprovedAddresses(origin, { networkType: network.networkType });
      const addresses = await this.addresses.getAddressesByAccountsAndChain({
        accountIds: [...new Set(permissions.map((permission) => permission.accountId))],
        caip2ChainId,
      });

      return addresses.filter((address) =>
        this.isAddressAllowed(
          chain,
          address.address,
          permissions.filter((permission) => permission.accountId === address.accountId),
        ),
      );
    });
  }

  /** Save approved permissions and the explicit current choice together. */
  async approveConnection(input: SiteConnectionApproval & { origin: string }): Promise<IAddress> {
    const result = await this.database.write(async () => {
      const { addresses, networks, selectedAddress, selectedNetwork } = await this.getSelectedAddressAndNetwork(input);
      const [state, approvedAddresses] = await Promise.all([
        this.loadSiteState(input.origin),
        this.permissions.getApprovedAddresses(input.origin, { networkType: input.networkType }),
      ]);

      const knownAddresses = [...approvedAddresses];
      const newAddresses: IAddress[] = [];

      for (const address of addresses) {
        const chain = this.chains.getByCaip2ChainId(address.caip2ChainId);
        if (!chain) throw new Error('The selected address chain is unavailable.');

        const permissions = knownAddresses.filter((permission) => permission.accountId === address.account.id);
        if (this.isAddressAllowed(chain, address.address, permissions)) continue;

        const permission = this.toAddress(address);
        newAddresses.push(permission);
        knownAddresses.push(permission);
      }

      const selection = {
        origin: input.origin,
        accountId: selectedAddress.accountId,
        network: selectedNetwork,
        addressId: selectedAddress.addressId,
      };
      const change = await this.commitSiteWrites(state, selection, { addresses: newAddresses, networks });

      return { address: selectedAddress, change };
    });

    if (result.change) this.eventBus?.emit('site-connection/changed', result.change);

    return result.address;
  }

  /** False leaves the connection unchanged and asks the caller to present account approval. */
  async selectAccount(input: AccountChoice): Promise<boolean> {
    const result = await this.database.write(async () => {
      const access = await this.loadAccountAccess(input);

      if (!access.accountAllowed || !access.chainAllowed) {
        return null;
      }

      const change = await this.commitSiteWrites(access.state, {
        origin: input.origin,
        accountId: input.accountId,
        network: access.network,
        addressId: access.address.id,
      });

      return { change };
    });

    if (!result) return false;
    if (result.change) this.eventBus?.emit('site-connection/changed', result.change);

    return true;
  }

  selectNetwork(input: NetworkChoice): Promise<void> {
    return this.writeNetworkSelection(input, 'select');
  }

  approveNetworkSwitch(input: NetworkChoice): Promise<void> {
    return this.writeNetworkSelection(input, 'approve');
  }

  private async writeNetworkSelection({ origin, caip2ChainId }: NetworkChoice, action: 'select' | 'approve'): Promise<void> {
    const change = await this.database.write(async () => {
      const network = await this.networks.getAvailableNetworkByCaip2ChainId(caip2ChainId);
      if (!network?.endpoint || !this.chains.getByCaip2ChainId(caip2ChainId)) {
        throw new Error('The selected network is unavailable.');
      }

      const state = await this.loadSiteState(origin);
      if (action === 'select' && !state.allowedChainIds.has(caip2ChainId)) {
        throw new CoreError({ code: DAPP_ACCOUNT_UNAUTHORIZED, message: 'The site is not authorized to use the selected network.' });
      }

      const addressId = await this.getSwitchAddressId(state, network);
      const selection = { origin, accountId: state.site?.accountId ?? null, network, addressId };
      const grants = action === 'approve' ? { networks: [network] } : undefined;

      return this.commitSiteWrites(state, selection, grants);
    });

    if (change) this.eventBus?.emit('site-connection/changed', change);
  }

  private async getSwitchAddressId({ site, siteNetworks }: SiteState, target: INetwork): Promise<string | null> {
    const current = siteNetworks.find((entry) => entry.networkType === target.networkType);

    if (target.networkType !== NetworkType.Ethereum) {
      if (current?.caip2ChainId === target.caip2ChainId) return current.addressId;
      if (!site?.accountId) return null;

      const address = await this.findAuthorizedAddress(site, target, current);
      return address?.id ?? null;
    }

    // EVM switches must preserve the exact address approved on the current chain.
    const currentNetwork = current ? await this.networks.getAvailableNetworkByCaip2ChainId(current.caip2ChainId) : null;
    const sourceAddress = await this.getAuthorizedAddress(site, current, currentNetwork);
    if (!sourceAddress) throw new CoreError({ code: DAPP_ACCOUNT_UNAUTHORIZED, message: 'The site has no authorized account connection.' });

    const [targetAddress] = await this.addresses.getAddressesBySourceAddressAndChains({ sourceAddress, caip2ChainIds: [target.caip2ChainId] });
    if (!targetAddress) {
      throw new CoreError({ code: DAPP_ACCOUNT_UNAUTHORIZED, message: 'The connected address is unavailable on the selected network.' });
    }

    return targetAddress.addressId;
  }

  /** Webpage revocation disconnects both protocols at this origin; history and WC are separate. */
  async disconnect(origin: string): Promise<void> {
    await this.database.write(async () => {
      const site = await this.findSite(origin);
      const records = site ? await this.getDisconnectRecords([site]) : [];
      const permissions = await this.permissions.prepareRevoke(origin);
      await this.database.batch(...records.map((record) => record.prepareDestroyPermanently()), ...permissions);
    });
    this.eventBus?.emit('site-connection/changed', { origin, disconnected: true });
  }

  /** Clear browser choices in the same writer that deletes their accounts and permissions. */
  async prepareAccountRemoval(accountIds: string[], fullyRevokedKeys: ReadonlySet<string>): Promise<{ prepareUpdates: () => Model[]; origins: string[] }> {
    if (!accountIds.length) return { prepareUpdates: () => [], origins: [] };

    // The last grant can disappear after the selected account was already removed.
    const byAccount = Q.where('account_id', Q.oneOf(accountIds));
    const affectedSites = fullyRevokedKeys.size ? Q.or(byAccount, Q.where('origin', Q.oneOf([...fullyRevokedKeys]))) : byAccount;
    const sites = await this.database.get<SiteConnection>(TableName.SiteConnection).query(affectedSites).fetch();

    const sitesToDisconnect = sites.filter((site) => fullyRevokedKeys.has(site.origin));
    const retainedSites = sites.filter((site) => !fullyRevokedKeys.has(site.origin));

    const [recordsToDelete, retainedNetworks] = await Promise.all([this.getDisconnectRecords(sitesToDisconnect), this.getSiteNetworks(retainedSites)]);
    const networksWithAddress = retainedNetworks.filter((network) => network.addressId);

    return {
      origins: sites.map((site) => site.origin),
      prepareUpdates: () => [
        ...recordsToDelete.map((record) => record.prepareDestroyPermanently()),
        ...retainedSites.map((site) =>
          site.prepareUpdate((record) => {
            record.accountId = null;
          }),
        ),
        ...networksWithAddress.map((network) =>
          network.prepareUpdate((record) => {
            record.addressId = null;
          }),
        ),
      ],
    };
  }

  private async getSiteNetworks(sites: SiteConnection[]): Promise<SiteNetwork[]> {
    if (!sites.length) return [];
    const bySite = Q.where('site_id', Q.oneOf(sites.map((site) => site.id)));
    return this.database.get<SiteNetwork>(TableName.SiteNetwork).query(bySite).fetch();
  }

  private async getDisconnectRecords(sites: SiteConnection[]): Promise<Model[]> {
    if (!sites.length) return [];
    const bySite = Q.where('site_id', Q.oneOf(sites.map((site) => site.id)));
    const [networks, permissions] = await Promise.all([this.getSiteNetworks(sites), this.database.get(TableName.SiteChainPermission).query(bySite).fetch()]);
    return [...networks, ...permissions, ...sites];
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
      this.permissions.getApprovedAddresses(site.origin, { accountId: site.accountId, networkType: network.networkType }),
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

  private async getSelectedAddressAndNetwork(input: SiteConnectionApproval) {
    if (!input.accounts.length || !input.caip2ChainIds.length) {
      throw new Error('An approved account and network are required.');
    }

    const [addresses, networks] = await Promise.all([
      Promise.all(input.accounts.map((choice) => this.loadAccountAddress(choice))),
      Promise.all(
        [...new Set(input.caip2ChainIds)].map(async (caip2ChainId) => {
          const network = await this.networks.getAvailableNetworkByCaip2ChainId(caip2ChainId);
          const chain = this.chains.getByCaip2ChainId(caip2ChainId);

          if (!network?.endpoint || network.networkType !== input.networkType || !chain) {
            throw new Error('The selected network is unavailable.');
          }

          return network;
        }),
      ),
    ]);

    const selectedSource = addresses.find((address) => address.id === input.selectedAddressId);
    if (!selectedSource || addresses.some((address) => this.chains.getByCaip2ChainId(address.caip2ChainId)?.networkType !== input.networkType)) {
      throw new Error('The selected account is not part of this approval.');
    }

    const selectedNetwork = networks.find((network) => network.caip2ChainId === input.selectedCaip2ChainId);
    if (!selectedNetwork) throw new Error('An approved account and network are required.');

    const caip2ChainIds = networks.map((network) => network.caip2ChainId);
    let selectedAddress: IAddress | undefined;

    // Every approved account must be available on every approved network.
    for (const source of addresses) {
      const matches = await this.addresses.getAddressesBySourceAddressAndChains({ sourceAddress: this.toAddress(source), caip2ChainIds });
      if (matches.length !== networks.length) throw new Error('The selected address is not available on an approved network.');
      if (source.id === selectedSource.id) selectedAddress = matches.find((address) => address.caip2ChainId === selectedNetwork.caip2ChainId);
    }

    if (!selectedAddress) throw new Error('The selected address is not available on an approved network.');

    return { addresses, networks, selectedNetwork, selectedAddress };
  }

  private async loadAccountAddress(choice: { accountId: string; addressId: string }): Promise<Address> {
    const [account, address] = await Promise.all([
      this.database.get<Account>(TableName.Account).find(choice.accountId),
      this.database.get<Address>(TableName.Address).find(choice.addressId),
    ]);
    const chain = this.chains.getByCaip2ChainId(address.caip2ChainId);

    if (address.account.id !== account.id || !chain?.validateAddress(address.address)) {
      throw new Error('The selected address does not belong to this account.');
    }

    return address;
  }

  private async loadAccountAccess(input: AccountChoice) {
    const [address, network, state] = await Promise.all([
      this.loadAccountAddress(input),
      this.networks.getAvailableNetworkByCaip2ChainId(input.caip2ChainId),
      this.loadSiteState(input.origin),
    ]);
    const chain = this.chains.getByCaip2ChainId(input.caip2ChainId);

    if (!network?.endpoint || !chain || address.caip2ChainId !== input.caip2ChainId) {
      throw new Error('The selected address is not available on this chain.');
    }

    const permissions = await this.permissions.getApprovedAddresses(input.origin, { accountId: input.accountId, networkType: network.networkType });

    return {
      state,
      network,
      address,
      accountAllowed: this.isAddressAllowed(chain, address.address, permissions),
      chainAllowed: state.allowedChainIds.has(network.caip2ChainId),
    };
  }

  private async loadSiteState(origin: string): Promise<SiteState> {
    const site = await this.findSite(origin);

    if (!site) return { site, siteNetworks: [], allowedChainIds: new Set() };

    const [siteNetworks, allowedChains] = await Promise.all([
      this.database.get<SiteNetwork>(TableName.SiteNetwork).query(Q.where('site_id', site.id)).fetch(),
      this.database.get<SiteChainPermission>(TableName.SiteChainPermission).query(Q.where('site_id', site.id)).fetch(),
    ]);

    return { site, siteNetworks, allowedChainIds: new Set(allowedChains.map((permission) => permission.caip2ChainId)) };
  }

  private async commitSiteWrites(
    state: SiteState,
    selection: SiteSelection,
    grants: { addresses?: IAddress[]; networks?: INetwork[] } = {},
  ): Promise<SiteSelectionChange | null> {
    const change = buildSelectionChange(state, selection);
    const { site, siteNetwork, operations } = this.prepareSiteWrites(state, selection);

    operations.push(...this.permissions.prepareGrant(selection.origin, grants.addresses ?? [], selection.network.networkType));

    for (const network of grants.networks ?? []) {
      if (state.allowedChainIds.has(network.caip2ChainId)) continue;

      operations.push(
        this.database.get<SiteChainPermission>(TableName.SiteChainPermission).prepareCreate((record) => {
          record.siteId = site.id;
          record.caip2ChainId = network.caip2ChainId;
        }),
      );
    }

    // Finish all reads and native ID allocation before preparing updates for the synchronous batch.
    operations.push(...this.prepareSelectionUpdates(state, selection, siteNetwork, change));
    if (!operations.length) return null;

    await this.database.batch(...operations);

    return change;
  }

  private prepareSiteWrites(state: SiteState, selection: SiteSelection) {
    const operations: Model[] = [];
    const storedNetwork = state.siteNetworks.find((entry) => entry.networkType === selection.network.networkType);
    const setNetwork = (record: SiteNetwork, siteId: string) => {
      record.siteId = siteId;
      record.networkType = selection.network.networkType;
      record.caip2ChainId = selection.network.caip2ChainId;
      record.addressId = selection.addressId;
    };

    let siteNetwork = storedNetwork;
    const site =
      state.site ??
      this.database.get<SiteConnection>(TableName.SiteConnection).prepareCreate((record) => {
        record.origin = selection.origin;
        record.accountId = selection.accountId;
        siteNetwork = this.database.get<SiteNetwork>(TableName.SiteNetwork).prepareCreate((entry) => setNetwork(entry, record.id));
        record.selectedNetworkId = siteNetwork.id;
      });

    if (!siteNetwork) {
      siteNetwork = this.database.get<SiteNetwork>(TableName.SiteNetwork).prepareCreate((record) => setNetwork(record, site.id));
    }

    if (!state.site) operations.push(site);
    if (!storedNetwork) operations.push(siteNetwork);

    return { site, siteNetwork, operations };
  }

  private prepareSelectionUpdates(state: SiteState, selection: SiteSelection, siteNetwork: SiteNetwork, change: SiteSelectionChange): Model[] {
    const { site, siteNetworks } = state;
    if (!site) return [];

    const updates: Model[] = [];
    const storedNetwork = siteNetworks.find((entry) => entry.networkType === selection.network.networkType);

    if (storedNetwork && (change.networkChanged || change.addressChanged)) {
      updates.push(
        storedNetwork.prepareUpdate((record) => {
          record.caip2ChainId = selection.network.caip2ChainId;
          record.addressId = selection.addressId;
        }),
      );
    }

    if (change.accountChanged || site.selectedNetworkId !== siteNetwork.id) {
      updates.push(
        site.prepareUpdate((record) => {
          record.accountId = selection.accountId;
          record.selectedNetworkId = siteNetwork.id;
        }),
      );
    }

    if (change.accountChanged) {
      for (const entry of siteNetworks) {
        if (entry === siteNetwork || !entry.addressId) continue;

        updates.push(
          entry.prepareUpdate((record) => {
            record.addressId = null;
          }),
        );
      }
    }

    return updates;
  }

  private async isChainAllowed(site: SiteConnection | undefined, caip2ChainId: string): Promise<boolean> {
    if (!site) return false;

    const count = await this.database
      .get<SiteChainPermission>(TableName.SiteChainPermission)
      .query(Q.where('site_id', site.id), Q.where('caip2_chain_id', caip2ChainId))
      .fetchCount();

    return count > 0;
  }

  private isAddressAllowed(chain: IChainProvider, address: string, permissions: IAddress[]): boolean {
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
