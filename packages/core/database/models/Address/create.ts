import type { Database } from '../..';
import TableName from '../../TableName';
import type { Account } from '../Account';
import type { AssetRule } from '../AssetRule';
import type { Address } from '.';

type Params = { address: string; caip2ChainId: string; derivationPath: string | null; account: Account; assetRule: AssetRule };
export function prepareCreateAddress(targetDatabase: Database, params: Params): Address {
  return targetDatabase.get<Address>(TableName.Address).prepareCreate((record) => {
    record.account.set(params.account);
    record.assetRule.set(params.assetRule);
    record.caip2ChainId = params.caip2ChainId;
    record.address = params.address;
    record.derivationPath = params.derivationPath;
  });
}
