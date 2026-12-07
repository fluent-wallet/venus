import { useQuery, useQueryClient } from '@tanstack/react-query';
import { uuid } from 'expo-modules-core';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { showMessage } from 'react-native-flash-message';
import { releaseCapture } from 'react-native-view-shot';
import { type BrowserTab, type BrowserTabsState, getBrowserTabsService } from './core';

type BrowserTabsCache = BrowserTabsState & { pendingInitialVisitIds?: string[] };

const BROWSER_TAB_LIMIT = 10;
export const MOUNTED_BROWSER_TAB_LIMIT = 5;
export const getBrowserTabsKey = () => ['browser', 'tabs'] as const;
const EMPTY_TABS: BrowserTabsCache = { tabs: [], activeTabId: null };
const browserTabsQueryOptions = {
  queryKey: getBrowserTabsKey(),
  queryFn: () => getBrowserTabsService().get(),
  staleTime: Infinity,
  gcTime: Infinity,
};

export function useBrowserSiteIcon(origin: string) {
  return useQuery({
    ...browserTabsQueryOptions,
    select: (state) => {
      const tabs = state.tabs.filter((tab) => tab.url && new URL(tab.url).origin === origin);
      return (tabs.find((tab) => tab.id === state.activeTabId) ?? tabs[0])?.iconUrl;
    },
  });
}

export function useBrowserTabs() {
  const service = getBrowserTabsService();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const query = useQuery<BrowserTabsCache>(browserTabsQueryOptions);

  const update = useCallback(
    (change: (state: BrowserTabsCache) => BrowserTabsCache) => {
      const state = queryClient.getQueryData<BrowserTabsCache>(getBrowserTabsKey()) ?? EMPTY_TABS;
      const next = change(state);
      queryClient.setQueryData(getBrowserTabsKey(), next);
      // Initial-visit intent is consumed in memory and must not survive an app restart.
      void service.save({ tabs: next.tabs, activeTabId: next.activeTabId });
      return next;
    },
    [queryClient, service],
  );

  const checkTabCapacity = useCallback(() => {
    const tabCount = queryClient.getQueryData<BrowserTabsCache>(getBrowserTabsKey())?.tabs.length ?? 0;
    if (tabCount < BROWSER_TAB_LIMIT) return true;
    showMessage({ type: 'warning', message: t('browser.tabLimit', { count: BROWSER_TAB_LIMIT }) });
    return false;
  }, [queryClient, t]);

  const createTab = useCallback(
    async (url: string | null = null, options: { recordInitialVisit?: boolean } = {}) => {
      if (!queryClient.getQueryData<BrowserTabsCache>(getBrowserTabsKey())) {
        await queryClient.ensureQueryData(browserTabsQueryOptions);
      }
      if (!checkTabCapacity()) return null;
      const id = uuid.v4();
      update((current) => ({
        ...current,
        tabs: [...current.tabs, { id, url }],
        activeTabId: id,
        pendingInitialVisitIds: url && options.recordInitialVisit ? [...(current.pendingInitialVisitIds ?? []), id] : current.pendingInitialVisitIds,
      }));
      return id;
    },
    [checkTabCapacity, queryClient, update],
  );

  const consumeInitialVisit = useCallback(
    (id: string) => {
      queryClient.setQueryData<BrowserTabsCache>(getBrowserTabsKey(), (state) => {
        if (!state?.pendingInitialVisitIds?.includes(id)) return state;
        return { ...state, pendingInitialVisitIds: state.pendingInitialVisitIds.filter((item) => item !== id) };
      });
    },
    [queryClient],
  );

  const selectTab = useCallback((id: string) => update((state) => ({ ...state, activeTabId: id })), [update]);

  const updateTab = useCallback(
    (id: string, changes: Partial<Pick<BrowserTab, 'url' | 'iconUrl' | 'previewUri'>>) => {
      const tab = queryClient.getQueryData<BrowserTabsCache>(getBrowserTabsKey())?.tabs.find((item) => item.id === id);
      if (!tab) {
        if (changes.previewUri) releaseCapture(changes.previewUri);
        return;
      }
      if (tab.previewUri && 'previewUri' in changes && tab.previewUri !== changes.previewUri) releaseCapture(tab.previewUri);
      update((state) => ({
        ...state,
        tabs: state.tabs.map((item) => (item.id === id ? { ...item, ...changes } : item)),
      }));
    },
    [queryClient, update],
  );

  const closeTab = useCallback(
    (id: string) => {
      return update((state) => {
        const index = state.tabs.findIndex((tab) => tab.id === id);
        const tab = state.tabs[index];
        if (tab?.previewUri) releaseCapture(tab.previewUri);
        const nextTab = state.tabs[index + 1] ?? state.tabs[index - 1];
        return {
          ...state,
          tabs: state.tabs.filter((item) => item.id !== id),
          activeTabId: state.activeTabId === id ? (nextTab?.id ?? null) : state.activeTabId,
          pendingInitialVisitIds: state.pendingInitialVisitIds?.filter((item) => item !== id),
        };
      });
    },
    [update],
  );

  return { ...(query.data ?? EMPTY_TABS), isReady: query.isSuccess, checkTabCapacity, createTab, consumeInitialVisit, selectTab, updateTab, closeTab };
}
