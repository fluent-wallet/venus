import Icon from '@components/Icon';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import type { INetwork } from '@service/core';
import { StyleSheet, View } from 'react-native';
import { BUILT_IN_NETWORK_ICONS } from './assets';

type NetworkSwitcherIconProps = {
  network: Pick<INetwork, 'caip2ChainId' | 'icon'>;
};

export default function NetworkSwitcherIcon({ network }: NetworkSwitcherIconProps) {
  const { colors } = useTheme();
  const tag = BUILT_IN_NETWORK_ICONS[network.caip2ChainId];

  return (
    <>
      <View style={styles.icon}>
        <Icon source={network.icon ?? undefined} width={24} height={24} />
      </View>
      {tag && (
        <View style={[styles.tag, { backgroundColor: tag.color }]}>
          <Text style={[styles.text, { color: colors.textFourth }]} numberOfLines={1} ellipsizeMode="tail">
            {tag.label}
          </Text>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  icon: { width: 24, height: 24 },
  tag: { position: 'absolute', bottom: 2, paddingHorizontal: 4, borderRadius: 4, maxWidth: 32, overflow: 'hidden' },
  text: { fontSize: 6, lineHeight: 8 },
});
