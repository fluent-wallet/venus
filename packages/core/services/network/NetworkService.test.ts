import 'reflect-metadata';

import type { Database } from '@core/database';
import type { Network } from '@core/database/models/Network';
import TableName from '@core/database/TableName';
import { mockDatabase } from '@core/database/testUtils/mockDatabases';
import { CORE_IDENTIFIERS } from '@core/di';
import { type CoreEventMap, InMemoryEventBus } from '@core/modules/eventBus';
import type { RuntimeConfig } from '@core/runtime/types';
import { seedNetwork } from '@core/testUtils/fixtures';
import { Networks, NetworkType } from '@core/utils/consts';
import { Container } from 'inversify';
import { NetworkService } from './NetworkService';

describe('NetworkService', () => {
  let container: Container;
  let database: Database;
  let service: NetworkService;
  let eventBus: InMemoryEventBus<CoreEventMap>;
  let runtimeConfig: RuntimeConfig;

  beforeEach(() => {
    container = new Container({ defaultScope: 'Transient' });
    database = mockDatabase();
    eventBus = new InMemoryEventBus<CoreEventMap>();
    runtimeConfig = { networks: { availableCaip2ChainIds: Object.values(Networks).map((network) => network.caip2ChainId) } };

    container.bind<Database>(CORE_IDENTIFIERS.DB).toConstantValue(database);
    container.bind(CORE_IDENTIFIERS.EVENT_BUS).toConstantValue(eventBus);
    container.bind(CORE_IDENTIFIERS.CONFIG).toConstantValue(runtimeConfig);
    container.bind(NetworkService).toSelf();

    service = container.get(NetworkService);
  });

  afterEach(() => {
    container.unbindAll();
  });

  it('returns all networks as plain objects', async () => {
    const { network } = await seedNetwork(database, { selected: true });

    const result = await service.getAllNetworks();

    expect(result).toHaveLength(1);

    expect(result[0]).toMatchObject({
      id: network.id,
      name: network.name,
      endpoint: network.endpoint,
      netId: network.netId,
      chainId: network.chainId,
      caip2ChainId: network.caip2ChainId,
      networkType: network.networkType,
      chainType: network.chainType,
      selected: true,
    });
  });

  it('returns the selected network when one exists', async () => {
    const first = await seedNetwork(database, { selected: false });
    const second = await seedNetwork(database, { selected: true });

    const result = await service.getCurrentNetwork();

    expect(result.id).toBe(second.network.id);
    expect(result.selected).toBe(true);

    const records = await database.get<Network>(TableName.Network).query().fetch();
    const firstRecord = records.find((n) => n.id === first.network.id);
    const secondRecord = records.find((n) => n.id === second.network.id);

    expect(firstRecord).toBeDefined();
    expect(secondRecord).toBeDefined();
    expect(firstRecord?.selected).toBe(false);
    expect(secondRecord?.selected).toBe(true);
  });

  it('uses the Conflux mainnets as defaults when a testnet is selected', async () => {
    await seedNetwork(database, { definitionKey: 'Ethereum Mainnet' });
    const { network: espace } = await seedNetwork(database, { definitionKey: 'Conflux eSpace' });
    const { network: conflux } = await seedNetwork(database, { definitionKey: 'Conflux Mainnet' });
    await seedNetwork(database, { definitionKey: 'Conflux Testnet', selected: true });

    await expect(service.getDefaultNetwork(NetworkType.Ethereum)).resolves.toMatchObject({ id: espace.id });
    await expect(service.getDefaultNetwork(NetworkType.Conflux)).resolves.toMatchObject({ id: conflux.id });
  });

  it('auto selects a fallback network when none is selected', async () => {
    const { network } = await seedNetwork(database, { selected: false });

    const results = await Promise.all([service.getCurrentNetwork(), service.getCurrentNetwork()]);

    expect(results).toEqual([expect.objectContaining({ id: network.id, selected: true }), expect.objectContaining({ id: network.id, selected: true })]);
    expect(network.selected).toBe(true);
  });

  it('throws when no networks are configured', async () => {
    await expect(service.getCurrentNetwork()).rejects.toThrow('No networks configured.');
  });

  it('serializes network switches and emits each committed selection once', async () => {
    await seedNetwork(database, { definitionKey: 'Conflux Testnet', selected: true });
    const { network: second } = await seedNetwork(database, { definitionKey: 'Ethereum Mainnet' });
    const { network: third } = await seedNetwork(database, { definitionKey: 'eSpace Testnet' });
    const events: CoreEventMap['network/current-changed'][] = [];
    eventBus.on('network/current-changed', (payload) => {
      events.push(payload);
    });

    await Promise.all([service.switchNetwork(second.id), service.switchNetwork(third.id), service.switchNetwork(third.id)]);

    const records = await database.get<Network>(TableName.Network).query().fetch();
    expect(records.filter((record) => record.selected).map((record) => record.id)).toEqual([third.id]);
    expect(events.map(({ network }) => [network.id, network.selected])).toEqual([
      [second.id, true],
      [third.id, true],
    ]);
  });

  it('throws when switching to a non-existent network', async () => {
    await seedNetwork(database, { selected: true });

    await expect(service.switchNetwork('missing-network-id')).rejects.toThrow('Network missing-network-id not found.');
  });

  it('updates the current endpoint of a network', async () => {
    const { network } = await seedNetwork(database, { selected: true });

    const newEndpoint = 'https://example.com/rpc';
    await service.updateEndpoint(network.id, newEndpoint);

    const record = await database.get<Network>(TableName.Network).find(network.id);
    expect(record.endpoint).toBe(newEndpoint);
  });

  it('adds endpoint entries and prevents duplicates', async () => {
    const { network } = await seedNetwork(database, { selected: true });

    const first = await service.addEndpoint(network.id, {
      endpoint: 'https://example.com/rpc-1',
      type: 'outer',
    });

    expect(first).toBe(true);

    const recordAfterFirst = await database.get<Network>(TableName.Network).find(network.id);
    expect(recordAfterFirst.endpointsList).toEqual([{ endpoint: 'https://example.com/rpc-1', type: 'outer' }]);

    const second = await service.addEndpoint(network.id, {
      endpoint: 'https://example.com/rpc-1',
      type: 'outer',
    });

    expect(second).toBe(false);

    const recordAfterSecond = await database.get<Network>(TableName.Network).find(network.id);
    expect(recordAfterSecond.endpointsList).toEqual([{ endpoint: 'https://example.com/rpc-1', type: 'outer' }]);
  });

  it('removes endpoint entries that are not the current endpoint', async () => {
    const { network } = await seedNetwork(database, { selected: true });

    const removableEndpoint = 'https://example.com/removable';
    await service.addEndpoint(network.id, {
      endpoint: removableEndpoint,
      type: 'outer',
    });

    const removed = await service.removeEndpoint(network.id, removableEndpoint);
    expect(removed).toBe(true);

    const record = await database.get<Network>(TableName.Network).find(network.id);
    expect(record.endpointsList.some((item) => item.endpoint === removableEndpoint)).toBe(false);
  });

  it('returns false when removing an endpoint that does not exist', async () => {
    const { network } = await seedNetwork(database, { selected: true });

    const removed = await service.removeEndpoint(network.id, 'https://not-in-list.com');
    expect(removed).toBe(false);

    const record = await database.get<Network>(TableName.Network).find(network.id);
    expect(record.endpointsList).toEqual([]);
  });
});
