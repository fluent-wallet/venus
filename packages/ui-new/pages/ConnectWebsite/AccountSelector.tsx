import { SheetHeader, sheetLayoutStyles } from '@components/Sheet';
import AccountSelectorList from '@pages/AccountSelector/AccountSelectorList';
import { CommonActions } from '@react-navigation/native';
import type { ConnectionAccountSelectorStackName, StackScreenProps } from '@router/configs';
import { useAccountGroups } from '@service/accountGroup';
import { buildAccountSections } from '@service/accountSections';
import { useConnectionAccounts } from '@service/connectionAccounts';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

export default function ConnectionAccountSelector({ navigation, route }: StackScreenProps<typeof ConnectionAccountSelectorStackName>) {
  const { caip2ChainId, accountId, addressId, allowedAddressIds, returnRouteKey } = route.params;
  const { t } = useTranslation();
  const accounts = useConnectionAccounts(caip2ChainId, allowedAddressIds);
  const groups = useAccountGroups(true);
  const sections = useMemo(() => buildAccountSections(accounts.data ?? [], groups.data ?? []), [accounts.data, groups.data]);

  return (
    <View collapsable={false} style={sheetLayoutStyles.scrollable}>
      <SheetHeader title={t('common.account')} />
      <AccountSelectorList
        sections={sections}
        currentAccountId={accountId ?? undefined}
        currentAddressId={addressId}
        onSelectAccount={(accountId, addressId) => {
          if (!addressId) return;
          const selected = accounts.data?.find((account) => account.id === accountId && account.addressId === addressId);
          if (!selected) return;
          navigation.dispatch({
            ...CommonActions.setParams({ selection: { accountId, addressId, caip2ChainId: selected.caip2ChainId } }),
            source: returnRouteKey,
          });
          navigation.goBack();
        }}
      />
    </View>
  );
}
