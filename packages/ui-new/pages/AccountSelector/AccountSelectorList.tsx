import { sheetLayoutStyles } from '@components/Sheet';
import AccountGroupHeader from '@modules/AccountsList/AccountGroupHeader';
import AccountItemView from '@modules/AccountsList/AccountItemView';
import { styles } from '@modules/AccountsList/styles';
import { useTheme } from '@react-navigation/native';
import type { AccountListItem } from '@service/account';
import type { AccountSection } from '@service/accountSections';
import type { IAccountGroup } from '@service/core';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { useCallback, useMemo } from 'react';
import { Platform, View } from 'react-native';

type AccountListRow =
  | { type: 'group'; key: string; group: IAccountGroup }
  | { type: 'account'; key: string; account: AccountListItem }
  | { type: 'spacing'; key: string };

type Props = {
  sections: readonly AccountSection[];
  currentAccountId?: string;
  currentAddressId?: string | null;
  selectedAddressIds?: readonly string[];
  onSelectAccount: (accountId: string, addressId: string | null) => void;
};

const keyExtractor = (row: AccountListRow) => row.key;
const getItemType = (row: AccountListRow) => row.type;

export default function AccountSelectorList({ sections, currentAccountId, currentAddressId, selectedAddressIds, onSelectAccount }: Props) {
  const { colors } = useTheme();
  const { rows, groupIndices } = useMemo(() => {
    const rows: AccountListRow[] = [];
    const groupIndices: number[] = [];
    for (const section of sections) {
      groupIndices.push(rows.length);
      rows.push({ type: 'group', key: `group:${section.key}`, group: section.group });
      for (const account of section.data) {
        rows.push({ type: 'account', key: `account:${account.id}:${account.addressId ?? ''}`, account });
      }
      rows.push({ type: 'spacing', key: `spacing:${section.key}` });
    }
    return { rows, groupIndices };
  }, [sections]);

  const renderItem = useCallback<ListRenderItem<AccountListRow>>(
    ({ item }) => {
      switch (item.type) {
        case 'group':
          return <AccountGroupHeader {...item.group} type="selector" />;
        case 'account': {
          const multiple = selectedAddressIds !== undefined;
          const isCurrent = multiple
            ? !!item.account.addressId && selectedAddressIds.includes(item.account.addressId)
            : item.account.id === currentAccountId && (currentAddressId === undefined || item.account.addressId === currentAddressId);
          return (
            <AccountItemView
              nickname={item.account.nickname}
              addressValue={item.account.address}
              showSelect={!multiple && isCurrent}
              disabled={!multiple && isCurrent}
              accessibilityRole={multiple ? 'checkbox' : 'button'}
              accessibilityState={{ checked: multiple ? isCurrent : undefined, selected: !multiple && isCurrent }}
              testID={`connection-account-${item.account.addressId ?? item.account.id}`}
              onPress={() => onSelectAccount(item.account.id, item.account.addressId)}
            >
              {multiple && (
                <Checkbox
                  checked={isCurrent}
                  pointerEvents="none"
                  checkColor={colors.bgFourth}
                  style={[styles.accountRight, { borderRadius: 4, backgroundColor: isCurrent ? colors.actionPrimary : 'transparent' }]}
                />
              )}
            </AccountItemView>
          );
        }
        case 'spacing':
          return <View pointerEvents="none" style={styles.placeholder} />;
      }
    },
    [currentAccountId, currentAddressId, selectedAddressIds, onSelectAccount, colors],
  );

  return (
    <FlashList
      testID="accountsList"
      data={rows}
      extraData={selectedAddressIds ?? `${currentAccountId ?? ''}:${currentAddressId ?? ''}`}
      keyExtractor={keyExtractor}
      getItemType={getItemType}
      renderItem={renderItem}
      stickyHeaderIndices={Platform.OS === 'ios' ? groupIndices : undefined}
      style={sheetLayoutStyles.scrollable}
      contentContainerStyle={sheetLayoutStyles.scrollContent}
      nestedScrollEnabled
    />
  );
}

import Checkbox from '@components/Checkbox';
