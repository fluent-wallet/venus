import Add from '@assets/icons/add.svg';
import ArrowLeft from '@assets/icons/arrow-left.svg';
import Clear from '@assets/icons/clear.svg';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import type { BrowserTab } from '@service/core';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DappLogo } from '../Home/DappLogo';
import { BUILT_IN_DAPPS } from '../Home/dapps';
import { BrowserSiteIcon } from './BrowserSiteIcon';

type Props = {
  tabs: BrowserTab[];
  activeTabId: string | null;
  onBack: () => void;
  onNew: () => void;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
};

export function BrowserTabsPage({ tabs, activeTabId, onBack, onNew, onSelect, onClose }: Props) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.bgPrimary,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        },
      ]}
    >
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.return')}
          onPress={onBack}
          style={({ pressed }) => [
            styles.back,
            {
              borderColor: colors.borderThird,
              backgroundColor: pressed ? colors.underlay : 'transparent',
            },
          ]}
        >
          <ArrowLeft color={colors.iconPrimary} />
        </Pressable>
        <Text style={[styles.title, { color: colors.textPrimary }]}>{t('browser.openTabs')}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('browser.newTab')}
          onPress={onNew}
          style={({ pressed }) => [
            styles.add,
            {
              borderColor: colors.borderThird,
              backgroundColor: pressed ? colors.underlay : 'transparent',
            },
          ]}
        >
          <Add color={colors.iconPrimary} />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.grid}>
        {tabs.map((tab) => {
          const name = tab.url ? new URL(tab.url).hostname : t('browser.newTab');
          const dapp = BUILT_IN_DAPPS.find(({ url }) => url === tab.url);
          return (
            <View
              key={tab.id}
              style={[
                styles.card,
                {
                  backgroundColor: colors.bgFourth,
                  borderColor: tab.id === activeTabId ? colors.borderPrimary : colors.borderFourth,
                },
              ]}
            >
              <View pointerEvents="box-none" style={styles.cardHeader}>
                <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.site}>
                  {dapp ? <DappLogo id={dapp.id} size={16} /> : <BrowserSiteIcon url={tab.iconUrl} size={16} />}
                  <Text numberOfLines={1} style={[styles.domain, { color: colors.textSecondary }]}>
                    {name}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${t('browser.closeTab')} ${name}`}
                  onPress={() => onClose(tab.id)}
                  hitSlop={4}
                  style={({ pressed }) => [
                    styles.close,
                    {
                      backgroundColor: pressed ? colors.underlay : 'transparent',
                    },
                  ]}
                >
                  <Clear color={colors.iconPrimary} />
                </Pressable>
              </View>
              <View pointerEvents="none" style={[styles.preview, { borderColor: colors.borderFourth }]}>
                {tab.previewUri && <Image source={tab.previewUri} style={styles.image} contentFit="cover" contentPosition="top" />}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={name}
                onPress={() => onSelect(tab.id)}
                style={({ pressed }) => [
                  styles.cardPress,
                  {
                    backgroundColor: pressed ? colors.underlay : 'transparent',
                  },
                ]}
              />
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { ...StyleSheet.absoluteFill, zIndex: 2 },
  header: {
    height: 40,
    marginHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: { fontSize: 16, fontWeight: '600' },
  back: {
    width: 40,
    height: 40,
    borderWidth: 1,
    borderTopLeftRadius: 6,
    borderBottomLeftRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  add: {
    width: 40,
    height: 40,
    borderWidth: 1,
    borderTopRightRadius: 6,
    borderBottomRightRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grid: {
    paddingHorizontal: 16,
    paddingTop: 40,
    paddingBottom: 24,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 16,
  },
  card: {
    width: '47.65%',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingBottom: 7,
    overflow: 'hidden',
  },
  cardHeader: {
    height: 31,
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 1,
  },
  cardPress: { ...StyleSheet.absoluteFill, opacity: 0.35 },
  site: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4 },
  domain: { flex: 1, fontSize: 12, fontWeight: '300' },
  close: {
    width: 24,
    height: 24,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  preview: {
    width: '100%',
    aspectRatio: 1,
    borderWidth: 1,
    borderRadius: 8,
    overflow: 'hidden',
  },
  image: { width: '100%', height: '100%' },
});
