import ArrowRight from '@assets/icons/arrow-right2.svg';
import Button from '@components/Button';
import Icon from '@components/Icon';
import { SheetBody, SheetFooter, SheetHandle, SheetScrollView } from '@components/Sheet';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import { shortenAddress } from '@utils/address';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

type Props = {
  name: string;
  url: string;
  icons: string[];
  accountName: string;
  address: string;
  networks: Array<{ id: string; icon: string; name: string }>;
  onSelectAccount: () => void;
  onApprove: () => void;
  onReject: () => void;
  approving: boolean;
  rejecting: boolean;
  disabled?: boolean;
};

export default function ConnectDapp({
  name,
  url,
  icons,
  accountName,
  address,
  networks,
  onSelectAccount,
  onApprove,
  onReject,
  approving,
  rejecting,
  disabled,
}: Props) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const isHTTPS = url.startsWith('https://');
  return (
    <View style={styles.container} collapsable={false}>
      <SheetHandle />
      <SheetScrollView>
        <SheetBody>
          <View style={styles.info}>
            <Image source={icons[0]} style={styles.icon} />
            <Text style={[styles.textStrong, styles.name, { color: colors.textPrimary }]}>{name}</Text>
            <Text style={[styles.describe, { color: colors.textPrimary }]}>{t('wc.proposal.describe')}</Text>
            <View style={styles.url}>
              {!isHTTPS ? <Text style={[styles.urlWarning, { borderColor: colors.down, color: colors.down }]}>{t('common.unsafe')}</Text> : null}
              <Text style={{ color: isHTTPS ? colors.up : colors.down, textDecorationLine: isHTTPS ? 'none' : 'underline' }}>{url}</Text>
            </View>
          </View>
          <Pressable onPress={() => onSelectAccount()} testID="account">
            <View>
              <Text style={[styles.label, { color: colors.textSecondary }]}>{t('wc.proposal.accountSelected')}</Text>
              <View style={[styles.account, { borderColor: colors.borderFourth }]}>
                <Text style={[styles.textStrong, { color: colors.textPrimary, marginRight: 4 }]}>
                  {accountName}
                  {`(${shortenAddress(address)})`}
                </Text>
                <ArrowRight color={colors.textPrimary} width={16} height={16} />
              </View>
            </View>
          </Pressable>
          <View style={styles.networkWarp}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>{t('common.network')}</Text>
            <View style={styles.network}>
              {networks.map((network) => (
                <Icon source={network.icon} width={22} height={22} style={{ borderRadius: 11 }} key={network.id} />
              ))}
              {networks.length === 1 && <Text style={{ color: colors.textPrimary }}>{networks[0]?.name}</Text>}
            </View>
          </View>
        </SheetBody>
      </SheetScrollView>
      <SheetFooter>
        <View style={styles.btnArea}>
          <Button
            style={[styles.btn, { backgroundColor: isHTTPS ? undefined : colors.down }]}
            onPress={onReject}
            testID="reject"
            disabled={rejecting}
            loading={rejecting}
          >
            {t('common.cancel')}
          </Button>
          <Button style={styles.btn} onPress={onApprove} testID="approve" disabled={disabled || approving} loading={approving}>
            {t('common.connect')}
          </Button>
        </View>
      </SheetFooter>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  info: {
    marginTop: 80,
    display: 'flex',
    alignItems: 'center',
  },
  textStrong: {
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 18,
  },
  name: {
    marginTop: 16,
  },
  describe: {
    fontSize: 14,
    fontWeight: '300',
    marginBottom: 16,
  },
  url: {
    display: 'flex',
    flexDirection: 'row',
    marginBottom: 60,
    gap: 8,
  },
  urlWarning: {
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
  },
  icon: {
    width: 61,
    height: 61,
    borderRadius: 30,
  },
  label: {
    fontSize: 14,
    fontWeight: '300',
    marginBottom: 16,
  },
  account: {
    display: 'flex',
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderWidth: 1,
    borderRadius: 6,
  },
  networkWarp: {
    marginTop: 16,
  },
  network: {
    display: 'flex',
    flexDirection: 'row',
    gap: 10,
  },
  networkIcon: {
    width: 22,
    height: 22,
    borderRadius: 11,
  },
  btnArea: {
    display: 'flex',
    flexDirection: 'row',
    gap: 16,
  },
  btn: {
    width: '50%',
    flexShrink: 1,
  },
});
