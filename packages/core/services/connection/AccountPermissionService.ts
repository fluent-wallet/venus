import type { Database } from '@core/database';
import type { DappAccountPermission } from '@core/database/models/DappAccountPermission';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import type { NetworkType } from '@core/utils/consts';
import { type Model, Q } from '@nozbe/watermelondb';
import type { Clause } from '@nozbe/watermelondb/QueryDescription';
import { inject, injectable } from 'inversify';
import { AddressService } from '../address/AddressService';
import type { IAddress } from '../address/types';

@injectable()
export class AccountPermissionService {
  @inject(CORE_IDENTIFIERS.DB) private readonly database!: Database;
  @inject(AddressService) private readonly addresses!: AddressService;

  async getApprovedAddresses(connectionKey: string, filter: { accountId?: string; networkType?: NetworkType } = {}): Promise<IAddress[]> {
    const clauses: Clause[] = [Q.where('connection_key', connectionKey)];
    if (filter.accountId) clauses.push(Q.where('account_id', filter.accountId));
    if (filter.networkType) clauses.push(Q.where('network_type', filter.networkType));
    const permissions = await this.database
      .get<DappAccountPermission>(TableName.DappAccountPermission)
      .query(...clauses)
      .fetch();
    return this.addresses.getAddressesByIds(permissions.map((permission) => permission.addressId));
  }

  async getConnectionKeys(filter: { addressId?: string; accountIds?: string[] } = {}): Promise<string[]> {
    if (filter.accountIds && !filter.accountIds.length) return [];
    const clauses: Clause[] = [];
    if (filter.addressId) clauses.push(Q.where('address_id', filter.addressId));
    if (filter.accountIds) clauses.push(Q.where('account_id', Q.oneOf(filter.accountIds)));
    const permissions = await this.database
      .get<DappAccountPermission>(TableName.DappAccountPermission)
      .query(...clauses)
      .fetch();
    return [...new Set(permissions.map((permission) => permission.connectionKey))];
  }

  /** Core callers include these operations in the writer that saves their own connection state. */
  prepareGrant(connectionKey: string, addresses: IAddress[], networkType: NetworkType): Model[] {
    return addresses.map((address) =>
      this.database.get<DappAccountPermission>(TableName.DappAccountPermission).prepareCreate((record) => {
        record.connectionKey = connectionKey;
        record.accountId = address.accountId;
        record.addressId = address.addressId;
        record.networkType = networkType;
      }),
    );
  }

  async grant(connectionKey: string, addresses: IAddress[], networkType: NetworkType): Promise<void> {
    await this.database.write(async () => {
      await this.database.batch(...this.prepareGrant(connectionKey, addresses, networkType));
    });
  }

  /** Browser disconnect removes permissions and browser state in one batch. */
  async prepareRevoke(connectionKey: string, accountIds?: string[]): Promise<Model[]> {
    if (accountIds && !accountIds.length) return [];
    const clauses: Clause[] = [Q.where('connection_key', connectionKey)];
    if (accountIds) clauses.push(Q.where('account_id', Q.oneOf(accountIds)));
    const permissions = await this.database
      .get<DappAccountPermission>(TableName.DappAccountPermission)
      .query(...clauses)
      .fetch();
    return permissions.map((permission) => permission.prepareDestroyPermanently());
  }

  async revoke(connectionKey: string, accountIds?: string[]): Promise<void> {
    await this.database.write(async () => {
      await this.database.batch(...(await this.prepareRevoke(connectionKey, accountIds)));
    });
  }

  /** Called by VaultService before the referenced Account and Address records are removed. */
  async prepareAccountRemoval(accountIds: string[]): Promise<{ operations: Model[]; connectionKeys: string[] }> {
    if (!accountIds.length) return { operations: [], connectionKeys: [] };
    const permissions = await this.database
      .get<DappAccountPermission>(TableName.DappAccountPermission)
      .query(Q.where('account_id', Q.oneOf(accountIds)))
      .fetch();
    return {
      connectionKeys: [...new Set(permissions.map((permission) => permission.connectionKey))],
      operations: permissions.map((permission) => permission.prepareDestroyPermanently()),
    };
  }
}
