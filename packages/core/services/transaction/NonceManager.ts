import { isEpochHeightInRange } from '@core/chains/utils/confluxTransaction';
import type { Database } from '@core/database';
import type { Tx } from '@core/database/models/Tx';
import { EXECUTED_TX_STATUSES, NOT_FINALIZED_TX_STATUSES, TxStatus } from '@core/database/models/Tx/type';
import type { TxPayload } from '@core/database/models/TxPayload';
import TableName from '@core/database/TableName';
import type { IChainProvider } from '@core/types';
import { Q } from '@nozbe/watermelondb';

const TRACKED_STATUSES = [...NOT_FINALIZED_TX_STATUSES, TxStatus.FINALIZED];

type NonceContext = { database: Database; chainProvider: IChainProvider; from: string; currentEpoch?: number };

export type NonceReservation = {
  nonce: number;
  finishSigning: () => void;
  release: () => void;
};

export class NonceManager {
  private readonly signingBySender = new Map<string, Promise<void>>();
  private readonly inFlight = new Set<{ senderKey: string; nonce: number }>();

  constructor(private readonly blockedResends: ReadonlySet<string>) {}

  async getNextNonce(context: NonceContext): Promise<number> {
    const { database, chainProvider, from } = context;
    const senderKey = chainProvider.getAddressComparisonKey(from);
    const nodeNonce = await chainProvider.getNonce(from);

    // A broadcast moves from memory to history. Read both before another write can run.
    return database.read(async () => {
      const { firstCandidate, occupied } = await this.readLocalNonces(context, nodeNonce);
      for (const entry of this.inFlight) {
        if (entry.senderKey === senderKey) occupied.add(entry.nonce);
      }

      let next = firstCandidate;
      while (occupied.has(next)) next++;
      return next;
    });
  }

  async reserveForSend(context: NonceContext, requestedNonce?: number): Promise<NonceReservation> {
    const senderKey = context.chainProvider.getAddressComparisonKey(context.from);
    if (requestedNonce !== undefined) {
      return this.trackNonce(senderKey, requestedNonce);
    }

    const unlock = await this.acquireSigningLock(senderKey);
    try {
      const nonce = await this.getNextNonce(context);
      return this.trackNonce(senderKey, nonce, unlock);
    } catch (error) {
      unlock();
      throw error;
    }
  }

  private trackNonce(senderKey: string, nonce: number, unlock?: () => void): NonceReservation {
    // Replacements can share a nonce. Each send releases only its own entry.
    const entry = { senderKey, nonce };
    this.inFlight.add(entry);

    const finishSigning = () => {
      unlock?.();
      unlock = undefined;
    };

    return {
      nonce,
      finishSigning,
      release: () => {
        finishSigning();
        this.inFlight.delete(entry);
      },
    };
  }

  private async acquireSigningLock(senderKey: string) {
    const previous = this.signingBySender.get(senderKey);
    const { promise, resolve } = Promise.withResolvers<void>();
    this.signingBySender.set(senderKey, promise);
    await previous;

    return () => {
      if (this.signingBySender.get(senderKey) === promise) this.signingBySender.delete(senderKey);
      resolve();
    };
  }

  private async readLocalNonces(context: NonceContext, nodeNonce: number) {
    const { transactions, payloadById } = await loadSenderTransactions(context, nodeNonce);
    const sender = context.from.toLowerCase();
    const occupied = new Set<number>();
    const seenAddressNonces = new Set<string>();
    let firstCandidate = nodeNonce;

    for (const tx of transactions) {
      const payload = payloadById.get(tx.txPayload.id);
      if (payload?.nonce == null || (payload.from && payload.from.toLowerCase() !== sender)) continue;

      const { nonce } = payload;
      if (EXECUTED_TX_STATUSES.includes(tx.status)) {
        firstCandidate = Math.max(firstCandidate, nonce + 1);
        continue;
      }

      // TxSync only resends the newest visible transaction for each address record and nonce.
      const key = `${tx.address.id}:${nonce}`;
      const isLatest = !seenAddressNonces.has(key);
      seenAddressNonces.add(key);

      if (context.currentEpoch !== undefined) {
        if (payload.epochHeight && !isEpochHeightInRange(payload.epochHeight, context.currentEpoch)) continue;
        // Without an epoch, sync cannot resend a discarded transaction.
        if (!payload.epochHeight && tx.status === TxStatus.DISCARDED) continue;
      }

      const pending = tx.status === TxStatus.PENDING || tx.status === TxStatus.WAITTING;
      const canResend = tx.status === TxStatus.DISCARDED && isLatest && !!tx.hash && !!tx.raw && !this.blockedResends.has(tx.id);
      if (pending || canResend) occupied.add(nonce);
    }

    return { firstCandidate, occupied };
  }
}

async function loadSenderTransactions({ database, chainProvider, from }: NonceContext, nodeNonce: number) {
  const transactions = await database
    .get<Tx>(TableName.Tx)
    .query(
      Q.on(TableName.Address, [Q.where('caip2_chain_id', chainProvider.caip2ChainId), Q.where('address', Q.like(from))]),
      Q.on(TableName.TxPayload, 'nonce', Q.gte(nodeNonce)),
      Q.where('status', Q.oneOf(TRACKED_STATUSES)),
      Q.where('is_temp_replaced', Q.notEq(true)),
      Q.sortBy('send_at', Q.desc),
      Q.sortBy('created_at', Q.desc),
    )
    .fetch();

  const payloadById = new Map<string, TxPayload>();
  if (transactions.length) {
    const ids = transactions.map((tx) => tx.txPayload.id);
    const payloads = await database
      .get<TxPayload>(TableName.TxPayload)
      .query(Q.where('id', Q.oneOf(ids)))
      .fetch();
    for (const payload of payloads) payloadById.set(payload.id, payload);
  }
  return { transactions, payloadById };
}
