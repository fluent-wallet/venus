import type { BrowserHistoryItem } from '@service/core';
import { useDappProvider } from '@service/dappProvider';
import { useCallback, useRef, useState } from 'react';
import { type NativeScrollEvent, type NativeSyntheticEvent, Platform } from 'react-native';
import type WebView from 'react-native-webview';
import type { WebViewNavigation, WebViewProps } from 'react-native-webview';
import { isWebUrl } from './browserAddress';
import { type PageIconMessage, pageIconScript, readPageIconMessage } from './browserPageIcon';

type BrowserPage = {
  navigationSource: { uri: string };
  currentUrl: string;
  canGoBack: boolean;
  loading: boolean;
  progress: number;
};

type PendingVisit = {
  completedPage?: Pick<WebViewNavigation, 'url' | 'title'>;
  pageInfo?: PageIconMessage;
};
type Props = {
  isInteractive: boolean;
  initialUrl?: string;
  recordInitialVisit?: boolean;
  addHistory: (page: Pick<BrowserHistoryItem, 'url' | 'title' | 'iconUrl'>) => Promise<void>;
  onAddressErrorChange: (invalid: boolean) => void;
  onIconChange: (iconUrl: string | undefined) => void;
};

function createPage(url: string): BrowserPage {
  return { navigationSource: { uri: url }, currentUrl: url, canGoBack: false, loading: true, progress: 0 };
}

function isHistoryChange(event: object): boolean {
  return Platform.OS === 'ios' && 'navigationType' in event;
}

export function useBrowserPage({ initialUrl, recordInitialVisit = false, addHistory, onAddressErrorChange, onIconChange, isInteractive }: Props) {
  const webViewRef = useRef<WebView<unknown>>(null);
  const [page, setPage] = useState<BrowserPage | null>(() => (initialUrl ? createPage(initialUrl) : null));
  const [atTop, setAtTop] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const pendingVisit = useRef<PendingVisit | null>(initialUrl && recordInitialVisit ? {} : null);
  const {
    documentStartScript,
    handleMessage: handleProviderMessage,
    handleNavigation: handleProviderNavigation,
    closeDocument,
  } = useDappProvider(page !== null, webViewRef, isInteractive);

  const saveLoadedVisit = useCallback(() => {
    const visit = pendingVisit.current;
    if (!visit?.completedPage || !visit.pageInfo) return;
    pendingVisit.current = null;
    const { url, title } = visit.completedPage;
    const { iconUrl } = visit.pageInfo;

    // Android also emits onLoad before a network error; require the document-load script too.
    void addHistory({ url, title, iconUrl: iconUrl ?? undefined });
  }, [addHistory]);

  const openPage = useCallback(
    (url: string) => {
      pendingVisit.current = {};
      if (page?.currentUrl === url) {
        closeDocument();
        setPage((current) => (current ? { ...current, loading: true, progress: 0 } : current));
        webViewRef.current?.reload();
        return;
      }
      onIconChange(undefined);
      setPage((current) => (current ? { ...current, navigationSource: { uri: url }, currentUrl: url, loading: true, progress: 0 } : createPage(url)));
    },
    [page?.currentUrl, closeDocument, onIconChange],
  );

  const goBack = useCallback(() => {
    pendingVisit.current = null;
    if (page?.canGoBack) {
      webViewRef.current?.goBack();
    } else {
      closeDocument();
      setPage(null);
      setAtTop(true);
      setRefreshing(false);
    }
  }, [page?.canGoBack, closeDocument]);

  const refreshPage = useCallback(() => {
    closeDocument();
    onAddressErrorChange(false);
    setPage((current) => (current ? { ...current, loading: true, progress: 0 } : current));
    setRefreshing(true);
    webViewRef.current?.reload();
  }, [closeDocument, onAddressErrorChange]);

  const handleLoadStart: NonNullable<WebViewProps['onLoadStart']> = useCallback(() => {
    setPage((current) => (current ? { ...current, loading: true, progress: 0 } : current));
  }, []);

  const shouldStartLoad: NonNullable<WebViewProps['onShouldStartLoadWithRequest']> = useCallback(
    (request) => {
      if (request.isTopFrame === false || request.url === 'about:blank') return true;
      const supported = isWebUrl(request.url);
      onAddressErrorChange(!supported);
      if (supported && page?.currentUrl && new URL(request.url).origin !== new URL(page.currentUrl).origin) onIconChange(undefined);
      return supported;
    },
    [onAddressErrorChange, onIconChange, page?.currentUrl],
  );

  const handleNavigation = useCallback(
    ({ url, canGoBack }: WebViewNavigation) => {
      if (!isWebUrl(url)) return;
      handleProviderNavigation(new URL(url).origin);
      setPage((current) => (current ? { ...current, currentUrl: url, canGoBack } : current));
    },
    [handleProviderNavigation],
  );

  const handleLoad: NonNullable<WebViewProps['onLoad']> = useCallback(
    ({ nativeEvent }) => {
      const visit = pendingVisit.current;
      if (!visit || !isWebUrl(nativeEvent.url)) return;
      // iOS emits finish events for History API changes before the document is loaded.
      if (isHistoryChange(nativeEvent) && nativeEvent.loading) return;
      const { url, title } = nativeEvent;
      visit.completedPage = { url, title };
      if (isHistoryChange(nativeEvent)) webViewRef.current?.injectJavaScript(pageIconScript);
      saveLoadedVisit();
    },
    [saveLoadedVisit],
  );

  const handleMessage: NonNullable<WebViewProps['onMessage']> = useCallback(
    ({ nativeEvent }) => {
      if (typeof nativeEvent.data !== 'string') return;
      let message: unknown;
      try {
        message = JSON.parse(nativeEvent.data);
      } catch {
        return;
      }
      const response = readPageIconMessage(message);
      if (!response) {
        void handleProviderMessage(message, nativeEvent);
        return;
      }
      onIconChange(response.iconUrl ?? undefined);
      const visit = pendingVisit.current;
      if (!visit) return;
      visit.pageInfo = response;
      saveLoadedVisit();
    },
    [handleProviderMessage, saveLoadedVisit, onIconChange],
  );

  const handleError: NonNullable<WebViewProps['onError']> = useCallback(
    ({ nativeEvent }) => {
      closeDocument();
      pendingVisit.current = null;
      setPage((current) => (current ? { ...current, canGoBack: nativeEvent.canGoBack } : current));
      setAtTop(true);
    },
    [closeDocument],
  );

  const handleHttpError: NonNullable<WebViewProps['onHttpError']> = useCallback(() => {
    pendingVisit.current = null;
  }, []);

  const handleLoadEnd: NonNullable<WebViewProps['onLoadEnd']> = useCallback(({ nativeEvent }) => {
    if (isHistoryChange(nativeEvent) && nativeEvent.loading) return;
    const url = isWebUrl(nativeEvent.url) ? nativeEvent.url : null;
    setPage((current) => {
      if (!current) return current;
      // Align source after redirects or native back so the same URL can be submitted again.
      const navigationSource = url && current.navigationSource.uri !== url ? { uri: url } : current.navigationSource;
      return { ...current, navigationSource, currentUrl: url ?? current.currentUrl, loading: false };
    });
    setRefreshing(false);
  }, []);

  const handleProgress: NonNullable<WebViewProps['onLoadProgress']> = useCallback(({ nativeEvent }) => {
    setPage((current) => (current ? { ...current, progress: nativeEvent.progress } : current));
  }, []);

  const handleScroll = useCallback(({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    setAtTop(nativeEvent.contentOffset.y <= 0);
  }, []);

  return {
    page,
    webViewRef,
    atTop,
    refreshing,
    openPage,
    goBack,
    refreshPage,
    documentStartScript,
    injectedJavaScript: pageIconScript,
    webViewHandlers: {
      onShouldStartLoadWithRequest: shouldStartLoad,
      onLoadStart: handleLoadStart,
      onNavigationStateChange: handleNavigation,
      onLoad: handleLoad,
      onMessage: handleMessage,
      onError: handleError,
      onHttpError: handleHttpError,
      onLoadEnd: handleLoadEnd,
      onLoadProgress: handleProgress,
      onContentProcessDidTerminate: closeDocument,
      onRenderProcessGone: closeDocument,
    },
    handleScroll,
  };
}
