import HistoryEmpty from '@assets/images/browser-history-empty.svg';
import DefaultSiteIcon from '@assets/images/browser-site-default.svg';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import type { BrowserHistoryItem } from '@service/core';
import { Image } from 'expo-image';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { DappLogo } from '../Home/DappLogo';
import { BUILT_IN_DAPPS, type BuiltInDapp } from '../Home/dapps';
import { BrowserListItem } from './BrowserListItem';

type Props = {
  isEditingAddress: boolean;
  searching: boolean;
  dapps: readonly BuiltInDapp[];
  history: readonly BrowserHistoryItem[];
  onOpen: (url: string) => void;
  onDelete: (url: string) => void;
};

export function BrowserStartPage({ isEditingAddress, searching, dapps, history, onOpen, onDelete }: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const closeOpenRow = useRef<(() => void) | null>(null);
  const handleSwipeOpen = useCallback((closeRow: () => void) => {
    if (closeOpenRow.current !== closeRow) closeOpenRow.current?.();
    closeOpenRow.current = closeRow;
  }, []);
  const hasResults = dapps.length > 0 || history.length > 0;

  const renderHistoryItem = (item: BrowserHistoryItem) => {
    const dapp = BUILT_IN_DAPPS.find(({ url }) => url === item.url);
    return (
      <BrowserListItem
        key={item.url}
        title={dapp?.name ?? (item.title.trim() || new URL(item.url).hostname)}
        url={item.url}
        icon={dapp ? <DappLogo id={dapp.id} /> : <BrowserSiteIcon url={item.iconUrl} />}
        onPress={() => onOpen(item.url)}
        onDelete={() => onDelete(item.url)}
        onSwipeOpen={handleSwipeOpen}
      />
    );
  };

  return (
    <ScrollView keyboardDismissMode="none" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <Text style={[styles.title, isEditingAddress && styles.editingTitle, { color: colors.textPrimary }]}>{t('browser.historyTitle')}</Text>
      {isEditingAddress && <View style={[styles.divider, { backgroundColor: colors.borderThird }]} />}
      {hasResults && (
        <View style={styles.results}>
          {dapps.map((dapp) => (
            <BrowserListItem key={dapp.id} title={dapp.name} url={dapp.url} icon={<DappLogo id={dapp.id} />} onPress={() => onOpen(dapp.url)} />
          ))}
          {history.map(renderHistoryItem)}
        </View>
      )}
      {!searching && !hasResults && (
        <View style={styles.empty}>
          <HistoryEmpty width={160} height={160} />
          <Text style={[styles.emptyText, { color: colors.textSecondary }]}>{t('browser.emptyHistory')}</Text>
        </View>
      )}
    </ScrollView>
  );
}

function BrowserSiteIcon({ url }: { url?: string }) {
  const [failedUrl, setFailedUrl] = useState<string>();

  return (
    <View style={styles.siteIcon}>
      {!url || failedUrl === url ? (
        <DefaultSiteIcon width={40} height={40} />
      ) : (
        <Image source={url} style={styles.siteIcon} contentFit="contain" cachePolicy="disk" onError={() => setFailedUrl(url)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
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
  results: {
    marginTop: -12,
  },
  siteIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    overflow: 'hidden',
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
