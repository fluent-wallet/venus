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
  swappi: <Swappi />,
  meson: <Icon source={Meson} width={40} height={40} />,
  wallfreex: <WallFreeX />,
  dforce: <Dforce />,
  'abc-pool': <Icon source={AbcPool} width={40} height={40} />,
  bitunion: <Bitunion />,
};

export function DappLogo({ id }: { id: BuiltInDapp['id'] }) {
  return <View style={styles.logo}>{logos[id]}</View>;
}

const styles = StyleSheet.create({
  logo: {
    width: 40,
    height: 40,
    borderRadius: 20,
    overflow: 'hidden',
  },
});
