import type { Database } from '@core/database';
import type { Address } from '@core/database/models/Address';
import type { Signature } from '@core/database/models/Signature';
import type { Tx } from '@core/database/models/Tx';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import { CoreError, SIGNING_HISTORY_ADDRESS_NOT_FOUND } from '@core/errors';
import type { CoreEventMap, EventBus } from '@core/modules/eventBus';
import type { Logger } from '@core/runtime/types';
import type { DappInfo } from '@core/types';
import { Q } from '@nozbe/watermelondb';
import { inject, injectable, optional } from 'inversify';
import { type ISigningHistoryEntry, SignatureFilterOption, type SigningHistoryTransaction, SignType } from './types';

export type AddSigningHistoryInput = {
  addressId: string;
  signType: SignType;
  message?: string | null;
  dapp?: DappInfo | null;
};

@injectable()
export class SigningHistoryService {
  @inject(CORE_IDENTIFIERS.DB)
  private readonly database!: Database;

  @inject(CORE_IDENTIFIERS.LOGGER) @optional() private readonly logger?: Logger;

  @inject(CORE_IDENTIFIERS.EVENT_BUS)
  @optional()
  private readonly eventBus?: EventBus<CoreEventMap>;

  async add(input: AddSigningHistoryInput): Promise<string> {
    const address = await this.findAddress(input.addressId);

    const signature = await this.database.write(async () => {
      const record = this.database.get<Signature>(TableName.Signature).prepareCreate((record) => {
        record.address.set(address);
        record.signType = input.signType;
        record.message = input.message ?? null;
        record.dapp = input.dapp ?? null;
      });

      await this.database.batch(record);
      return record;
    });

    if (input.signType !== SignType.TX) {
      this.eventBus?.emit('signature/changed', {
        addressId: address.id,
        signatureId: signature.id,
        reason: 'created',
      });
    }

    return signature.id;
  }

  async linkTransaction(params: { signatureId: string; txId: string }): Promise<void> {
    try {
      const event = await this.database.write(async () => {
        const signature = await this.database.get<Signature>(TableName.Signature).find(params.signatureId);
        const tx = await this.database.get<Tx>(TableName.Tx).find(params.txId);

        await signature.update((record) => {
          record.tx.set(tx);
        });

        return {
          addressId: signature.address.id,
          signatureId: signature.id,
          reason: 'tx-linked' as const,
          txId: tx.id,
        };
      });

      this.eventBus?.emit('signature/changed', event);
    } catch (error) {
      this.logger?.warn('SigningHistoryService:transaction-link-failed', { ...params, error });
    }
  }

  async count(params: { addressId: string; filter?: SignatureFilterOption }): Promise<number> {
    return this.database
      .get<Signature>(TableName.Signature)
      .query(...this.getFilterClauses(params.addressId, params.filter))
      .fetchCount();
  }

  async list(params: { addressId: string; filter?: SignatureFilterOption; limit?: number; offset?: number }): Promise<ISigningHistoryEntry[]> {
    const clauses = this.getFilterClauses(params.addressId, params.filter);
    clauses.push(Q.sortBy('created_at', Q.desc), Q.sortBy('id', Q.desc));

    if (typeof params.limit === 'number') clauses.push(Q.take(params.limit));
    if (typeof params.offset === 'number') clauses.push(Q.skip(params.offset));

    const rows = await this.database
      .get<Signature>(TableName.Signature)
      .query(...clauses)
      .fetch();

    const txIds = Array.from(new Set(rows.map((signature) => signature.tx.id).filter((id): id is string => !!id)));
    const txs = txIds.length
      ? await this.database
          .get<Tx>(TableName.Tx)
          .query(Q.where('id', Q.oneOf(txIds)))
          .fetch()
      : [];
    const txMap = new Map<string, SigningHistoryTransaction>(txs.map((tx) => [tx.id, { id: tx.id, method: tx.method }]));

    return rows.map((signature) => this.toInterface(signature, txMap));
  }

  private getFilterClauses(addressId: string, filter = SignatureFilterOption.All): Q.Clause[] {
    const clauses: Q.Clause[] = [Q.where('address_id', addressId)];
    if (filter === SignatureFilterOption.Transactions) {
      clauses.push(Q.where('sign_type', SignType.TX));
    } else if (filter === SignatureFilterOption.Message) {
      clauses.push(Q.where('sign_type', Q.notEq(SignType.TX)));
    }
    return clauses;
  }

  private toInterface(signature: Signature, txs: ReadonlyMap<string, SigningHistoryTransaction>): ISigningHistoryEntry {
    const txId = signature.tx.id || null;

    return {
      id: signature.id,
      addressId: signature.address.id,
      txId,
      dapp: signature.dapp,
      tx: txId ? (txs.get(txId) ?? null) : null,
      signType: signature.signType,
      message: signature.message ?? null,
      createdAt: signature.createdAt.getTime(),
    };
  }

  private async findAddress(addressId: string): Promise<Address> {
    try {
      return await this.database.get<Address>(TableName.Address).find(addressId);
    } catch {
      throw new CoreError({
        code: SIGNING_HISTORY_ADDRESS_NOT_FOUND,
        message: 'Address not found in database.',
        context: { addressId },
      });
    }
  }
}
