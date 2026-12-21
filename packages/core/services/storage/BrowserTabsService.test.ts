import 'reflect-metadata';
import { Container } from 'inversify';
import { BrowserTabsService, type BrowserTabsState } from './BrowserTabsService';
import { KeyValueStorageService } from './KeyValueStorageService';

it('saves tab changes in order and lets wallet cleanup finish after pending saves', async () => {
  let saved: BrowserTabsState | undefined;
  let finishFirstSave: () => void = () => undefined;
  const firstSave = new Promise<void>((resolve) => {
    finishFirstSave = resolve;
  });
  const storage = {
    get: jest.fn(async () => saved),
    set: jest.fn(async (_key: string, state: BrowserTabsState) => {
      saved = state;
    }),
  };
  storage.set.mockImplementationOnce(async (_key, state) => {
    await firstSave;
    saved = state;
  });
  const container = new Container();
  container.bind(KeyValueStorageService).toConstantValue(storage as unknown as KeyValueStorageService);
  container.bind(BrowserTabsService).toSelf();
  const service = container.get(BrowserTabsService);
  const first = service.save({ tabs: [{ id: 'first', url: 'https://first.example/' }], activeTabId: 'first' });
  const second = service.save({ tabs: [{ id: 'second', url: 'https://second.example/' }], activeTabId: 'second' });
  const clear = service.clear();

  await Promise.resolve();
  expect(storage.set).toHaveBeenCalledTimes(1);
  finishFirstSave();
  await Promise.all([first, second, clear]);

  const restored = container.get(BrowserTabsService);
  await expect(restored.get()).resolves.toEqual({ tabs: [], activeTabId: null });
  expect(storage.set.mock.calls.map(([, state]) => state.activeTabId)).toEqual(['first', 'second', null]);
});
