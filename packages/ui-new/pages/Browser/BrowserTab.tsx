import { useNavigation, usePreventRemove, useTheme } from '@react-navigation/native';
import { type StackNavigation, SwitchWebsiteStackName } from '@router/configs';
import { useAccountById } from '@service/account';
import { useBrowserHistory } from '@service/browserHistory';
import type { BrowserTab as SavedBrowserTab } from '@service/core';
import { useSiteConnection } from '@service/siteConnection';
import { type ComponentRef, type Ref, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { captureRef } from 'react-native-view-shot';
import WebView from 'react-native-webview';
import { BUILT_IN_DAPPS } from '../Home/dapps';
import { BrowserStartPage } from './BrowserStartPage';
import { BrowserToolbar } from './BrowserToolbar';
import { getUrlFromInput, isWebUrl } from './browserAddress';
import ExternalWebsiteWarning from './ExternalWebsiteWarning';
import { useBrowserPage } from './useBrowserPage';
import { useExternalWebsiteWarning } from './useExternalWebsiteWarning';

// Route scheme checks through our callback instead of WebView's automatic Linking fallback.
const originWhitelist = ['*'];
const predefinedUrls = new Set<string>(BUILT_IN_DAPPS.map(({ url }) => url));

export type BrowserTabHandle = {
  capturePreview: () => Promise<string>;
};

type Props = {
  ref?: Ref<BrowserTabHandle>;
  tab: SavedBrowserTab | null;
  recordInitialVisit: boolean;
  onInitialVisitStarted: (id: string) => void;
  tabCount: number;
  checkTabCapacity: () => boolean;
  isActive: boolean;
  isInteractive: boolean;
  onExit: () => void;
  onShowTabs: () => void;
  onNewWindow: (url: string) => void;
  onOpenFromStart: (url: string) => Promise<void>;
  onUpdateTab: (id: string, changes: Partial<Pick<SavedBrowserTab, 'url' | 'iconUrl' | 'previewUri'>>) => void;
};

export function BrowserTab({
  ref,
  tab,
  recordInitialVisit,
  onInitialVisitStarted,
  tabCount,
  checkTabCapacity,
  isActive,
  isInteractive,
  onExit,
  onShowTabs,
  onNewWindow,
  onOpenFromStart,
  onUpdateTab,
}: Props) {
  const { colors, mode } = useTheme();
  const navigation = useNavigation<StackNavigation>();
  const insets = useSafeAreaInsets();
  const { history, addHistory, removeHistory } = useBrowserHistory();
  const contentRef = useRef<ComponentRef<typeof View>>(null);
  const [isEditingAddress, setIsEditingAddress] = useState(false);
  const [addressInput, setAddressInput] = useState('');
  const [invalidAddress, setInvalidAddress] = useState(false);
  const tabId = tab?.id;
  const savedUrl = tab?.url;
  const savedIconUrl = tab?.iconUrl;
  const updateIcon = useCallback(
    (iconUrl: string | undefined) => {
      if (tabId && savedIconUrl !== iconUrl) onUpdateTab(tabId, { iconUrl });
    },
    [tabId, savedIconUrl, onUpdateTab],
  );
  const {
    page,
    webViewRef,
    atTop,
    refreshing,
    openPage: navigateToUrl,
    goBack: goBackInPage,
    refreshPage,
    documentStartScript,
    injectedJavaScript,
    webViewHandlers,
    handleScroll,
  } = useBrowserPage({
    isInteractive,
    initialUrl: tab?.url ?? undefined,
    recordInitialVisit,
    addHistory,
    onAddressErrorChange: setInvalidAddress,
    onIconChange: updateIcon,
  });

  useEffect(() => {
    if (tabId && recordInitialVisit) onInitialVisitStarted(tabId);
  }, [tabId, recordInitialVisit, onInitialVisitStarted]);

  const currentUrl = page?.currentUrl ?? null;
  const origin = currentUrl && isWebUrl(currentUrl) ? new URL(currentUrl).origin : null;
  const { data: site } = useSiteConnection(origin);
  const { data: siteAccount } = useAccountById(site?.address?.accountId);

  useEffect(() => {
    if (tabId && savedUrl !== currentUrl) {
      onUpdateTab(tabId, currentUrl ? { url: currentUrl } : { url: null, iconUrl: undefined, previewUri: undefined });
    }
  }, [currentUrl, tabId, savedUrl, onUpdateTab]);
  const query = isEditingAddress ? addressInput.trim() : '';
  const searchResults = useMemo(() => {
    if (!query) return { dapps: [], history };

    const searchText = query.toLowerCase();
    const matches = (name: string, url: string) => name.toLowerCase().includes(searchText) || url.toLowerCase().includes(searchText);
    return {
      dapps: BUILT_IN_DAPPS.filter(({ name, url }) => matches(name, url)),
      history: history.filter(({ title, url }) => !predefinedUrls.has(url) && matches(title, url)),
    };
  }, [history, query]);
  const hasMatches = searchResults.dapps.length > 0 || searchResults.history.length > 0;

  const startEditing = useCallback(() => {
    setAddressInput(page?.currentUrl ?? '');
    setInvalidAddress(false);
    setIsEditingAddress(true);
  }, [page?.currentUrl]);

  const changeAddress = useCallback((value: string) => {
    setAddressInput(value);
    setInvalidAddress(false);
  }, []);

  const cancelEditing = useCallback(() => {
    setIsEditingAddress(false);
    setInvalidAddress(false);
    Keyboard.dismiss();
  }, []);

  const openPage = useCallback(
    (url: string) => {
      cancelEditing();
      if (tabId) return navigateToUrl(url);
      return onOpenFromStart(url);
    },
    [cancelEditing, navigateToUrl, onOpenFromStart, tabId],
  );
  const { pendingUrl, requestVisit, confirmVisit, cancelVisit } = useExternalWebsiteWarning(openPage);

  const requestOpenPage = useCallback(
    (url: string) => {
      if (!tabId && !checkTabCapacity()) return;
      void requestVisit(url);
    },
    [checkTabCapacity, requestVisit, tabId],
  );

  const submitAddress = useCallback(() => {
    const url = getUrlFromInput(addressInput);
    if (url) {
      requestOpenPage(url);
      return;
    }
    if (!query || !hasMatches) {
      setInvalidAddress(true);
    }
  }, [addressInput, requestOpenPage, query, hasMatches]);

  const goBack = useCallback(() => {
    if (isEditingAddress) {
      cancelEditing();
      return;
    }
    setInvalidAddress(false);
    if (page) {
      goBackInPage();
    } else {
      onExit();
    }
  }, [cancelEditing, goBackInPage, isEditingAddress, onExit, page]);

  usePreventRemove(isInteractive && (isEditingAddress || page !== null), goBack);

  useImperativeHandle(
    ref,
    () => ({
      capturePreview: () => captureRef(contentRef, { format: 'jpg', quality: 0.5, result: 'tmpfile' }),
    }),
    [],
  );

  const webViewStyle = useMemo(() => [styles.webView, { backgroundColor: colors.bgPrimary }], [colors.bgPrimary]);

  const webView = page && documentStartScript && (
    <WebView<unknown>
      {...webViewHandlers}
      ref={webViewRef}
      source={page.navigationSource}
      injectedJavaScriptBeforeContentLoaded={documentStartScript}
      injectedJavaScript={injectedJavaScript}
      webviewDebuggingEnabled={__DEV__}
      onOpenWindow={({ nativeEvent }) => {
        if (isWebUrl(nativeEvent.targetUrl)) onNewWindow(nativeEvent.targetUrl);
        else setInvalidAddress(true);
      }}
      accessibilityElementsHidden={isEditingAddress}
      importantForAccessibility={isEditingAddress ? 'no-hide-descendants' : 'auto'}
      style={webViewStyle}
      containerStyle={styles.webView}
      originWhitelist={originWhitelist}
      onScroll={Platform.OS === 'android' ? handleScroll : undefined}
      pullToRefreshEnabled={Platform.OS === 'ios'}
      refreshControlLightMode={mode === 'dark'}
    />
  );

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      pointerEvents={isInteractive ? 'auto' : 'none'}
      accessibilityElementsHidden={!isInteractive}
      importantForAccessibility={isInteractive ? 'auto' : 'no-hide-descendants'}
      style={[styles.container, { backgroundColor: colors.bgPrimary, paddingTop: insets.top, paddingBottom: insets.bottom, zIndex: isActive ? 1 : 0 }]}
    >
      <View>
        <BrowserToolbar
          tabCount={tabCount}
          onShowTabs={onShowTabs}
          url={page?.currentUrl ?? ''}
          addressInput={addressInput}
          isEditingAddress={isEditingAddress}
          invalidAddress={invalidAddress}
          onBack={goBack}
          onEdit={startEditing}
          onCancel={cancelEditing}
          onChange={changeAddress}
          onSubmit={submitAddress}
          account={siteAccount}
          address={site?.address}
          onShowConnection={() => {
            if (origin) navigation.navigate(SwitchWebsiteStackName, { origin });
          }}
        />
        {page?.loading && !isEditingAddress && <View style={[styles.progress, { backgroundColor: colors.actionPrimary, width: `${page.progress * 100}%` }]} />}
      </View>
      <View ref={contentRef} collapsable={false} style={styles.content}>
        {page &&
          (Platform.OS === 'android' ? (
            <RefreshControl
              style={styles.webView}
              refreshing={refreshing}
              enabled={atTop && !isEditingAddress}
              onRefresh={refreshPage}
              colors={[colors.iconPrimary]}
              progressBackgroundColor={colors.bgFourth}
            >
              {webView}
            </RefreshControl>
          ) : (
            webView
          ))}
        {(!page || isEditingAddress) && (
          <View style={[styles.startPage, { backgroundColor: colors.bgPrimary }]}>
            <BrowserStartPage
              isEditingAddress={isEditingAddress}
              searching={query.length > 0}
              dapps={searchResults.dapps}
              history={searchResults.history}
              onOpen={requestOpenPage}
              onDelete={removeHistory}
            />
          </View>
        )}
      </View>
      <ExternalWebsiteWarning url={pendingUrl} isVisible={isInteractive} onConfirm={confirmVisit} onCancel={cancelVisit} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFill,
  },
  content: {
    flex: 1,
  },
  webView: {
    flex: 1,
  },
  startPage: {
    ...StyleSheet.absoluteFill,
  },
  progress: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    height: 2,
  },
});
