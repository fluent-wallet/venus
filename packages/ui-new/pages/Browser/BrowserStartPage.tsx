import HistoryEmpty from '@assets/images/browser-history-empty.svg';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import { type ReactNode, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

export type BrowserSearchEntry = {
  name: string;
  url: string;
  icon: ReactNode;
};

type Props = {
  isEditingAddress: boolean;
  searching: boolean;
  results: readonly BrowserSearchEntry[];
  onOpen: (url: string) => void;
};

export function BrowserStartPage({ isEditingAddress, searching, results, onOpen }: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const formatDisplayUrl = useCallback((address: string) => {
    const url = new URL(address);
    return url.href.replace(`${url.protocol}//`, '');
  }, []);

  return (
    <ScrollView keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <Text style={[styles.title, isEditingAddress && styles.editingTitle, { color: colors.textPrimary }]}>{t('browser.historyTitle')}</Text>
      {isEditingAddress && <View style={[styles.divider, { backgroundColor: colors.borderThird }]} />}
      {searching && (
        <View style={styles.results}>
          {results.map((entry) => (
            <Pressable
              key={entry.url}
              accessibilityRole="button"
              accessibilityLabel={entry.name}
              onPress={() => onOpen(entry.url)}
              style={({ pressed }) => [styles.result, { backgroundColor: pressed ? colors.underlay : 'transparent' }]}
            >
              {entry.icon}
              <View style={styles.details}>
                <Text numberOfLines={1} style={[styles.name, { color: colors.textPrimary }]}>
                  {entry.name}
                </Text>
                <Text numberOfLines={1} style={[styles.url, { color: colors.textSecondary }]}>
                  {formatDisplayUrl(entry.url)}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}
      {!searching && (
        <View style={styles.empty}>
          <HistoryEmpty width={160} height={160} />
          <Text style={[styles.emptyText, { color: colors.textSecondary }]}>{t('browser.emptyHistory')}</Text>
        </View>
      )}
    </ScrollView>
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
  result: {
    flexDirection: 'row',
    gap: 8,
    minHeight: 64,
    paddingVertical: 12,
    paddingHorizontal: 8,
    marginHorizontal: -8,
    marginBottom: 4,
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
  url: {
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '300',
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
