import type { BrowserHistoryItem } from '@service/core';
import { useDappProvider } from '@service/dappProvider';
import { useCallback, useRef, useState } from 'react';
import { type NativeScrollEvent, type NativeSyntheticEvent, Platform } from 'react-native';
import type WebView from 'react-native-webview';
import type { WebViewNavigation, WebViewProps } from 'react-native-webview';
import { isWebUrl } from './browserAddress';
import { pageIconScript, readPageIconMessage } from './browserPageIcon';

type BrowserPage = {
  navigationSource: { uri: string };
  currentUrl: string;
  canGoBack: boolean;
  loading: boolean;
  progress: number;
};

type PageLoad = {
  recordVisit: boolean;
  completedPage?: Pick<WebViewNavigation, 'url' | 'title'>;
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
  const pageLoad = useRef<PageLoad>({ recordVisit: !!initialUrl && recordInitialVisit });
  const {
    documentStartScript,
    handleMessage: handleProviderMessage,
    handleNavigation: handleProviderNavigation,
    closeDocument,
  } = useDappProvider(page !== null, webViewRef, isInteractive);

  const openPage = useCallback(
    (url: string) => {
      pageLoad.current = { recordVisit: true };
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
    pageLoad.current = { recordVisit: false };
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
    pageLoad.current = { recordVisit: false };
    closeDocument();
    onAddressErrorChange(false);
    setPage((current) => (current ? { ...current, loading: true, progress: 0 } : current));
    setRefreshing(true);
    webViewRef.current?.reload();
  }, [closeDocument, onAddressErrorChange]);

  const handleLoadStart: NonNullable<WebViewProps['onLoadStart']> = useCallback(() => {
    pageLoad.current.completedPage = undefined;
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

  const handleLoad: NonNullable<WebViewProps['onLoad']> = useCallback(({ nativeEvent }) => {
    const { url, title } = nativeEvent;
    if (!isWebUrl(url)) return;
    // iOS also emits finish events for History API changes during page load.
    if (isHistoryChange(nativeEvent) && nativeEvent.loading) return;

    // Android can emit onLoad immediately before onError. Wait for the document to reply.
    pageLoad.current.completedPage = { url, title };
    webViewRef.current?.injectJavaScript(pageIconScript);
  }, []);

  const handleMessage: NonNullable<WebViewProps['onMessage']> = useCallback(
    ({ nativeEvent }) => {
      if (typeof nativeEvent.data !== 'string') return;
      let message: unknown;
      try {
        message = JSON.parse(nativeEvent.data);
      } catch {
        return;
      }
      const icon = readPageIconMessage(message);
      if (!icon) {
        void handleProviderMessage(message, nativeEvent);
        return;
      }

      const { completedPage, recordVisit } = pageLoad.current;
      if (!completedPage || !isWebUrl(nativeEvent.url)) return;
      // Android reports only the sender origin. The document supplies the full URL.
      const pageUrl = new URL(completedPage.url);
      if (new URL(nativeEvent.url).origin !== pageUrl.origin || icon.pageUrl !== pageUrl.href) return;

      pageLoad.current = { recordVisit: false };
      onIconChange(icon.iconUrl);
      if (recordVisit) void addHistory({ ...completedPage, iconUrl: icon.iconUrl });
    },
    [handleProviderMessage, onIconChange, addHistory],
  );

  const handleError: NonNullable<WebViewProps['onError']> = useCallback(
    ({ nativeEvent }) => {
      closeDocument();
      pageLoad.current = { recordVisit: false };
      setPage((current) => (current ? { ...current, canGoBack: nativeEvent.canGoBack } : current));
      setAtTop(true);
    },
    [closeDocument],
  );

  const handleHttpError: NonNullable<WebViewProps['onHttpError']> = useCallback(() => {
    pageLoad.current.recordVisit = false;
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
