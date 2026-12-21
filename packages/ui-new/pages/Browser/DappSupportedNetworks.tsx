import NetworkIcon from '@components/NetworkIcon';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import type { DappNetwork } from '../Home/dapps';

const COLLAPSED_NETWORK_COUNT = 5;

export function DappSupportedNetworks({ networks }: { networks: readonly DappNetwork[] }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  if (!networks.length) return null;

  const visible = expanded ? networks : networks.slice(0, COLLAPSED_NETWORK_COUNT);
  const remainingCount = networks.length - visible.length;

  return (
    <View style={styles.section} testID="dapp-supported-networks">
      <Text style={[styles.label, { color: colors.textSecondary }]}>{t('browser.externalWebsite.supportedNetworks')}</Text>
      <View style={styles.networks}>
        {visible.map((network) => (
          <DappNetworkIcon key={network.caip2ChainId} network={network} />
        ))}
        {remainingCount > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('browser.externalWebsite.expandNetworks')}
            accessibilityState={{ expanded: false }}
            onPress={() => setExpanded(true)}
            hitSlop={8}
            testID="expand-dapp-networks"
          >
            <Text style={[styles.more, { color: colors.textPrimary }]}>
              {`+${remainingCount} `}
              <Text style={styles.expand}>{t('browser.externalWebsite.expand')}</Text>
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

function DappNetworkIcon({ network }: { network: DappNetwork }) {
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={network.name} style={styles.icon}>
      <NetworkIcon network={network} size={22} />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '300' },
  networks: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  icon: { width: 22, height: 22 },
  more: { fontSize: 12, lineHeight: 22 },
  expand: { textDecorationLine: 'underline' },
});
