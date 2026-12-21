import AuthorizedIcon from '@assets/icons/authorized.webp';
import Checkbox from '@components/Checkbox';
import { sheetLayoutStyles } from '@components/Sheet';
import Text from '@components/Text';
import AccountGroupHeader from '@modules/AccountsList/AccountGroupHeader';
import AccountItemView from '@modules/AccountsList/AccountItemView';
import { styles } from '@modules/AccountsList/styles';
import { useTheme } from '@react-navigation/native';
import type { AccountListItem } from '@service/account';
import type { AccountSection } from '@service/accountSections';
import type { IAccountGroup } from '@service/core';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { Image } from 'expo-image';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, StyleSheet, View } from 'react-native';

type AccountListRow =
  | { type: 'group'; key: string; group: IAccountGroup }
  | { type: 'account'; key: string; account: AccountListItem }
  | { type: 'spacing'; key: string };

type Props = {
  sections: readonly AccountSection[];
  currentAccountId?: string;
  currentAddressId?: string | null;
  selectedAddressIds?: readonly string[];
  authorizedAddressIds?: readonly string[];
  selectionStyle: 'outline' | 'filled';
  disabled?: boolean;
  onSelectAccount: (accountId: string, addressId: string | null) => void;
};

const keyExtractor = (row: AccountListRow) => row.key;
const getItemType = (row: AccountListRow) => row.type;

export default function AccountSelectorList({
  sections,
  currentAccountId,
  currentAddressId,
  selectedAddressIds,
  authorizedAddressIds,
  selectionStyle,
  disabled,
  onSelectAccount,
}: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();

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
          const filledSelection = selectionStyle === 'filled';
          const isCurrent = multiple
            ? !!item.account.addressId && selectedAddressIds.includes(item.account.addressId)
            : item.account.id === currentAccountId && (currentAddressId === undefined || item.account.addressId === currentAddressId);

          return (
            <AccountItemView
              nickname={item.account.nickname}
              nameAccessory={
                item.account.addressId && authorizedAddressIds?.includes(item.account.addressId) ? (
                  <View style={[badgeStyles.container, { backgroundColor: colors.textFifth }]} testID={`site-authorized-${item.account.addressId}`}>
                    <Image source={AuthorizedIcon} style={badgeStyles.icon} />
                    <Text style={[badgeStyles.text, { color: colors.textPrimary }]}>{t('dappConnection.authorized')}</Text>
                  </View>
                ) : undefined
              }
              addressValue={item.account.address}
              showSelect={!multiple && !filledSelection && isCurrent}
              disabled={disabled || (!multiple && isCurrent)}
              accessibilityRole={multiple ? 'checkbox' : 'button'}
              accessibilityState={{ checked: multiple ? isCurrent : undefined, selected: !multiple && isCurrent }}
              testID={`connection-account-${item.account.addressId ?? item.account.id}`}
              onPress={() => onSelectAccount(item.account.id, item.account.addressId)}
            >
              {(multiple || (filledSelection && isCurrent)) && (
                <Checkbox
                  checked={isCurrent}
                  pointerEvents="none"
                  checkColor={filledSelection ? colors.bgFourth : colors.up}
                  style={[styles.accountRight, { borderRadius: 4, backgroundColor: filledSelection && isCurrent ? colors.actionPrimary : 'transparent' }]}
                />
              )}
            </AccountItemView>
          );
        }
        case 'spacing':
          return <View pointerEvents="none" style={styles.placeholder} />;
      }
    },
    [currentAccountId, currentAddressId, selectedAddressIds, authorizedAddressIds, selectionStyle, disabled, onSelectAccount, colors, t],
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

const badgeStyles = StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, paddingVertical: 2, borderRadius: 2 },
  icon: { width: 16, height: 16 },
  text: { fontSize: 12, fontWeight: '300', lineHeight: 16 },
});
