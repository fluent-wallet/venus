import ArrowRight from '@assets/icons/arrow-right2.svg';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import { shortenAddress } from '@utils/address';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

type Props = { accountName: string; address: string; onSelect: () => void; bordered?: boolean; disabled?: boolean; testID?: string };

export default function AccountField({ accountName, address, onSelect, bordered = true, disabled, testID = 'account' }: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <Pressable accessibilityRole="button" onPress={onSelect} disabled={disabled} testID={testID}>
      <Text style={[styles.label, { color: colors.textSecondary }]}>{t('wc.proposal.accountSelected')}</Text>
      <View style={[styles.row, bordered ? [styles.bordered, { borderColor: colors.borderFourth }] : styles.switchRow]}>
        <Text numberOfLines={bordered ? undefined : 1} style={[styles.value, !bordered && styles.switchValue, { color: colors.textPrimary }]}>
          {accountName}
          {address || bordered ? `(${shortenAddress(address)})` : ''}
        </Text>
        <View style={!bordered && styles.arrow}>
          <ArrowRight color={colors.textPrimary} width={bordered ? 16 : 10} height={bordered ? 16 : 17} />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 14, fontWeight: '300', marginBottom: 16 },
  row: { flexDirection: 'row', alignItems: 'center' },
  bordered: { padding: 16, borderWidth: 1, borderRadius: 6 },
  value: { fontSize: 16, fontWeight: '600', lineHeight: 20, marginRight: 4 },
  switchRow: { minHeight: 24 },
  switchValue: { flexShrink: 1 },
  arrow: { marginLeft: 'auto', width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
});
