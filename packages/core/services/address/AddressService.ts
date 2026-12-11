import { ChainRegistry } from '@core/chains';
import type { Database } from '@core/database';
import type { Account } from '@core/database/models/Account';
import type { Address } from '@core/database/models/Address';
import { prepareCreateAddress } from '@core/database/models/Address/create';
import type { Network } from '@core/database/models/Network';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import type { IChainProvider } from '@core/types';
import { Q } from '@nozbe/watermelondb';
import { inject, injectable } from 'inversify';
import type { IAddress } from './types';

@injectable()
export class AddressService {
  @inject(CORE_IDENTIFIERS.DB)
  private readonly database!: Database;

  @inject(ChainRegistry)
  private readonly chainRegistry!: ChainRegistry;

  async prepareAddresses(
    account: Account,
    networks: Network[],
    createAddress: (chain: IChainProvider) => Promise<{ address: string; derivationPath: string | null }>,
  ): Promise<Address[]> {
    return Promise.all(
      networks.map(async (network) => {
        const chain = this.chainRegistry.getByCaip2ChainId(network.caip2ChainId);
        if (!chain) throw new Error(`Chain ${network.caip2ChainId} is not registered.`);

        const assetRule = await network.defaultAssetRule;
        if (!assetRule) throw new Error(`Missing default asset rule for network ${network.id}`);

        const { address, derivationPath } = await createAddress(chain);
        return prepareCreateAddress(this.database, { account, assetRule, caip2ChainId: network.caip2ChainId, address, derivationPath });
      }),
    );
  }

  async getAddressById(addressId: string): Promise<IAddress> {
    const address = await this.database.get<Address>(TableName.Address).find(addressId);
    return this.toInterface(address);
  }

  /** Keep input order and fail on missing IDs, as getAddressById does. */
  async getAddressesByIds(addressIds: string[]): Promise<IAddress[]> {
    if (!addressIds.length) return [];

    const addresses = await this.database
      .get<Address>(TableName.Address)
      .query(Q.where('id', Q.oneOf(addressIds)))
      .fetch();
    const addressesById = new Map(addresses.map((address) => [address.id, address]));

    return addressIds.map((addressId) => {
      const address = addressesById.get(addressId);
      if (!address) throw new Error(`Address ${addressId} not found.`);

      return this.toInterface(address);
    });
  }

  async getAddressesByAccountAndChain(params: { accountId: string; caip2ChainId: string }): Promise<IAddress[]> {
    return this.getAddressesByAccountsAndChain({ accountIds: [params.accountId], caip2ChainId: params.caip2ChainId });
  }

  async getAddressesByAccountsAndChain(params: { accountIds: string[]; caip2ChainId: string }): Promise<IAddress[]> {
    if (!params.accountIds.length) return [];

    const addresses = await this.database
      .get<Address>(TableName.Address)
      .query(Q.where('account_id', Q.oneOf(params.accountIds)), Q.where('caip2_chain_id', params.caip2ChainId))
      .fetch();

    return addresses.map((address) => this.toInterface(address));
  }

  async getAddressesBySourceAddressAndChains({ sourceAddress, caip2ChainIds }: { sourceAddress: IAddress; caip2ChainIds: string[] }): Promise<IAddress[]> {
    const chainIds = [...new Set(caip2ChainIds)];
    const otherChainIds = chainIds.filter((chainId) => chainId !== sourceAddress.caip2ChainId);
    const candidates = otherChainIds.length
      ? await this.database
          .get<Address>(TableName.Address)
          .query(Q.where('account_id', sourceAddress.accountId), Q.where('caip2_chain_id', Q.oneOf(otherChainIds)))
          .fetch()
      : [];

    return chainIds.flatMap((caip2ChainId) => {
      // The caller has already selected a specific address on its source chain.
      if (caip2ChainId === sourceAddress.caip2ChainId) return [sourceAddress];
      const chain = this.chainRegistry.getByCaip2ChainId(caip2ChainId);
      if (!chain) throw new Error(`Chain ${caip2ChainId} is not registered.`);
      const translated = chain.getAddressForChain(sourceAddress);
      if (!translated) return [];

      const key = chain.getAddressComparisonKey(translated);
      const matches = candidates.filter((address) => address.caip2ChainId === caip2ChainId && chain.getAddressComparisonKey(address.address) === key);
      if (matches.length > 1) {
        throw new Error(`An explicit address is required for account ${sourceAddress.accountId} on ${caip2ChainId}.`);
      }
      return matches.map((address) => this.toInterface(address));
    });
  }

  async getAddressByAccountAndChain(params: { accountId: string; caip2ChainId: string }): Promise<IAddress | null> {
    const addresses = await this.getAddressesByAccountAndChain(params);

    if (addresses.length > 1) {
      throw new Error(`An explicit address is required for account ${params.accountId} on ${params.caip2ChainId}.`);
    }

    return addresses[0] ?? null;
  }

  private toInterface(address: Address): IAddress {
    return {
      accountId: address.account.id,
      addressId: address.id,
      caip2ChainId: address.caip2ChainId,
      address: address.address,
    };
  }
}
