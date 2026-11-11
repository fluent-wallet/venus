import { usePreventRemove, useTheme } from '@react-navigation/native';
import type { BrowserStackName, StackScreenProps } from '@router/configs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, type NativeScrollEvent, type NativeSyntheticEvent, Platform, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import WebView, { type WebViewNavigation, type WebViewProps } from 'react-native-webview';
import { DappLogo } from '../Home/DappLogo';
import { BUILT_IN_DAPPS } from '../Home/dapps';
import { BrowserStartPage } from './BrowserStartPage';
import { BrowserToolbar } from './BrowserToolbar';
import { getUrlFromInput, isWebUrl } from './browserAddress';

type BrowserPage = {
  navigationSource: { uri: string };
  currentUrl: string;
  canGoBack: boolean;
  loading: boolean;
  progress: number;
};

function createBrowserPage(url: string): BrowserPage {
  return {
    navigationSource: { uri: url },
    currentUrl: url,
    canGoBack: false,
    loading: true,
    progress: 0,
  };
}

// Route scheme checks through our callback instead of WebView's automatic Linking fallback.
const originWhitelist = ['*'];

const builtInSearchEntries = BUILT_IN_DAPPS.map(({ id, name, url }) => ({ name, url, icon: <DappLogo id={id} /> }));

export default function Browser({ route, navigation }: StackScreenProps<typeof BrowserStackName>) {
  const { colors, mode } = useTheme();
  const insets = useSafeAreaInsets();
  const webViewRef = useRef<WebView<unknown>>(null);
  const [page, setPage] = useState<BrowserPage | null>(() => {
    const initialUrl = route.params?.url;
    return initialUrl ? createBrowserPage(initialUrl) : null;
  });
  const [isEditingAddress, setIsEditingAddress] = useState(false);
  const [addressInput, setAddressInput] = useState('');
  const [invalidAddress, setInvalidAddress] = useState(false);
  const [atTop, setAtTop] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const query = isEditingAddress ? addressInput.trim().toLowerCase() : '';
  const searchResults = query
    ? builtInSearchEntries.filter((entry) => entry.name.toLowerCase().includes(query) || entry.url.toLowerCase().includes(query))
    : [];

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
      if (!page) {
        setPage(createBrowserPage(url));
        return;
      }
      if (url === page.currentUrl) {
        webViewRef.current?.reload();
        return;
      }
      setPage((current) => (current ? { ...current, navigationSource: { uri: url }, currentUrl: url, loading: true, progress: 0 } : current));
    },
    [cancelEditing, page],
  );

  const submitAddress = useCallback(() => {
    const url = getUrlFromInput(addressInput);
    if (url) {
      openPage(url);
      return;
    }
    if (searchResults.length === 0) {
      setInvalidAddress(true);
    }
  }, [addressInput, openPage, searchResults.length]);

  useEffect(() => {
    if (!isEditingAddress) return;
    const subscription = Keyboard.addListener('keyboardDidHide', cancelEditing);
    return () => subscription.remove();
  }, [cancelEditing, isEditingAddress]);

  const goBack = useCallback(() => {
    if (isEditingAddress) {
      cancelEditing();
      return;
    }
    setInvalidAddress(false);
    if (page?.canGoBack) {
      webViewRef.current?.goBack();
      return;
    }
    if (page) {
      setPage(null);
      setAtTop(true);
      setRefreshing(false);
      return;
    }
    navigation.goBack();
  }, [cancelEditing, isEditingAddress, navigation, page]);

  usePreventRemove(isEditingAddress || page !== null, goBack);

  const refreshPage = useCallback(() => {
    setInvalidAddress(false);
    setRefreshing(true);
    webViewRef.current?.reload();
  }, []);

  const shouldStartLoad: NonNullable<WebViewProps['onShouldStartLoadWithRequest']> = useCallback((request) => {
    if (request.isTopFrame === false || request.url === 'about:blank') return true;
    if (isWebUrl(request.url)) {
      setInvalidAddress(false);
      return true;
    }
    setInvalidAddress(true);
    return false;
  }, []);

  const updateNavigation = useCallback((state: WebViewNavigation) => {
    if (!isWebUrl(state.url)) return;
    setPage((current) => {
      if (!current) return current;
      // Keep the source aligned after native back or redirects so the same address can be submitted again.
      const navigationSource = !state.loading && current.navigationSource.uri !== state.url ? { uri: state.url } : current.navigationSource;
      return { ...current, navigationSource, currentUrl: state.url, canGoBack: state.canGoBack, loading: state.loading };
    });
  }, []);

  const updateProgress: NonNullable<WebViewProps['onLoadProgress']> = useCallback(({ nativeEvent }) => {
    setPage((current) => (current ? { ...current, progress: nativeEvent.progress } : current));
  }, []);

  const handleLoadError: NonNullable<WebViewProps['onError']> = useCallback(({ nativeEvent }) => {
    // Failed loads do not emit the navigation callback used for successful completion.
    setPage((current) => (current ? { ...current, canGoBack: nativeEvent.canGoBack } : current));
    setAtTop(true);
  }, []);

  const finishLoading = useCallback(() => {
    setPage((current) => (current ? { ...current, loading: false } : current));
    setRefreshing(false);
  }, []);

  const updateScroll = useCallback(({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    setAtTop(nativeEvent.contentOffset.y <= 0);
  }, []);

  const webViewStyle = useMemo(() => [styles.webView, { backgroundColor: colors.bgPrimary }], [colors.bgPrimary]);

  const webView = page && (
    <WebView<unknown>
      key={route.key}
      ref={webViewRef}
      source={page.navigationSource}
      accessibilityElementsHidden={isEditingAddress}
      importantForAccessibility={isEditingAddress ? 'no-hide-descendants' : 'auto'}
      style={webViewStyle}
      containerStyle={styles.webView}
      originWhitelist={originWhitelist}
      onShouldStartLoadWithRequest={shouldStartLoad}
      onNavigationStateChange={updateNavigation}
      onLoadProgress={updateProgress}
      onError={handleLoadError}
      onLoadEnd={finishLoading}
      onScroll={Platform.OS === 'android' ? updateScroll : undefined}
      pullToRefreshEnabled={Platform.OS === 'ios'}
      refreshControlLightMode={mode === 'dark'}
    />
  );

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.container, { backgroundColor: colors.bgPrimary, paddingTop: insets.top, paddingBottom: insets.bottom }]}
    >
      <View>
        <BrowserToolbar
          url={page?.currentUrl ?? ''}
          addressInput={addressInput}
          isEditingAddress={isEditingAddress}
          invalidAddress={invalidAddress}
          onBack={goBack}
          onEdit={startEditing}
          onCancel={cancelEditing}
          onChange={changeAddress}
          onSubmit={submitAddress}
        />
        {page?.loading && !isEditingAddress && <View style={[styles.progress, { backgroundColor: colors.actionPrimary, width: `${page.progress * 100}%` }]} />}
      </View>
      <View style={styles.content}>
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
            <BrowserStartPage isEditingAddress={isEditingAddress} searching={query.length > 0} results={searchResults} onOpen={openPage} />
          </View>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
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
