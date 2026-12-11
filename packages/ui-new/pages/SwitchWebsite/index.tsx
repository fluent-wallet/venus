import { SheetHeader, sheetLayoutStyles } from '@components/Sheet';
import AccountSelectorList from '@pages/AccountSelector/AccountSelectorList';
import { ConnectWebsiteStackName, type StackScreenProps, type SwitchWebsiteStackName } from '@router/configs';
import { useAccountGroups } from '@service/accountGroup';
import { buildAccountSections } from '@service/accountSections';
import { useConnectionAccounts } from '@service/connectionAccounts';
import { useSelectSiteAccount, useSiteAuthorizedAddresses, useSiteConnection } from '@service/siteConnection';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { showMessage } from 'react-native-flash-message';

export default function SwitchWebsite({ navigation, route }: StackScreenProps<typeof SwitchWebsiteStackName>) {
  const { origin } = route.params;
  const { data: connection } = useSiteConnection(origin);
  const caip2ChainId = connection?.network?.caip2ChainId;
  const { data: accounts = [] } = useConnectionAccounts(caip2ChainId);
  const { data: groups = [] } = useAccountGroups(true);
  const { data: authorized = [] } = useSiteAuthorizedAddresses(origin, caip2ChainId);
  const { mutateAsync: selectAccount, isPending } = useSelectSiteAccount(origin);

  const sections = useMemo(() => buildAccountSections(accounts, groups), [accounts, groups]);
  const { t } = useTranslation();

  async function handleSelect(accountId: string, addressId: string | null) {
    if (!addressId || !caip2ChainId || isPending) return;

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
      showMessage({ message: error instanceof Error ? error.message : String(error), type: 'danger' });
    }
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
        disabled={isPending}
        onSelectAccount={handleSelect}
      />
    </View>
  );
}
