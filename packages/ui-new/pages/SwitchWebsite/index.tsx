import ArrowRight from '@assets/icons/arrow-right2.svg';
import NetworkSwitcherIcon from '@components/NetworkIcon/NetworkSwitcherIcon';
import { SheetHeader } from '@components/Sheet';
import Text from '@components/Text';
import AccountField from '@modules/ConnectDapp/AccountField';
import { useTheme } from '@react-navigation/native';
import {
  ConnectionAccountSelectorStackName,
  ConnectWebsiteStackName,
  type StackScreenProps,
  type SwitchWebsiteStackName,
  WebsiteNetworkSelectorStackName,
} from '@router/configs';
import { useAccountById } from '@service/account';
import { useSelectSiteAccount, useSelectSiteNetwork, useSiteConnection } from '@service/siteConnection';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { showMessage } from 'react-native-flash-message';

export default function SwitchWebsite({ navigation, route }: StackScreenProps<typeof SwitchWebsiteStackName>) {
  const { origin, selection, networkChoice } = route.params;
  const { data: state } = useSiteConnection(origin);
  const { data: account } = useAccountById(state?.accountId);
  const { mutateAsync: selectAccount, isPending: selectingAccount } = useSelectSiteAccount(origin);
  const { mutateAsync: selectNetwork, isPending: selectingNetwork } = useSelectSiteNetwork(origin);
  const { colors } = useTheme();
  const { t } = useTranslation();

  useEffect(() => {
    if (!selection) return;
    navigation.setParams({ selection: undefined });
    void selectAccount(selection)
      .then((selected) => {
        if (!selected) {
          navigation.navigate(ConnectWebsiteStackName, {
            origin,
            caip2ChainId: selection.caip2ChainId,
            selectedAccounts: [selection],
            selectedCaip2ChainIds: [selection.caip2ChainId],
          });
        }
      })
      .catch((error: unknown) => showMessage({ message: error instanceof Error ? error.message : String(error), type: 'danger' }));
  }, [navigation, origin, selection, selectAccount]);

  useEffect(() => {
    if (!networkChoice) return;
    navigation.setParams({ networkChoice: undefined });
    void selectNetwork(networkChoice).catch((error: unknown) =>
      showMessage({ message: error instanceof Error ? error.message : String(error), type: 'danger' }),
    );
  }, [navigation, networkChoice, selectNetwork]);

  const network = state?.network;
  const busy = selectingAccount || selectingNetwork;
  return (
    <View collapsable={false} style={styles.container} testID="site-switch">
      <SheetHeader title={t('browser.switchWallet')} />
      {network && (
        <View style={styles.fields}>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => navigation.navigate(WebsiteNetworkSelectorStackName, { currentNetworkId: network.id, returnRouteKey: route.key })}
            testID="site-network"
          >
            <Text style={[styles.label, { color: colors.textSecondary }]}>{t('browser.networkSelected')}</Text>
            <View style={styles.valueRow}>
              <View style={styles.networkIcon}>
                <NetworkSwitcherIcon network={network} />
              </View>
              <Text numberOfLines={1} style={[styles.value, { color: colors.textPrimary }]}>
                {network.name}
              </Text>
              <View style={styles.arrow}>
                <ArrowRight color={colors.textPrimary} width={10} height={17} />
              </View>
            </View>
          </Pressable>
          <AccountField
            accounts={[{ name: account?.nickname ?? '', address: state?.address?.address ?? '' }]}
            bordered={false}
            disabled={busy}
            testID="site-account"
            onSelect={() =>
              navigation.navigate(ConnectionAccountSelectorStackName, {
                caip2ChainId: network.caip2ChainId,
                accountId: state?.accountId ?? null,
                addressId: state?.address?.addressId ?? null,
                returnRouteKey: route.key,
              })
            }
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  fields: { paddingHorizontal: 16, paddingTop: 16, gap: 24 },
  label: { fontSize: 14, fontWeight: '300', marginBottom: 16 },
  valueRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  networkIcon: { width: 32, height: 30, alignItems: 'center' },
  value: { flex: 1, fontSize: 16, fontWeight: '600', lineHeight: 20 },
  arrow: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
});
