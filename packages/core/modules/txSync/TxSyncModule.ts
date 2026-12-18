import { ChainRegistry } from '@core/chains';
import type { Database } from '@core/database';
import type { Address } from '@core/database/models/Address';
import { findNetworkByCaip2ChainId } from '@core/database/models/Network/find';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import { CHAIN_PROVIDER_NOT_FOUND, CoreError } from '@core/errors';
import type { RuntimeContext, RuntimeModule, TxSyncRuntimeConfig } from '@core/runtime/types';
import { AccountService } from '@core/services/account';
import { AddressService } from '@core/services/address';
import { NetworkService } from '@core/services/network';
import { TransactionService } from '@core/services/transaction';
import type { CoreEventMap, EventBus } from '../eventBus';
import { EVENT_BUS_MODULE_ID, SERVICES_MODULE_ID, TX_SYNC_MODULE_ID } from '../ids';
import { TxSyncScheduler } from './TxSyncScheduler';
import { TxSyncService } from './TxSyncService';

const readTxSyncConfig = (context: RuntimeContext): Required<TxSyncRuntimeConfig> => {
  const tx = context.config.sync?.tx ?? {};

  const globalConcurrency = typeof tx.globalConcurrency === 'number' && tx.globalConcurrency > 0 ? tx.globalConcurrency : 4;
  const highPriorityPollIntervalMs =
    typeof tx.highPriorityPollIntervalMs === 'number' && tx.highPriorityPollIntervalMs > 0 ? tx.highPriorityPollIntervalMs : 3_000;
  const backgroundPollIntervalMs = typeof tx.backgroundPollIntervalMs === 'number' && tx.backgroundPollIntervalMs > 0 ? tx.backgroundPollIntervalMs : 60_000;
  const scanIntervalMs = typeof tx.scanIntervalMs === 'number' && tx.scanIntervalMs > 0 ? tx.scanIntervalMs : 60_000;

  return { globalConcurrency, highPriorityPollIntervalMs, backgroundPollIntervalMs, scanIntervalMs };
};

export const TxSyncModule: RuntimeModule = {
  id: TX_SYNC_MODULE_ID,
  dependencies: [EVENT_BUS_MODULE_ID, SERVICES_MODULE_ID],

  register: (context) => {
    const { container } = context;
    if (container.isBound(TxSyncScheduler)) return;

    const { globalConcurrency, highPriorityPollIntervalMs, backgroundPollIntervalMs, scanIntervalMs } = readTxSyncConfig(context);

    const db = container.get<Database>(CORE_IDENTIFIERS.DB);
    const eventBus = container.get<EventBus<CoreEventMap>>(CORE_IDENTIFIERS.EVENT_BUS);

    const accountService = container.get(AccountService);
    const networkService = container.get(NetworkService);

    const service = new TxSyncService({ db, now: context.now, eventBus, transactionService: container.get(TransactionService) });

    const chainRegistry = container.get(ChainRegistry);

    const getProvider = async (key: { addressId: string; networkId: string }) => {
      const address = await db.get<Address>(TableName.Address).find(key.addressId);
      const network = await findNetworkByCaip2ChainId(db, address.caip2ChainId);
      if (!network) throw new Error(`Chain ${address.caip2ChainId} is not configured.`);

      if (network.id !== key.networkId) {
        throw new Error(`TxSyncModule:getProvider key mismatch: chain networkId=${network.id} key.networkId=${key.networkId}`);
      }

      const provider = chainRegistry.getByCaip2ChainId(address.caip2ChainId);
      if (!provider) {
        throw new CoreError({
          code: CHAIN_PROVIDER_NOT_FOUND,
          message: 'Chain provider not found.',
          context: { addressId: key.addressId, networkId: key.networkId, chainId: network.chainId, networkType: network.networkType },
        });
      }

      return provider;
    };
    container.bind(TxSyncService).toConstantValue(service);

    container.bind(TxSyncScheduler).toConstantValue(
      new TxSyncScheduler({
        eventBus,
        accountService,
        addressService: container.get(AddressService),
        networkService,
        txSyncService: service,
        getProvider,
        scheduler: context.scheduler,
        now: context.now,
        logger: context.logger,
        globalConcurrency,
        highPriorityPollIntervalMs,
        backgroundPollIntervalMs,
        scanIntervalMs,
      }),
    );
  },

  start: ({ container }) => {
    if (!container.isBound(TxSyncScheduler)) return;
    container.get(TxSyncScheduler).start();
  },

  stop: ({ container }) => {
    if (!container.isBound(TxSyncScheduler)) return;
    container.get(TxSyncScheduler).stop();
  },
};
