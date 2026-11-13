import Button from '@components/Button';
import Text from '@components/Text';
import { useNavigation, useTheme } from '@react-navigation/native';
import { BrowserStackName, type StackNavigation } from '@router/configs';
import { BROWSER_TAB_LIMIT, useBrowserTabs } from '@service/browserTabs';
import type React from 'react';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import ExternalWebsiteWarning from '../Browser/ExternalWebsiteWarning';
import { useExternalWebsiteWarning } from '../Browser/useExternalWebsiteWarning';
import { DappLogo } from './DappLogo';
import { BUILT_IN_DAPPS, type BuiltInDapp } from './dapps';
import { HomeTabList } from './HomeTabList';
import type { HomeTabScrollBinding } from './useHomeTabScroll';

const ROW_VERTICAL_PADDING = 12;
const ROW_HORIZONTAL_PADDING = 8;

type HomeDappsRow = { key: string; kind: 'dapp'; dapp: BuiltInDapp } | { key: 'search-more'; kind: 'search-more' };

const contentRows: HomeDappsRow[] = [
  ...BUILT_IN_DAPPS.map((dapp) => ({ key: dapp.id, kind: 'dapp' as const, dapp })),
  { key: 'search-more', kind: 'search-more' },
];

export const HomeDappsTab: React.FC<{
  scroll: HomeTabScrollBinding;
  topInset: number;
  minimumContentHeight: number;
}> = ({ scroll, topInset, minimumContentHeight }) => {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const navigation = useNavigation<StackNavigation>();
  const { tabs, createTab } = useBrowserTabs();
  const openWebsite = useCallback(
    async (url: string) => {
      const tabId = await createTab(url, { recordInitialVisit: true });
      if (tabId) navigation.navigate(BrowserStackName);
    },
    [createTab, navigation],
  );
  const { pendingUrl, requestVisit, confirmVisit, cancelVisit, isReadingPreference } = useExternalWebsiteWarning(openWebsite);
  const openBrowser = useCallback(
    async (url?: string) => {
      if (!url) {
        navigation.navigate(BrowserStackName, { startPage: true });
        return;
      }
      if (tabs.length >= BROWSER_TAB_LIMIT) {
        // Let the tab service show its existing limit message before asking for confirmation.
        await createTab(url);
        return;
      }
      await requestVisit(url);
    },
    [createTab, navigation, requestVisit, tabs.length],
  );
  // Keep content positions while moving row spacing into the press targets.
  const contentContainerStyle = useMemo(() => ({ paddingTop: topInset + 16 - ROW_VERTICAL_PADDING, paddingHorizontal: 16 }), [topInset]);
  const renderContentItem = useCallback(
    (item: HomeDappsRow) => {
      if (item.kind === 'search-more') {
        return (
          <View style={styles.searchMore}>
            <Button style={styles.searchMoreButton} onPress={() => openBrowser()}>
              {t('browser.searchMore')}
            </Button>
          </View>
        );
      }

      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={item.dapp.name}
          accessibilityState={{ busy: isReadingPreference }}
          onPress={() => openBrowser(item.dapp.url)}
          style={({ pressed }) => [styles.row, { backgroundColor: pressed ? colors.underlay : 'transparent' }]}
        >
          <DappLogo id={item.dapp.id} />
          <View style={styles.details}>
            <Text numberOfLines={1} style={[styles.name, { color: colors.textPrimary }]}>
              {item.dapp.name}
            </Text>
            <Text numberOfLines={1} style={[styles.description, { color: colors.textSecondary }]}>
              {t(item.dapp.descriptionKey)}
            </Text>
          </View>
        </Pressable>
      );
    },
    [colors.textPrimary, colors.textSecondary, colors.underlay, isReadingPreference, openBrowser, t],
  );

  return (
    <>
      <HomeTabList
        scroll={scroll}
        contentRows={contentRows}
        renderContentItem={renderContentItem}
        topInset={topInset}
        minimumContentHeight={minimumContentHeight}
        contentContainerStyle={contentContainerStyle}
        getItemType={(item) => item.kind}
      />
      <ExternalWebsiteWarning url={pendingUrl} onConfirm={confirmVisit} onCancel={cancelVisit} />
    </>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 8,
    minHeight: 40 + ROW_VERTICAL_PADDING * 2,
    paddingVertical: ROW_VERTICAL_PADDING,
    paddingHorizontal: ROW_HORIZONTAL_PADDING,
    marginHorizontal: -ROW_HORIZONTAL_PADDING,
    marginBottom: 28 - ROW_VERTICAL_PADDING * 2,
    borderRadius: 8,
  },
  details: {
    flex: 1,
    gap: 5,
  },
  name: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '600',
  },
  description: {
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '300',
  },
  searchMore: {
    paddingTop: 12 + ROW_VERTICAL_PADDING,
  },
  searchMoreButton: {
    height: 48,
  },
});
