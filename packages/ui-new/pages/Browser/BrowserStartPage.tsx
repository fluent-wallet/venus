import HistoryEmpty from '@assets/images/browser-history-empty.svg';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import type { BrowserHistoryItem } from '@service/core';
import { memo, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { SectionList, type SectionListRenderItem, StyleSheet, View } from 'react-native';
import { DappLogo } from '../Home/DappLogo';
import { BUILT_IN_DAPPS, type BuiltInDapp } from '../Home/dapps';
import { BrowserListItem } from './BrowserListItem';
import { BrowserSiteIcon } from './BrowserSiteIcon';

type Props = {
  isEditingAddress: boolean;
  searching: boolean;
  dapps: readonly BuiltInDapp[];
  history: readonly BrowserHistoryItem[];
  onOpen: (url: string) => void;
  onDelete: (url: string) => void;
};

export const BrowserStartPage = memo(function BrowserStartPage({ isEditingAddress, searching, dapps, history, onOpen, onDelete }: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const closeOpenRow = useRef<(() => void) | null>(null);
  const handleSwipeOpen = useCallback((closeRow: () => void) => {
    if (closeOpenRow.current !== closeRow) closeOpenRow.current?.();
    closeOpenRow.current = closeRow;
  }, []);
  const sections = useMemo(
    () =>
      [
        { key: 'dapps', data: dapps },
        { key: 'history', data: history },
      ].filter(({ data }) => data.length > 0),
    [dapps, history],
  );
  const hasResults = sections.length > 0;

  const renderItem = useCallback<SectionListRenderItem<BuiltInDapp | BrowserHistoryItem>>(
    ({ item }) => {
      if ('id' in item) {
        return <BrowserListItem title={item.name} url={item.url} icon={<DappLogo id={item.id} />} onPress={() => onOpen(item.url)} />;
      }

      const dapp = BUILT_IN_DAPPS.find(({ url }) => url === item.url);
      return (
        <BrowserListItem
          title={dapp?.name ?? (item.title.trim() || new URL(item.url).hostname)}
          url={item.url}
          icon={dapp ? <DappLogo id={dapp.id} /> : <BrowserSiteIcon url={item.iconUrl} />}
          onPress={() => onOpen(item.url)}
          onDelete={() => onDelete(item.url)}
          onSwipeOpen={handleSwipeOpen}
        />
      );
    },
    [onOpen, onDelete, handleSwipeOpen],
  );

  return (
    <SectionList<BuiltInDapp | BrowserHistoryItem>
      sections={sections}
      keyExtractor={(item) => item.url}
      renderItem={renderItem}
      stickySectionHeadersEnabled={false}
      keyboardDismissMode="none"
      keyboardShouldPersistTaps="handled"
      style={styles.list}
      contentContainerStyle={styles.content}
      ListHeaderComponent={
        <>
          <Text style={[styles.title, hasResults && styles.titleWithResults, isEditingAddress && styles.editingTitle, { color: colors.textPrimary }]}>
            {t('browser.historyTitle')}
          </Text>
          {isEditingAddress && <View style={[styles.divider, hasResults && styles.dividerWithResults, { backgroundColor: colors.borderThird }]} />}
        </>
      }
      ListEmptyComponent={
        !searching ? (
          <View style={styles.empty}>
            <HistoryEmpty width={160} height={160} />
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>{t('browser.emptyHistory')}</Text>
          </View>
        ) : undefined
      }
    />
  );
});

const styles = StyleSheet.create({
  list: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  title: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '600',
    marginBottom: 24,
  },
  titleWithResults: {
    marginBottom: 12,
  },
  editingTitle: {
    width: 62,
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
    marginBottom: 7,
  },
  divider: {
    height: 1,
    marginHorizontal: -16,
    marginBottom: 16,
  },
  dividerWithResults: {
    marginBottom: 4,
  },
  empty: {
    alignItems: 'center',
    gap: 16,
  },
  emptyText: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '300',
    textAlign: 'center',
  },
});
