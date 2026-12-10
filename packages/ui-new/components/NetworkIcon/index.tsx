import Icon from '@components/Icon';
import type { INetwork } from '@service/core';
import { StyleSheet, View } from 'react-native';
import { BUILT_IN_NETWORK_ICONS } from './assets';

type NetworkIconProps = {
  network: Pick<INetwork, 'caip2ChainId' | 'icon'>;
  size?: number;
};

export default function NetworkIcon({ network, size = 24 }: NetworkIconProps) {
  const asset = BUILT_IN_NETWORK_ICONS[network.caip2ChainId];
  const Logo = asset?.Logo;

  return (
    <View style={[styles.icon, { width: size, height: size }, asset && { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: asset.color }]}>
      {Logo ? <Logo width={size - 2} height={size - 2} /> : <Icon source={network.icon ?? undefined} width={size} height={size} />}
    </View>
  );
}

const styles = StyleSheet.create({
  icon: { borderRadius: 4, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
