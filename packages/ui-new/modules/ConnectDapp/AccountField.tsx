import ArrowRight from '@assets/icons/arrow-right2.svg';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import { shortenAddress } from '@utils/address';
import { toDataUrl } from '@utils/blockies';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

export type ConnectionAccountSummary = { name: string; address: string };
type Props = { accounts: ConnectionAccountSummary[]; onSelect: () => void; bordered?: boolean; disabled?: boolean; testID?: string };

export default function AccountField({ accounts, onSelect, bordered = true, disabled, testID = 'account' }: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <Pressable accessibilityRole="button" onPress={onSelect} disabled={disabled} testID={testID}>
      <Text style={[styles.label, { color: colors.textSecondary }]}>{t(bordered ? 'dappConnection.accountSelected' : 'wc.proposal.accountSelected')}</Text>
      {bordered && <Text style={[styles.hint, { color: colors.textSecondary }]}>{t('dappConnection.multipleAccountsHint')}</Text>}
      <View style={[styles.row, bordered ? [styles.bordered, { borderColor: colors.borderFourth }] : styles.switchRow]}>
        {accounts.length > 1 && (
          <View style={styles.avatars}>
            {accounts.slice(0, 5).map((account, index) => (
              <Image key={`${account.address}:${index}`} source={{ uri: toDataUrl(account.address) }} style={styles.avatar} />
            ))}
          </View>
        )}
        <Text numberOfLines={bordered ? undefined : 1} style={[styles.value, !bordered && styles.switchValue, { color: colors.textPrimary }]}>
          {accounts.length > 1
            ? t('dappConnection.accountsCount', { count: accounts.length })
            : accounts.length === 1
              ? `${accounts[0].name}${accounts[0].address ? `(${shortenAddress(accounts[0].address)})` : ''}`
              : t('dappConnection.selectAccount')}
        </Text>
        <View style={!bordered && styles.arrow}>
          <ArrowRight color={colors.textPrimary} width={bordered ? 16 : 10} height={bordered ? 16 : 17} />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 14, fontWeight: '300', lineHeight: 18, marginBottom: 4 },
  hint: { fontSize: 14, fontWeight: '300', lineHeight: 18, marginBottom: 16 },
  row: { flexDirection: 'row', alignItems: 'center' },
  bordered: { paddingHorizontal: 16, paddingVertical: 8, minHeight: 50, borderWidth: 1, borderRadius: 6, flexWrap: 'wrap', alignContent: 'center' },
  value: { fontSize: 16, fontWeight: '600', lineHeight: 20, marginRight: 4 },
  switchRow: { minHeight: 24, marginTop: 12 },
  switchValue: { flexShrink: 1 },
  arrow: { marginLeft: 'auto', width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  avatars: { flexDirection: 'row', gap: 8, marginRight: 8 },
  avatar: { width: 32, height: 32, borderRadius: 16 },
});
