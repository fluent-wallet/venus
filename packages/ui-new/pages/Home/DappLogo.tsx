import AbcPool from '@assets/images/dapps/abc-pool.webp';
import Bitunion from '@assets/images/dapps/bitunion.svg';
import Dforce from '@assets/images/dapps/dforce.svg';
import Meson from '@assets/images/dapps/meson.webp';
import Swappi from '@assets/images/dapps/swappi.svg';
import WallFreeX from '@assets/images/dapps/wallfreex.svg';
import Icon from '@components/Icon';
import { StyleSheet, View } from 'react-native';
import type { BuiltInDapp } from './dapps';

const logos = {
  swappi: (size: number) => <Swappi width={size} height={size} />,
  meson: (size: number) => <Icon source={Meson} width={size} height={size} />,
  wallfreex: (size: number) => <WallFreeX width={size} height={size} />,
  dforce: (size: number) => <Dforce width={size} height={size} />,
  'abc-pool': (size: number) => <Icon source={AbcPool} width={size} height={size} />,
  bitunion: (size: number) => <Bitunion width={size} height={size} />,
};

export function DappLogo({ id, size = 40 }: { id: BuiltInDapp['id']; size?: number }) {
  return <View style={[styles.logo, { width: size, height: size, borderRadius: size / 2 }]}>{logos[id](size)}</View>;
}

const styles = StyleSheet.create({
  logo: {
    overflow: 'hidden',
  },
});
