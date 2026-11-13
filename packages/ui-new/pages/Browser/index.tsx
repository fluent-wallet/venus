import { usePreventRemove, useTheme } from '@react-navigation/native';
import type { BrowserStackName, StackScreenProps } from '@router/configs';
import { MOUNTED_BROWSER_TAB_LIMIT, useBrowserTabs } from '@service/browserTabs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BrowserTab, type BrowserTabHandle } from './BrowserTab';
import { BrowserTabsPage } from './BrowserTabsPage';

export default function Browser({ route, navigation }: StackScreenProps<typeof BrowserStackName>) {
  const { colors } = useTheme();
  const {
    tabs,
    activeTabId,
    pendingInitialVisitIds = [],
    isReady,
    checkTabCapacity,
    createTab,
    consumeInitialVisit,
    selectTab,
    updateTab,
    closeTab,
  } = useBrowserTabs();
  const [showTabs, setShowTabs] = useState(false);
  const [showStartPage, setShowStartPage] = useState(route.params?.startPage ?? false);
  const [recentTabIds, setRecentTabIds] = useState<string[]>([]);
  const tabRefs = useRef(new Map<string, BrowserTabHandle>());
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0] ?? null;
  const currentViewId = showStartPage ? 'start' : (activeTab?.id ?? 'start');
  const mountedTabIds = [
    ...(!showStartPage && activeTab ? [activeTab.id] : []),
    ...recentTabIds.filter((id) => id !== currentViewId && tabs.some((tab) => tab.id === id)),
  ].slice(0, MOUNTED_BROWSER_TAB_LIMIT);
  const mountedTabs = tabs.filter((tab) => mountedTabIds.includes(tab.id));
  const pages = currentViewId === 'start' ? [...mountedTabs, null] : mountedTabs;

  useEffect(() => {
    if (!showStartPage && activeTab?.id) {
      const id = activeTab.id;
      setRecentTabIds((current) => [id, ...current.filter((item) => item !== id)].slice(0, MOUNTED_BROWSER_TAB_LIMIT));
    }
  }, [activeTab?.id, showStartPage]);

  const captureCurrentTab = useCallback(async () => {
    if (!activeTab || showStartPage) return;
    try {
      const previewUri = await tabRefs.current.get(activeTab.id)?.capturePreview();
      if (previewUri) updateTab(activeTab.id, { previewUri });
    } catch {
      // A failed preview must not block switching tabs.
    }
  }, [activeTab, showStartPage, updateTab]);

  const openTabsOverview = useCallback(() => {
    void captureCurrentTab();
    setShowTabs(true);
  }, [captureCurrentTab]);

  const openNewTab = useCallback(
    async (url: string | null = null) => {
      if (!showTabs) void captureCurrentTab();
      const id = await createTab(url);
      if (id) {
        setShowStartPage(false);
        setShowTabs(false);
      }
    },
    [captureCurrentTab, createTab, showTabs],
  );

  const openFromStart = useCallback(
    async (url: string) => {
      const id = await createTab(url, { recordInitialVisit: true });
      if (id) setShowStartPage(false);
    },
    [createTab],
  );

  const handleSelectTab = useCallback(
    (id: string) => {
      selectTab(id);
      setShowStartPage(false);
      setShowTabs(false);
    },
    [selectTab],
  );

  const handleCloseTab = useCallback(
    (id: string) => {
      const remaining = closeTab(id);
      setRecentTabIds((current) => current.filter((tabId) => tabId !== id));
      if (remaining.tabs.length === 0) setShowTabs(false);
    },
    [closeTab],
  );

  const hideTabs = useCallback(() => setShowTabs(false), []);
  const exitBrowser = useCallback(() => navigation.goBack(), [navigation]);
  usePreventRemove(showTabs, hideTabs);

  return (
    <View style={[styles.container, { backgroundColor: colors.bgPrimary }]}>
      {isReady &&
        pages.map((tab) => (
          <BrowserTab
            key={tab?.id ?? 'start'}
            ref={(handle) => {
              const id = tab?.id ?? 'start';
              if (handle) tabRefs.current.set(id, handle);
              else tabRefs.current.delete(id);
            }}
            tab={tab}
            recordInitialVisit={!!tab && pendingInitialVisitIds.includes(tab.id)}
            onInitialVisitStarted={consumeInitialVisit}
            tabCount={tabs.length}
            checkTabCapacity={checkTabCapacity}
            isActive={(tab?.id ?? 'start') === currentViewId}
            isInteractive={(tab?.id ?? 'start') === currentViewId && !showTabs}
            onExit={exitBrowser}
            onShowTabs={openTabsOverview}
            onNewWindow={openNewTab}
            onOpenFromStart={openFromStart}
            onUpdateTab={updateTab}
          />
        ))}
      {showTabs && (
        <BrowserTabsPage
          tabs={tabs}
          activeTabId={activeTab?.id ?? null}
          onBack={hideTabs}
          onNew={() => openNewTab()}
          onSelect={handleSelectTab}
          onClose={handleCloseTab}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ container: { flex: 1 } });
