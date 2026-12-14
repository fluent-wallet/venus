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

function getUniqueConnectionKeys(permissions: DappAccountPermission[]): string[] {
  return [...new Set(permissions.map((permission) => permission.connectionKey))];
}

@injectable()
export class AccountPermissionService {
  @inject(CORE_IDENTIFIERS.DB) private readonly database!: Database;
  @inject(AddressService) private readonly addresses!: AddressService;

  private get permissions() {
    return this.database.get<DappAccountPermission>(TableName.DappAccountPermission);
  }

  async getApprovedAddresses(connectionKey: string, filter: { accountId?: string; networkType?: NetworkType } = {}): Promise<IAddress[]> {
    const clauses: Clause[] = [Q.where('connection_key', connectionKey)];
    if (filter.accountId) clauses.push(Q.where('account_id', filter.accountId));
    if (filter.networkType) clauses.push(Q.where('network_type', filter.networkType));

    const approved = await this.permissions.query(...clauses).fetch();
    return this.addresses.getAddressesByIds(approved.map((permission) => permission.addressId));
  }

  async getConnectionKeys(filter: { addressId?: string; accountIds?: string[] } = {}): Promise<string[]> {
    if (filter.accountIds && !filter.accountIds.length) return [];

    const clauses: Clause[] = [];
    if (filter.addressId) clauses.push(Q.where('address_id', filter.addressId));
    if (filter.accountIds) clauses.push(Q.where('account_id', Q.oneOf(filter.accountIds)));

    const matching = await this.permissions.query(...clauses).fetch();
    return getUniqueConnectionKeys(matching);
  }

  /** Core callers include these operations in the writer that saves their own connection state. */
  prepareGrant(connectionKey: string, addresses: IAddress[], networkType: NetworkType): Model[] {
    return addresses.map((address) =>
      this.permissions.prepareCreate((record) => {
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

    const revoked = await this.permissions.query(...clauses).fetch();
    return revoked.map((permission) => permission.prepareDestroyPermanently());
  }

  async revoke(connectionKey: string, accountIds?: string[]): Promise<void> {
    await this.database.write(async () => {
      const operations = await this.prepareRevoke(connectionKey, accountIds);
      await this.database.batch(...operations);
    });
  }

  /** Called by VaultService before the referenced Account and Address records are removed. */
  async prepareAccountRemoval(accountIds: string[]): Promise<{ connectionKeys: string[]; fullyRevokedKeys: Set<string>; operations: Model[] }> {
    if (!accountIds.length) return { connectionKeys: [], fullyRevokedKeys: new Set<string>(), operations: [] };

    const removed = await this.permissions.query(Q.where('account_id', Q.oneOf(accountIds))).fetch();
    const connectionKeys = getUniqueConnectionKeys(removed);
    const fullyRevokedKeys = await this.getFullyRevokedKeys(connectionKeys, accountIds);

    return {
      connectionKeys,
      fullyRevokedKeys,
      operations: removed.map((permission) => permission.prepareDestroyPermanently()),
    };
  }

  private async getFullyRevokedKeys(connectionKeys: string[], removedAccountIds: string[]): Promise<Set<string>> {
    if (!connectionKeys.length) return new Set();

    // The vault deletion batch has not committed yet, so exclude the accounts being removed.
    const remaining = await this.permissions
      .query(Q.where('connection_key', Q.oneOf(connectionKeys)), Q.where('account_id', Q.notIn(removedAccountIds)))
      .fetch();

    const fullyRevokedKeys = new Set(connectionKeys);
    for (const permission of remaining) fullyRevokedKeys.delete(permission.connectionKey);
    return fullyRevokedKeys;
  }
}
