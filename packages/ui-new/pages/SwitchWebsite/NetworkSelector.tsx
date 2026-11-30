import { SheetHeader, sheetLayoutStyles } from '@components/Sheet';
import NetworksList from '@modules/NetworksList';
import { CommonActions } from '@react-navigation/native';
import type { StackScreenProps, WebsiteNetworkSelectorStackName } from '@router/configs';
import { useNetworks } from '@service/network';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

export default function WebsiteNetworkSelector({ navigation, route }: StackScreenProps<typeof WebsiteNetworkSelectorStackName>) {
  const { currentNetworkId, returnRouteKey } = route.params;
  const { data: networks = [] } = useNetworks();
  const { t } = useTranslation();
  return (
    <View collapsable={false} style={sheetLayoutStyles.scrollable}>
      <SheetHeader title={t('common.network')} />
      <NetworksList
        networks={networks.filter((network) => !!network.endpoint)}
        currentNetworkId={currentNetworkId}
        onSelectNetwork={(networkId) => {
          const network = networks.find((network) => network.id === networkId);
          if (!network) return;
          navigation.dispatch({ ...CommonActions.setParams({ networkChoice: network.caip2ChainId }), source: returnRouteKey });
          navigation.goBack();
        }}
      />
    </View>
  );
}
