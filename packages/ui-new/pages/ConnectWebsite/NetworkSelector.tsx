import Button from '@components/Button';
import Checkbox from '@components/Checkbox';
import NetworkIcon from '@components/NetworkIcon';
import { SheetBody, SheetFooter, SheetHeader, SheetScrollView, sheetLayoutStyles } from '@components/Sheet';
import Text from '@components/Text';
import { ChainType } from '@core/utils/consts';
import { CommonActions, useTheme } from '@react-navigation/native';
import type { ConnectionNetworkSelectorStackName, StackScreenProps } from '@router/configs';
import { sortConnectionNetworks, useNetworks } from '@service/network';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

export default function ConnectionNetworkSelector({ navigation, route }: StackScreenProps<typeof ConnectionNetworkSelectorStackName>) {
  const { allowedCaip2ChainIds, selectedCaip2ChainIds, requiredCaip2ChainIds = [], returnRouteKey } = route.params;
  const { data: networks = [] } = useNetworks();
  const [selectedIds, setSelectedIds] = useState(selectedCaip2ChainIds);
  const { colors } = useTheme();
  const { t } = useTranslation();
  const available = sortConnectionNetworks(networks.filter((network) => allowedCaip2ChainIds.includes(network.caip2ChainId)));
  const selected = available.filter((network) => selectedIds.includes(network.caip2ChainId));
  const canConfirm = selected.length > 0 && requiredCaip2ChainIds.every((chainId) => selected.some((network) => network.caip2ChainId === chainId));
  const groups = [
    { title: t('dappConnection.defaultNetworks'), networks: available.filter((network) => network.builtin && network.chainType !== ChainType.Testnet) },
    { title: t('dappConnection.customNetworks'), networks: available.filter((network) => !network.builtin && network.chainType !== ChainType.Testnet) },
    { title: t('dappConnection.testnets'), networks: available.filter((network) => network.chainType === ChainType.Testnet) },
  ];

  return (
    <View collapsable={false} style={sheetLayoutStyles.scrollable}>
      <SheetHeader title={t('dappConnection.selectNetwork')} />
      <SheetScrollView>
        <SheetBody>
          {groups
            .filter((group) => group.networks.length)
            .map((group) => (
              <View key={group.title} style={styles.group}>
                <Text style={[styles.label, { color: colors.textSecondary }]}>{group.title}</Text>
                {group.networks.map((network) => {
                  const checked = selectedIds.includes(network.caip2ChainId);
                  const required = requiredCaip2ChainIds.includes(network.caip2ChainId);
                  return (
                    <Pressable
                      key={network.caip2ChainId}
                      testID={`connection-network-${network.caip2ChainId}`}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked, disabled: required }}
                      disabled={required}
                      style={styles.row}
                      onPress={() => setSelectedIds((ids) => (checked ? ids.filter((id) => id !== network.caip2ChainId) : [...ids, network.caip2ChainId]))}
                    >
                      <NetworkIcon network={network} size={24} />
                      <Text style={[styles.name, { color: colors.textPrimary }]}>{network.name}</Text>
                      <Checkbox
                        checked={checked}
                        pointerEvents="none"
                        checkColor={colors.bgFourth}
                        style={{ borderRadius: 4, backgroundColor: checked ? colors.actionPrimary : 'transparent' }}
                      />
                    </Pressable>
                  );
                })}
              </View>
            ))}
        </SheetBody>
      </SheetScrollView>
      <SheetFooter>
        <Button
          testID="connection-networks-confirm"
          style={[{ height: 48 }, !canConfirm && { backgroundColor: colors.buttonFourth }]}
          disabled={!canConfirm}
          onPress={() => {
            navigation.dispatch({
              ...CommonActions.setParams({ selectedCaip2ChainIds: selected.map((network) => network.caip2ChainId) }),
              source: returnRouteKey,
            });
            navigation.goBack();
          }}
        >
          {t('common.confirm')}
        </Button>
      </SheetFooter>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { marginTop: 20 },
  label: { fontSize: 14, lineHeight: 18, marginBottom: 8 },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flex: 1, fontSize: 14, lineHeight: 18 },
});
