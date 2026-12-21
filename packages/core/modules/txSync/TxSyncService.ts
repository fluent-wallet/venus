import type { Address } from '@core/database/models/Address';
import { findNetworkByCaip2ChainId } from '@core/database/models/Network/find';
import type { Tx } from '@core/database/models/Tx';
import { FINALIZED_TX_STATUSES, NOT_FINALIZED_TX_STATUSES, TxStatus } from '@core/database/models/Tx/type';
import TableName from '@core/database/TableName';
import type { TransactionService } from '@core/services/transaction';
import type { IChainProvider } from '@core/types';
import type { Database } from '@nozbe/watermelondb';
import { Q } from '@nozbe/watermelondb';
import type { CoreEventMap, EventBus } from '../eventBus';
import { createTxSyncDriver, type TxSyncDriver } from './TxSyncDriver';
import { type NonceGroup, syncNonceGroup, type TxSyncUpdate } from './TxSyncEngine';

const HIGH_PRIORITY_TX_STATUSES = new Set<TxStatus>([TxStatus.WAITTING, TxStatus.DISCARDED, TxStatus.PENDING]);
const BACKGROUND_TX_STATUSES = new Set<TxStatus>([TxStatus.EXECUTED, TxStatus.CONFIRMED, TxStatus.TEMP_REPLACED]);

export type TxSyncPollKind = 'high' | 'background' | 'idle';

export type TxSyncRefreshResult = {
  nextPollKind: TxSyncPollKind;
  hasHighPriorityWork: boolean;
  hasBackgroundWork: boolean;
  processedFamilyCount: number;
  updatedTxIds: string[];
};

export type TxSyncActiveKey = {
  key: { addressId: string; networkId: string };
  nextPollKind: Exclude<TxSyncPollKind, 'idle'>;
};

export type TxSyncServiceOptions = {
  db: Database;
  transactionService: Pick<TransactionService, 'isResendBlocked'>;
  now: () => number;
  eventBus?: EventBus<CoreEventMap>;
};

export class TxSyncService {
  private readonly db: Database;
  private readonly transactionService: TxSyncServiceOptions['transactionService'];
  private readonly now: () => number;
  private readonly eventBus?: EventBus<CoreEventMap>;

  constructor(options: TxSyncServiceOptions) {
    this.db = options.db;
    this.transactionService = options.transactionService;
    this.now = options.now;
    this.eventBus = options.eventBus;
  }

  private summarizeWorkStatuses(statuses: Iterable<TxStatus>): Pick<TxSyncRefreshResult, 'nextPollKind' | 'hasHighPriorityWork' | 'hasBackgroundWork'> {
    let hasHighPriorityWork = false;
    let hasBackgroundWork = false;

    for (const status of statuses) {
      if (HIGH_PRIORITY_TX_STATUSES.has(status)) {
        hasHighPriorityWork = true;
        continue;
      }

      if (BACKGROUND_TX_STATUSES.has(status)) {
        hasBackgroundWork = true;
      }
    }

    const nextPollKind: TxSyncPollKind = hasHighPriorityWork ? 'high' : hasBackgroundWork ? 'background' : 'idle';
    return { nextPollKind, hasHighPriorityWork, hasBackgroundWork };
  }

  async refreshKey(params: { addressId: string; networkId: string; provider: IChainProvider }): Promise<TxSyncRefreshResult> {
    const { addressId, networkId, provider } = params;
    const address = await this.db.get<Address>(TableName.Address).find(addressId);
    const txs = await this.queryTxsByAddress(addressId);
    const groups = await this.selectNonceGroups(txs);
    const driver = createTxSyncDriver(provider);
    const byId = new Map(txs.map((tx) => [tx.id, tx]));

    let processedFamilyCount = 0;
    let updatedTxIds: string[] = [];
    for (const group of groups) {
      processedFamilyCount++;
      const updates = await syncNonceGroup(driver, address.address, group);
      // A future nonce must not block finality checks for an earlier transaction.
      if (!updates.length) continue;

      const [latest] = updates;
      if (latest.status === TxStatus.DISCARDED) {
        const tx = byId.get(latest.txId);
        if (tx && (await this.resendIfCurrent(driver, tx, group.nonce))) {
          latest.status = TxStatus.PENDING;
          latest.resentAt = new Date(this.now());
        }
      }

      updatedTxIds = await this.applyUpdates(updates, byId, group.hiddenTxIds);
      break;
    }

    if (updatedTxIds.length) {
      this.eventBus?.emit('tx/updated', {
        key: { addressId, networkId },
        txIds: updatedTxIds,
        timestampMs: this.now(),
      });
    }
    return { ...this.summarizeWorkStatuses(txs.map((tx) => tx.status)), processedFamilyCount, updatedTxIds };
  }

  private async applyUpdates(updates: TxSyncUpdate[], byId: Map<string, Tx>, hiddenAtStart: Set<string>): Promise<string[]> {
    const changed: Tx[] = [];
    await this.db.write(async () => {
      for (const update of updates) {
        const tx = byId.get(update.txId);
        if (!tx) continue;
        // A replacement may have been saved while the node was responding.
        if (tx.isTempReplacedByInner && !hiddenAtStart.has(tx.id) && !update.receipt) continue;
        const hidden = update.hiddenByReplacement ?? !!tx.isTempReplacedByInner;
        if (!update.resentAt && !update.receipt && tx.status === update.status && hidden === !!tx.isTempReplacedByInner) continue;

        changed.push(
          tx.prepareUpdate((record) => {
            record.status = update.status;
            record.isTempReplacedByInner = hidden || null;
            record.executedStatus = update.executedStatus ?? null;
            record.receipt = update.receipt ?? null;
            record.executedAt = update.executedAt ?? null;
            record.err = update.err ?? null;
            record.errorType = update.errorType ?? null;
            if (FINALIZED_TX_STATUSES.includes(update.status)) record.raw = null;
            if (update.resentAt) {
              record.resendAt = update.resentAt;
              record.resendCount = (record.resendCount ?? 0) + 1;
            }
          }),
        );
      }
      if (changed.length) await this.db.batch(...changed);
    });

    return changed.map((tx) => tx.id);
  }

  private async resendIfCurrent(driver: TxSyncDriver, tx: Tx, nonce: number): Promise<boolean> {
    if (!tx.raw || this.transactionService.isResendBlocked(tx.id)) return false;
    if (driver.canResend) {
      const payload = await tx.txPayload;
      if (!(await driver.canResend(payload.epochHeight))) return false;
    }

    const latestForNonce = this.db
      .get<Tx>(TableName.Tx)
      .query(
        Q.where('address_id', tx.address.id),
        Q.on(TableName.TxPayload, 'nonce', nonce),
        Q.where('status', Q.oneOf(NOT_FINALIZED_TX_STATUSES)),
        Q.where('is_temp_replaced', Q.notEq(true)),
        Q.sortBy('send_at', Q.desc),
        Q.sortBy('created_at', Q.desc),
        Q.take(1),
      );

    // Order this lookup with replacement writes so a stale read cannot outlive the resend block.
    const [latest] = await this.db.read(() => latestForNonce.fetch());
    if (latest?.id !== tx.id || !latest.raw || this.transactionService.isResendBlocked(tx.id)) return false;
    await driver.sendRawTransaction(latest.raw);
    return true;
  }

  // A replacement hides the original in Activity, but either hash can still be mined.
  private async queryTxsByAddress(addressId: string): Promise<Tx[]> {
    return await this.db
      .get<Tx>(TableName.Tx)
      .query(
        Q.where('address_id', addressId),
        Q.where('status', Q.oneOf(NOT_FINALIZED_TX_STATUSES)),
        Q.sortBy('send_at', Q.desc),
        Q.sortBy('created_at', Q.desc),
      )
      .fetch();
  }

  private async selectNonceGroups(txs: Tx[]): Promise<NonceGroup[]> {
    const payloads = await Promise.all(txs.map((tx) => tx.txPayload));
    const groups = new Map<number, NonceGroup>();
    const pending = new Set<number>();

    for (const [index, tx] of txs.entries()) {
      const nonce = payloads[index]?.nonce;
      if (typeof nonce !== 'number' || !tx.hash) continue;

      const group: NonceGroup = groups.get(nonce) ?? { nonce, transactions: [], hiddenTxIds: new Set() };
      group.transactions.push({ txId: tx.id, hash: tx.hash });
      if (tx.isTempReplacedByInner) group.hiddenTxIds.add(tx.id);
      groups.set(nonce, group);
      if (HIGH_PRIORITY_TX_STATUSES.has(tx.status)) pending.add(nonce);
    }

    const ordered = Array.from(groups.values()).sort((a, b) => a.nonce - b.nonce);
    const firstPending = ordered.find((group) => pending.has(group.nonce));
    const firstBackground = ordered.find((group) => !pending.has(group.nonce));
    return [firstPending, firstBackground].filter((group): group is NonceGroup => group !== undefined);
  }

  async scanActiveKeys(): Promise<TxSyncActiveKey[]> {
    const rows = await this.db
      .get<Tx>(TableName.Tx)
      .query(Q.where('status', Q.oneOf(NOT_FINALIZED_TX_STATUSES)))
      .fetch();

    const statusesByAddress = new Map<string, TxStatus[]>();

    for (const tx of rows) {
      const statuses = statusesByAddress.get(tx.address.id) ?? [];
      statuses.push(tx.status);
      statusesByAddress.set(tx.address.id, statuses);
    }

    const keys = await Promise.all(
      Array.from(statusesByAddress, async ([addressId, statuses]): Promise<TxSyncActiveKey | null> => {
        const summary = this.summarizeWorkStatuses(statuses);
        if (summary.nextPollKind === 'idle') return null;

        const address = await this.db.get<Address>(TableName.Address).find(addressId);
        const network = await findNetworkByCaip2ChainId(this.db, address.caip2ChainId);
        if (!network) throw new Error(`Chain ${address.caip2ChainId} is not configured.`);

        return {
          key: { addressId, networkId: network.id },
          nextPollKind: summary.nextPollKind,
        };
      }),
    );

    return keys.filter((entry): entry is TxSyncActiveKey => entry !== null);
  }
}
