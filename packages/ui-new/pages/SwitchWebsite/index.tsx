import Button from '@components/Button';
import { SheetFooter, SheetHeader, sheetLayoutStyles } from '@components/Sheet';
import AccountSelectorList from '@pages/AccountSelector/AccountSelectorList';
import { useTheme } from '@react-navigation/native';
import { ConnectWebsiteStackName, type StackScreenProps, type SwitchWebsiteStackName } from '@router/configs';
import { useAccountGroups } from '@service/accountGroup';
import { buildAccountSections } from '@service/accountSections';
import { useConnectionAccounts } from '@service/connectionAccounts';
import { useDisconnectSite, useSelectSiteAccount, useSiteAuthorizedAddresses, useSiteConnection } from '@service/siteConnection';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { showMessage } from 'react-native-flash-message';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

function showError(error: unknown) {
  showMessage({ message: error instanceof Error ? error.message : String(error), type: 'danger' });
}

export default function SwitchWebsite({ navigation, route }: StackScreenProps<typeof SwitchWebsiteStackName>) {
  const { origin } = route.params;
  const { colors } = useTheme();
  const { top } = useSafeAreaInsets();
  const { data: connection } = useSiteConnection(origin);
  const caip2ChainId = connection?.network?.caip2ChainId;
  const { data: accounts = [] } = useConnectionAccounts(caip2ChainId);
  const { data: groups = [] } = useAccountGroups(true);
  const { data: authorized = [] } = useSiteAuthorizedAddresses(origin, caip2ChainId);
  const { mutateAsync: selectAccount, isPending: selecting } = useSelectSiteAccount(origin);
  const { mutate: disconnect, isPending: disconnecting } = useDisconnectSite();
  const busy = selecting || disconnecting;

  const sections = useMemo(() => buildAccountSections(accounts, groups), [accounts, groups]);
  const { t } = useTranslation();

  async function handleSelect(accountId: string, addressId: string | null) {
    if (!addressId || !caip2ChainId || busy) return;

    try {
      const selection = { accountId, addressId, caip2ChainId };
      if (await selectAccount(selection)) {
        navigation.goBack();
      } else {
        navigation.replace(ConnectWebsiteStackName, {
          origin,
          caip2ChainId,
          selectedAccounts: [selection],
          selectedCaip2ChainIds: [caip2ChainId],
        });
      }
    } catch (error) {
      showError(error);
    }
  }

  function handleDisconnect() {
    disconnect(origin, {
      onSuccess: () => {
        navigation.goBack();
        showMessage({ message: t('dappConnection.allAccountsDisconnected'), type: 'success', position: { top: top + 54 } });
      },
      onError: showError,
    });
  }

  return (
    <View collapsable={false} style={sheetLayoutStyles.scrollable} testID="site-switch">
      <SheetHeader title={t('dappConnection.selectAccount')} />
      <AccountSelectorList
        sections={sections}
        currentAccountId={connection?.accountId ?? undefined}
        currentAddressId={connection?.address?.addressId}
        authorizedAddressIds={authorized.map((address) => address.addressId)}
        selectionStyle="filled"
        disabled={busy}
        onSelectAccount={handleSelect}
      />
      <SheetFooter>
        <Button
          testID="site-disconnect-all"
          style={{ height: 48, borderColor: colors.down, backgroundColor: colors.bgPrimary }}
          textColor={colors.down}
          disabled={busy || !connection?.address}
          loading={disconnecting}
          onPress={handleDisconnect}
        >
          {t('dappConnection.disconnectAllAccounts')}
        </Button>
      </SheetFooter>
    </View>
  );
}
