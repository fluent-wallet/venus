import { usePreventRemove, useTheme } from '@react-navigation/native';
import type { BrowserStackName, StackScreenProps } from '@router/configs';
import { useBrowserHistory } from '@service/browserHistory';
import { useCallback, useMemo, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import WebView from 'react-native-webview';
import { BUILT_IN_DAPPS } from '../Home/dapps';
import { BrowserStartPage } from './BrowserStartPage';
import { BrowserToolbar } from './BrowserToolbar';
import { getUrlFromInput } from './browserAddress';
import { useBrowserPage } from './useBrowserPage';

// Route scheme checks through our callback instead of WebView's automatic Linking fallback.
const originWhitelist = ['*'];
const predefinedUrls = new Set<string>(BUILT_IN_DAPPS.map(({ url }) => url));

export default function Browser({ route, navigation }: StackScreenProps<typeof BrowserStackName>) {
  const { colors, mode } = useTheme();
  const insets = useSafeAreaInsets();
  const { history, addHistory, updateHistoryIcon, removeHistory } = useBrowserHistory();
  const [isEditingAddress, setIsEditingAddress] = useState(false);
  const [addressInput, setAddressInput] = useState('');
  const [invalidAddress, setInvalidAddress] = useState(false);
  const {
    page,
    webViewRef,
    atTop,
    refreshing,
    openPage: navigateToUrl,
    goBack: goBackInPage,
    refreshPage,
    injectedJavaScript,
    webViewHandlers,
    handleScroll,
  } = useBrowserPage({ initialUrl: route.params?.url, addHistory, updateHistoryIcon, onAddressErrorChange: setInvalidAddress });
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
      navigateToUrl(url);
    },
    [cancelEditing, navigateToUrl],
  );

  const submitAddress = useCallback(() => {
    const url = getUrlFromInput(addressInput);
    if (url) {
      openPage(url);
      return;
    }
    if (!query || !hasMatches) {
      setInvalidAddress(true);
    }
  }, [addressInput, openPage, query, hasMatches]);

  const goBack = useCallback(() => {
    if (isEditingAddress) {
      cancelEditing();
      return;
    }
    setInvalidAddress(false);
    if (page) {
      goBackInPage();
    } else {
      navigation.goBack();
    }
  }, [cancelEditing, goBackInPage, isEditingAddress, navigation, page]);

  usePreventRemove(isEditingAddress || page !== null, goBack);

  const webViewStyle = useMemo(() => [styles.webView, { backgroundColor: colors.bgPrimary }], [colors.bgPrimary]);

  const webView = page && (
    <WebView<unknown>
      {...webViewHandlers}
      key={route.key}
      ref={webViewRef}
      source={page.navigationSource}
      injectedJavaScript={injectedJavaScript}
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
            <BrowserStartPage
              isEditingAddress={isEditingAddress}
              searching={query.length > 0}
              dapps={searchResults.dapps}
              history={searchResults.history}
              onOpen={openPage}
              onDelete={removeHistory}
            />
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
