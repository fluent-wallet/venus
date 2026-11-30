import { inject, injectable } from 'inversify';
import database, { dbRefresh$ } from '../../database';
import TableName from '../../database/TableName';
import { Networks } from '../../utils/consts';
import { NetworkMethod } from './networkMethod';

const NetworksArr = Object.entries(Networks).map(([_, network]) => network);

async function clearTables(tableNames: Array<TableName>) {
  const recordFetchingPromises = tableNames.map(async (tableName) => {
    const collection = database.get(tableName);
    const allRecords = await collection.query().fetch();
    return allRecords.map((record) => record.prepareDestroyPermanently());
  });

  const allDeletions = await Promise.all(recordFetchingPromises);
  const deletions = allDeletions.flat();

  await database.write(async () => {
    await database.batch(...deletions);
  });
}

@injectable()
export class DatabaseMethod {
  @inject(NetworkMethod) private NetworkMethod!: NetworkMethod;

  async initDatabaseDefault() {
    try {
      // Should skip if the DB has already been initialized.
      if ((await database.get(TableName.Network).query().fetchCount()) !== 0) {
        return true;
      }

      await database.write(async () => {
        const networks = await Promise.all(
          NetworksArr.map(async (params) => {
            return await this.NetworkMethod.createNetwork(
              {
                ...params,
                endpointsList: [{ endpoint: params.endpoint, type: 'inner' }],
              },
              true,
            );
          }),
        );
        await database.batch(...networks.flat());
      });
      return true;
    } catch (error) {
      console.error('Init Database error', error);
      return false;
    }
  }

  async clearAccountData() {
    try {
      await clearTables([
        TableName.SiteConnection,
        TableName.SiteNetwork,
        TableName.SiteAccountPermission,
        TableName.SiteChainPermission,
        TableName.Address,
        TableName.Account,
        TableName.AccountGroup,
        TableName.Vault,
        TableName.TxExtra,
        TableName.TxPayload,
        TableName.Tx,
        TableName.App,
        TableName.Permission,
        TableName.Request,
      ]);
      await database.localStorage.remove('SettleAuthentication');
      dbRefresh$.next(null);
    } catch (error) {
      console.error('Clear account data error', error);
      throw error;
    }
  }

  initDatabase: () => void = null!;
  async resetDatabase() {
    try {
      await database.write(async () => {
        await database.unsafeResetDatabase();
        await database.localStorage.remove('SettleAuthentication');
      });
      if (this.initDatabase) {
        await this.initDatabase();
      } else {
        await this.initDatabaseDefault();
      }
      dbRefresh$.next(null);
    } catch (error) {
      console.error('Reset database error', error);
    }
  }
}
