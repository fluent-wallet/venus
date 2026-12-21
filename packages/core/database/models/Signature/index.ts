import type { Relation } from '@nozbe/watermelondb';
import { date, immutableRelation, reader, readonly, relation, text, writer } from '@nozbe/watermelondb/decorators';
import { of } from 'rxjs';
import TableName from '../../TableName';
import type { Address } from '../Address';
import { ModelWithDapp } from '../ModelWithDapp';
import type { Tx } from '../Tx';
import type { SignType } from './type';

/** Local signing history for messages and transactions. */
export class Signature extends ModelWithDapp {
  static table = TableName.Signature;
  static associations = {
    [TableName.Address]: { type: 'belongs_to', key: 'address_id' },
    [TableName.Tx]: { type: 'belongs_to', key: 'tx_id' },
  } as const;

  @text('sign_type') signType!: SignType;
  @text('message') message?: string | null;
  @readonly @date('created_at') createdAt!: Date;
  @immutableRelation(TableName.Address, 'address_id') address!: Relation<Address>;
  /** optional, Relation<Tx | null> */
  @relation(TableName.Tx, 'tx_id') tx!: Relation<Tx>;

  @writer updateTx(tx: Tx) {
    return this.update((s) => s.tx.set(tx));
  }

  @reader async getTx() {
    if (!this.tx.id) return null;
    const tx = await this.tx;
    return tx;
  }
  observeTx() {
    if (!this.tx.id) return of(null);
    return this.tx.observe();
  }
}
