import Button from '@components/Button';
import { SheetFooter, SheetHeader, sheetLayoutStyles } from '@components/Sheet';
import AccountSelectorList from '@pages/AccountSelector/AccountSelectorList';
import { CommonActions, useTheme } from '@react-navigation/native';
import type { ConnectionAccountSelectorStackName, StackScreenProps } from '@router/configs';
import { useAccountGroups } from '@service/accountGroup';
import { buildAccountSections } from '@service/accountSections';
import { useConnectionAccounts } from '@service/connectionAccounts';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

export default function ConnectionAccountSelector({ navigation, route }: StackScreenProps<typeof ConnectionAccountSelectorStackName>) {
  const params = route.params;
  const { caip2ChainId, allowedAddressIds, returnRouteKey } = params;
  const { t } = useTranslation();
  const { colors } = useTheme();
  const accounts = useConnectionAccounts(caip2ChainId, allowedAddressIds);
  const groups = useAccountGroups(true);

  const sections = useMemo(() => buildAccountSections(accounts.data ?? [], groups.data ?? []), [accounts.data, groups.data]);
  const [selectedAddressIds, setSelectedAddressIds] = useState(params.selectedAddressIds);
  const selected = sections.flatMap((section) => section.data).filter((account) => selectedAddressIds.includes(account.addressId));

  const confirm = () => {
    if (!selected.length) return;

    navigation.dispatch({
      ...CommonActions.setParams({
        selectedAccounts: selected.map((account) => ({ accountId: account.id, addressId: account.addressId, caip2ChainId: account.caip2ChainId })),
      }),
      source: returnRouteKey,
    });
    navigation.goBack();
  };

  return (
    <View collapsable={false} style={sheetLayoutStyles.scrollable}>
      <SheetHeader title={t('dappConnection.selectAccount')} />
      <AccountSelectorList
        sections={sections}
        selectedAddressIds={selectedAddressIds}
        selectionStyle="filled"
        onSelectAccount={(_accountId, addressId) => {
          if (!addressId) return;

          setSelectedAddressIds((ids) => (ids.includes(addressId) ? ids.filter((id) => id !== addressId) : [...ids, addressId]));
        }}
      />
      <SheetFooter>
        <Button
          style={[{ height: 48 }, !selected.length && { backgroundColor: colors.buttonFourth }]}
          testID="connection-accounts-confirm"
          disabled={!selected.length}
          onPress={confirm}
        >
          {t('common.confirm')}
        </Button>
      </SheetFooter>
    </View>
  );
}
