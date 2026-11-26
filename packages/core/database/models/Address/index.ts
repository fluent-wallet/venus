import { Model, type Query, type Relation } from '@nozbe/watermelondb';
import { children, immutableRelation, reader, relation, text } from '@nozbe/watermelondb/decorators';
import TableName from '../../TableName';
import type { Account } from '../Account';
import type { AddressBook } from '../AddressBook';
import type { AssetRule } from '../AssetRule';
import type { Signature } from '../Signature';
import type { Tx } from '../Tx';

export class Address extends Model {
  static table = TableName.Address;
  static associations = {
    [TableName.Account]: { type: 'belongs_to', key: 'account_id' },
    [TableName.AssetRule]: { type: 'belongs_to', key: 'asset_rule_id' },
    [TableName.Tx]: { type: 'has_many', foreignKey: 'address_id' },
    [TableName.AddressBook]: { type: 'has_many', foreignKey: 'address_id' },
    [TableName.Signature]: { type: 'has_many', foreignKey: 'address_id' },
  } as const;

  @text('caip2_chain_id') caip2ChainId!: string;
  @text('address') address!: string;
  /** Mnemonic addresses require a complete path; imported keys and watch-only addresses do not. */
  @text('derivation_path') derivationPath!: string | null;
  @children(TableName.Tx) txs!: Query<Tx>;
  @children(TableName.AddressBook) addressBooks!: Query<AddressBook>;
  @children(TableName.Signature) signatures!: Query<Signature>;
  @immutableRelation(TableName.Account, 'account_id') account!: Relation<Account>;
  @relation(TableName.AssetRule, 'asset_rule_id') assetRule!: Relation<AssetRule>;

  @reader async getVaultType() {
    const account = await this.account;
    const accountGroup = await account.accountGroup;
    const vault = await accountGroup.vault;
    return vault.type;
  }

  @reader async getValue() {
    return this.address;
  }
}
