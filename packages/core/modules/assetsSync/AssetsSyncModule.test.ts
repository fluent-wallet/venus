import 'reflect-metadata';
import { ChainRegistry } from '@core/chains';
import type { Database } from '@core/database';
import { AssetType } from '@core/database/models/Asset';
import type { Network } from '@core/database/models/Network';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import { CHAIN_PROVIDER_NOT_FOUND } from '@core/errors';
import type { CoreEventMap, EventBus } from '@core/modules/eventBus';
import { EventBusModule } from '@core/modules/eventBus';
import { ModuleManager } from '@core/runtime/ModuleManager';
import { NetworkService } from '@core/services';
import { createTestAccount } from '@core/testUtils/fixtures';
import { createPassthroughTestCryptoTool, createSilentLogger, mockDatabase } from '@core/testUtils/mocks';
import { Container } from 'inversify';
import { AuthModule } from '../auth';
import { createCryptoToolModule } from '../crypto';
import { createDbModule, DbBootstrapModule } from '../db';
import { ServicesModule } from '../services';
import { AssetsSyncModule } from './AssetsSyncModule';
import { AssetsSyncService } from './AssetsSyncService';

describe('AssetsSyncModule', () => {
  it('deduplicates manual refreshes and emits serializable success or failure events', async () => {
    const container = new Container({ defaultScope: 'Singleton' });
    const database = mockDatabase();

    const manager = new ModuleManager({
      logger: createSilentLogger(),
      container,
      config: {
        networks: { availableCaip2ChainIds: ['conflux:cfxtest'] },
        eventBus: { assertSerializable: true },
        sync: { assets: { pollIntervalMs: 0 } },
      },
    });

    manager.register([
      EventBusModule,
      AuthModule,
      createDbModule({ database }),
      DbBootstrapModule,
      createCryptoToolModule({ cryptoTool: createPassthroughTestCryptoTool() }),
      ServicesModule,
      AssetsSyncModule,
    ]);
    await manager.start();

    try {
      const db = container.get<Database>(CORE_IDENTIFIERS.DB);

      const networkService = container.get(NetworkService);
      const configured = await networkService.getNetworkByCaip2ChainId('conflux:cfxtest');
      if (!configured) throw new Error('Missing builtin Core testnet.');
      const network = await db.get<Network>(TableName.Network).find(configured.id);
      const assetRule = await network.defaultAssetRule;
      await networkService.switchNetwork(network.id);

      if (!assetRule) throw new Error('Missing builtin asset rule.');
      const { address } = await createTestAccount(db, { network, assetRule, selected: true });

      const chainRegistry = container.get(ChainRegistry);
      const provider = chainRegistry.get(network.chainId, network.networkType);
      if (!provider) {
        throw new Error('Test setup error: missing chain provider in ChainRegistry.');
      }

      jest.spyOn(provider, 'readFungibleAssetBalances').mockResolvedValue(['0xde0b6b3a7640000']);

      const eventBus = container.get<EventBus<CoreEventMap>>(CORE_IDENTIFIERS.EVENT_BUS);
      const succeeded: CoreEventMap['assets-sync/succeeded'][] = [];
      const failed: CoreEventMap['assets-sync/failed'][] = [];
      eventBus.on('assets-sync/succeeded', (payload) => {
        succeeded.push(payload);
      });
      eventBus.on('assets-sync/failed', (payload) => {
        failed.push(payload);
      });

      const service = container.get(AssetsSyncService);

      const p1 = service.refreshCurrent({ reason: 'manual' });
      const p2 = service.refreshCurrent({ reason: 'manual' });
      await Promise.all([p1, p2]);

      expect(succeeded).toHaveLength(1);
      expect(succeeded[0].snapshot.assets).toHaveLength(1);
      expect(succeeded[0].snapshot.assets[0].type).toBe(AssetType.Native);
      expect(succeeded[0].snapshot.assets[0].balance).toBe('1');
      expect(succeeded[0].key).toEqual({ addressId: address.id });

      chainRegistry.clear();
      await service.refreshCurrent({ reason: 'manual' });
      expect(failed).toHaveLength(1);
      expect(failed[0].key).toEqual({ addressId: address.id });
      expect(failed[0].error.code).toBe(CHAIN_PROVIDER_NOT_FOUND);
    } finally {
      await manager.stop();
    }
  });
});
