import 'reflect-metadata';
import { CORE_IDENTIFIERS } from '@core/di';
import { Container } from 'inversify';
import { BrowserHistoryService } from './BrowserHistoryService';
import { BrowserTabsService } from './BrowserTabsService';
import { KeyValueStorageService } from './KeyValueStorageService';
import { WalletMaintenanceService } from './WalletMaintenanceService';

function createServices() {
  const values = new Map<string, unknown>();
  const storage = {
    get: jest.fn(async (key: string) => values.get(key)),
    set: jest.fn(async (key: string, value: unknown) => {
      values.set(key, value);
    }),
    remove: jest.fn(async (key: string) => {
      values.delete(key);
    }),
  };
  const container = new Container();
  container.bind(KeyValueStorageService).toConstantValue(storage as unknown as KeyValueStorageService);
  container.bind(BrowserHistoryService).toSelf().inSingletonScope();
  container.bind(BrowserTabsService).toSelf().inSingletonScope();
  return { service: container.get(BrowserHistoryService), container, storage };
}

describe('BrowserHistoryService', () => {
  it('keeps the most recent 20 full URLs and preserves the icon when revisiting a page', async () => {
    const { service } = createServices();
    for (let index = 0; index < 21; index++) {
      await service.add({ url: `https://example.com/#/page-${index}`, title: `Page ${index}` });
    }
    const url = 'https://example.com/#/page-5';
    await service.updateIcon(url, 'https://example.com/icon.svg');
    await service.add({ url, title: 'Updated title' });

    const history = await service.list();
    expect(history).toHaveLength(20);
    expect(history[0]).toMatchObject({ url, title: 'Updated title', iconUrl: 'https://example.com/icon.svg' });
    expect(history.filter((item) => item.url === url)).toHaveLength(1);
    expect(history[1].url).toBe('https://example.com/#/page-20');
    expect(history.at(-1)?.url).toBe('https://example.com/#/page-1');
  });

  it('preserves concurrent changes and permits later writes after a failed update', async () => {
    const { service, storage } = createServices();
    const first = 'https://first.example/';
    const second = 'https://second.example/';
    await Promise.all([
      service.add({ url: first, title: 'First' }),
      service.add({ url: second, title: 'Second' }),
      service.updateIcon(first, 'https://first.example/icon.png'),
      service.remove(second),
    ]);
    expect(await service.list()).toEqual([expect.objectContaining({ url: first, iconUrl: 'https://first.example/icon.png' })]);

    storage.set.mockRejectedValueOnce(new Error('Write failed'));
    await expect(service.add({ url: 'https://failed.example/', title: 'Failed' })).rejects.toThrow('Write failed');
    await service.add({ url: second, title: 'Second' });
    expect((await service.list()).map((item) => item.url)).toEqual([second, first]);
  });

  it('does not restore a deleted history entry when its delayed icon arrives', async () => {
    const { service } = createServices();
    const url = 'https://example.com/';
    await service.add({ url, title: 'Example' });
    await service.remove(url);
    await service.updateIcon(url, 'https://example.com/icon.svg');
    await expect(service.list()).resolves.toEqual([]);
  });

  it('clears history with all wallet data and preserves partial cleanup behavior', async () => {
    const { service, container, storage } = createServices();
    container.bind(WalletMaintenanceService).toSelf();
    container.bind(CORE_IDENTIFIERS.DB).toConstantValue({
      get: () => ({ query: () => ({ fetch: async () => [] }) }),
      write: async (work: () => Promise<void>) => work(),
      localStorage: storage,
    });
    await service.add({ url: 'https://example.com/', title: 'Example' });
    const tabs = container.get(BrowserTabsService);
    await tabs.save({ tabs: [{ id: 'first', url: 'https://example.com/' }], activeTabId: 'first' });
    const maintenance = container.get(WalletMaintenanceService);

    await maintenance.clearWalletData({ tables: [] });
    expect(await service.list()).toHaveLength(1);
    expect((await tabs.get()).tabs).toHaveLength(1);
    await maintenance.clearWalletData();
    await expect(service.list()).resolves.toEqual([]);
    await expect(tabs.get()).resolves.toEqual({ tabs: [], activeTabId: null });
  });
});
