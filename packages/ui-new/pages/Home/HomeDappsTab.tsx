import AbcPool from '@assets/images/dapps/abc-pool.webp';
import Bitunion from '@assets/images/dapps/bitunion.svg';
import Dforce from '@assets/images/dapps/dforce.svg';
import Meson from '@assets/images/dapps/meson.webp';
import Swappi from '@assets/images/dapps/swappi.svg';
import WallFreeX from '@assets/images/dapps/wallfreex.svg';
import Button from '@components/Button';
import Icon from '@components/Icon';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import type React from 'react';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { BUILT_IN_DAPPS, type BuiltInDapp } from './dapps';
import { HomeTabList } from './HomeTabList';
import type { HomeTabScrollBinding } from './useHomeTabScroll';

const logos = {
  swappi: <Swappi />,
  meson: <Icon source={Meson} width={40} height={40} />,
  wallfreex: <WallFreeX />,
  dforce: <Dforce />,
  'abc-pool': <Icon source={AbcPool} width={40} height={40} />,
  bitunion: <Bitunion />,
};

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
  const contentContainerStyle = useMemo(() => ({ paddingTop: topInset + 16, paddingHorizontal: 16 }), [topInset]);
  const renderContentItem = useCallback(
    (item: HomeDappsRow) => {
      if (item.kind === 'search-more') {
        return (
          <View style={styles.searchMore}>
            <Button style={styles.searchMoreButton}>{t('browser.searchMore')}</Button>
          </View>
        );
      }

      return (
        <View style={styles.row}>
          <View style={styles.logo}>{logos[item.dapp.id]}</View>
          <View style={styles.details}>
            <Text numberOfLines={1} style={[styles.name, { color: colors.textPrimary }]}>
              {item.dapp.name}
            </Text>
            <Text numberOfLines={1} style={[styles.description, { color: colors.textSecondary }]}>
              {t(item.dapp.descriptionKey)}
            </Text>
          </View>
        </View>
      );
    },
    [colors.textPrimary, colors.textSecondary, t],
  );

  return (
    <HomeTabList
      scroll={scroll}
      contentRows={contentRows}
      renderContentItem={renderContentItem}
      topInset={topInset}
      minimumContentHeight={minimumContentHeight}
      contentContainerStyle={contentContainerStyle}
      getItemType={(item) => item.kind}
    />
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 8,
    minHeight: 40,
    marginBottom: 28,
  },
  logo: {
    width: 40,
    height: 40,
    borderRadius: 20,
    overflow: 'hidden',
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
    paddingTop: 12,
  },
  searchMoreButton: {
    height: 48,
  },
});
