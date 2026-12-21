import { act, renderHook, waitFor } from '@testing-library/react-native';
import { uuid } from 'expo-modules-core';
import { showMessage } from 'react-native-flash-message';
import { releaseCapture } from 'react-native-view-shot';
import { getBrowserTabsKey, useBrowserTabs } from './browserTabs';
import { type BrowserTabsState, getBrowserTabsService } from './core';
import { createTestQueryClient, createWrapper } from './mocks/reactQuery';

jest.mock('./core', () => ({ getBrowserTabsService: jest.fn() }));
jest.mock('expo-modules-core', () => ({ uuid: { v4: jest.fn() } }));
jest.mock('react-native-flash-message', () => ({ showMessage: jest.fn() }));
jest.mock('react-native-view-shot', () => ({ releaseCapture: jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

function createService(state: BrowserTabsState) {
  let saved = state;
  const service = {
    get: jest.fn(async () => saved),
    save: jest.fn(async (next: BrowserTabsState) => {
      saved = next;
    }),
  };
  (getBrowserTabsService as jest.Mock).mockReturnValue(service);
  let nextId = 0;
  (uuid.v4 as jest.Mock).mockImplementation(() => `new-${++nextId}`);
  return service;
}

it('waits for the first read but creates immediately from cached tab data', async () => {
  const initial: BrowserTabsState = { tabs: [{ id: 'saved', url: 'https://saved.example/' }], activeTabId: 'saved' };
  const service = createService(initial);
  let finishRead: (state: BrowserTabsState) => void = () => undefined;
  const read = new Promise<BrowserTabsState>((resolve) => {
    finishRead = resolve;
  });
  service.get.mockImplementation(() => read);
  const client = createTestQueryClient();
  const hook = renderHook(() => useBrowserTabs(), { wrapper: createWrapper(client) });
  try {
    let firstCreate: Promise<string | null> | undefined;
    act(() => {
      firstCreate = hook.result.current.createTab();
    });
    expect(client.getQueryData(getBrowserTabsKey())).toBeUndefined();
    await act(async () => {
      finishRead(initial);
      await firstCreate;
    });
    await waitFor(() => expect(hook.result.current.tabs).toHaveLength(2));
    expect(hook.result.current.checkTabCapacity()).toBe(true);

    let cachedCreate: Promise<string | null> | undefined;
    act(() => {
      cachedCreate = hook.result.current.createTab();
      expect(client.getQueryData<BrowserTabsState>(getBrowserTabsKey())?.tabs).toHaveLength(3);
    });
    await act(async () => {
      await cachedCreate;
    });
    expect(service.get).toHaveBeenCalledTimes(1);
    expect(client.getQueryData<BrowserTabsState>(getBrowserTabsKey())?.tabs[0]).toEqual(initial.tabs[0]);
  } finally {
    hook.unmount();
    client.clear();
  }
});

it('shares tab changes and restores the selected tab from storage in a new app session', async () => {
  createService({ tabs: [{ id: 'saved', url: 'https://saved.example/', previewUri: 'file:///old.jpg' }], activeTabId: 'saved' });
  const client = createTestQueryClient();
  const wrapper = createWrapper(client);
  const first = renderHook(() => useBrowserTabs(), { wrapper });
  const second = renderHook(() => useBrowserTabs(), { wrapper });
  await waitFor(() => expect(first.result.current.isReady).toBe(true));
  await act(async () => {
    await first.result.current.createTab('https://new.example/', { recordInitialVisit: true });
  });
  act(() => {
    first.result.current.selectTab('new-1');
    first.result.current.updateTab('saved', { previewUri: 'file:///new.jpg', iconUrl: 'https://saved.example/icon.svg' });
  });
  await waitFor(() => expect(second.result.current.tabs).toHaveLength(2));
  await waitFor(() => expect(second.result.current.activeTabId).toBe('new-1'));
  expect(second.result.current.pendingInitialVisitIds).toEqual(['new-1']);
  expect(releaseCapture).toHaveBeenCalledWith('file:///old.jpg');
  first.unmount();
  second.unmount();
  client.clear();

  const restoredClient = createTestQueryClient();
  const restored = renderHook(() => useBrowserTabs(), { wrapper: createWrapper(restoredClient) });
  try {
    await waitFor(() => expect(restored.result.current.isReady).toBe(true));
    expect(restored.result.current.activeTabId).toBe('new-1');
    expect(restored.result.current.pendingInitialVisitIds ?? []).toEqual([]);
    expect(restored.result.current.tabs).toEqual([
      { id: 'saved', url: 'https://saved.example/', previewUri: 'file:///new.jpg', iconUrl: 'https://saved.example/icon.svg' },
      { id: 'new-1', url: 'https://new.example/' },
    ]);
  } finally {
    restored.unmount();
    restoredClient.clear();
  }
});

it('consumes initial visits per tab without another save and removes intent for closed tabs', async () => {
  const service = createService({ tabs: [], activeTabId: null });
  const client = createTestQueryClient();
  const hook = renderHook(() => useBrowserTabs(), { wrapper: createWrapper(client) });
  try {
    await waitFor(() => expect(hook.result.current.isReady).toBe(true));
    await act(async () => {
      await hook.result.current.createTab('https://first.example/', { recordInitialVisit: true });
      await hook.result.current.createTab('https://second.example/', { recordInitialVisit: true });
      await hook.result.current.createTab('https://popup.example/');
    });
    await waitFor(() => expect(hook.result.current.pendingInitialVisitIds).toEqual(['new-1', 'new-2']));

    act(() => hook.result.current.consumeInitialVisit('new-1'));
    await waitFor(() => expect(hook.result.current.pendingInitialVisitIds).toEqual(['new-2']));
    expect(service.save).toHaveBeenCalledTimes(3);

    act(() => hook.result.current.closeTab('new-2'));
    await waitFor(() => expect(hook.result.current.pendingInitialVisitIds).toEqual([]));
  } finally {
    hook.unmount();
    client.clear();
  }
});

it('selects the right then left neighbor and leaves zero tabs after closing the last one', async () => {
  const service = createService({ tabs: ['a', 'b', 'c', 'd'].map((id) => ({ id, url: `https://${id}.example/` })), activeTabId: 'b' });
  const client = createTestQueryClient();
  const hook = renderHook(() => useBrowserTabs(), { wrapper: createWrapper(client) });
  try {
    await waitFor(() => expect(hook.result.current.isReady).toBe(true));
    act(() => hook.result.current.closeTab('d'));
    await waitFor(() => expect(hook.result.current.tabs).toHaveLength(3));
    expect(hook.result.current.activeTabId).toBe('b');
    act(() => hook.result.current.closeTab('b'));
    await waitFor(() => expect(hook.result.current.activeTabId).toBe('c'));
    act(() => hook.result.current.closeTab('c'));
    await waitFor(() => expect(hook.result.current.activeTabId).toBe('a'));
    act(() => hook.result.current.closeTab('a'));
    await waitFor(() => expect(hook.result.current.tabs).toEqual([]));
    expect(hook.result.current.activeTabId).toBeNull();
    expect(service.save).toHaveBeenLastCalledWith({ tabs: [], activeTabId: null });
  } finally {
    hook.unmount();
    client.clear();
  }
});

it('releases a preview returned after its tab was closed without saving it', async () => {
  const service = createService({ tabs: [{ id: 'closed', url: 'https://example.com/' }], activeTabId: 'closed' });
  const client = createTestQueryClient();
  const hook = renderHook(() => useBrowserTabs(), { wrapper: createWrapper(client) });
  try {
    await waitFor(() => expect(hook.result.current.isReady).toBe(true));
    act(() => hook.result.current.closeTab('closed'));
    act(() => hook.result.current.updateTab('closed', { previewUri: 'file:///late-preview.jpg' }));

    expect(releaseCapture).toHaveBeenCalledWith('file:///late-preview.jpg');
    expect(service.save).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(getBrowserTabsKey())).toEqual({ tabs: [], activeTabId: null });
  } finally {
    hook.unmount();
    client.clear();
  }
});

it('checks capacity and rejects creation beyond ten tabs without changing existing tabs', async () => {
  const tabs = Array.from({ length: 10 }, (_, index) => ({ id: String(index), url: `https://example.com/${index}` }));
  const service = createService({ tabs, activeTabId: '0' });
  const client = createTestQueryClient();
  const hook = renderHook(() => useBrowserTabs(), { wrapper: createWrapper(client) });
  try {
    await waitFor(() => expect(hook.result.current.isReady).toBe(true));
    expect(hook.result.current.checkTabCapacity()).toBe(false);
    await act(async () => {
      expect(await hook.result.current.createTab()).toBeNull();
    });
    expect(hook.result.current.tabs).toEqual(tabs);
    expect(hook.result.current.activeTabId).toBe('0');
    expect(service.save).not.toHaveBeenCalled();
    expect(showMessage).toHaveBeenCalledWith({ type: 'warning', message: 'browser.tabLimit' });
  } finally {
    hook.unmount();
    client.clear();
  }
});
