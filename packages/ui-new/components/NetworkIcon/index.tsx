import Icon from '@components/Icon';
import Text from '@components/Text';
import type { NetworkType } from '@core/utils/consts';
import { useTheme } from '@react-navigation/native';
import type { INetwork } from '@service/core';
import { StyleSheet, View } from 'react-native';

const NETWORK_TAG_MAP: Record<NetworkType, { color: string; labels: Record<number, string> }> = {
  Conflux: { color: '#38A1DB', labels: { 1: 'C Test', 1029: 'Core' } },
  Ethereum: { color: '#17B38A', labels: { 1030: 'eSpace', 71: 'E Test' } },
};

export default function NetworkIcon({ network }: { network: Pick<INetwork, 'icon' | 'networkType' | 'netId'> }) {
  const { colors } = useTheme();
  const config = NETWORK_TAG_MAP[network.networkType];
  const label = config?.labels[network.netId];
  return (
    <>
      <Icon source={network.icon} width={24} height={24} />
      {label && (
        <View style={[styles.tag, { backgroundColor: config.color }]}>
          <Text style={[styles.text, { color: colors.textFourth }]} numberOfLines={1} ellipsizeMode="tail">
            {label}
          </Text>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  tag: { position: 'absolute', bottom: 2, paddingHorizontal: 4, borderRadius: 4, maxWidth: 32, overflow: 'hidden' },
  text: { fontSize: 6, lineHeight: 8 },
});
