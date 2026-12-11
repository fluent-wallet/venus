import ArrowRight from '@assets/icons/arrow-right2.svg';
import Button from '@components/Button';
import NetworkIcon from '@components/NetworkIcon';
import { SheetBody, SheetFooter, SheetHandle, SheetHeader, SheetScrollView } from '@components/Sheet';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import type { INetwork } from '@service/core';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import AccountField, { type ConnectionAccountSummary } from './AccountField';

type Props = {
  name: string;
  url: string;
  icons: string[];
  accounts?: { items: ConnectionAccountSummary[]; onSelect: () => void };
  networks: Array<Pick<INetwork, 'id' | 'icon' | 'name' | 'caip2ChainId'>>;
  onSelectNetworks?: () => void;
  description?: string;
  approveLabel?: string;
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
  accounts,
  networks,
  onSelectNetworks,
  description,
  approveLabel,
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
      {accounts ? <SheetHeader title={t('common.connect')} /> : <SheetHandle />}
      <SheetScrollView>
        <SheetBody>
          <View style={[styles.info, accounts && styles.connectionInfo]}>
            <Image source={icons[0]} style={styles.icon} />
            <Text style={[styles.textStrong, styles.name, { color: colors.textPrimary }]}>{name}</Text>
            <Text style={[styles.describe, { color: colors.textPrimary }]}>{description ?? t('wc.proposal.describe')}</Text>
            <View style={styles.url}>
              {!isHTTPS ? <Text style={[styles.urlWarning, { borderColor: colors.down, color: colors.down }]}>{t('common.unsafe')}</Text> : null}
              <Text style={{ color: isHTTPS ? colors.up : colors.down, textDecorationLine: isHTTPS ? 'none' : 'underline' }}>{url}</Text>
            </View>
          </View>
          {accounts && <AccountField accounts={accounts.items} onSelect={accounts.onSelect} disabled={approving || rejecting} />}
          <View style={styles.networkWarp}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>{t('common.network')}</Text>
            <Pressable
              accessibilityRole={onSelectNetworks ? 'button' : undefined}
              testID="connection-networks"
              onPress={onSelectNetworks}
              disabled={!onSelectNetworks || approving || rejecting}
              style={[styles.network, onSelectNetworks && [styles.networkField, { borderColor: colors.borderFourth }]]}
            >
              {networks.slice(0, 9).map((network) => (
                <NetworkIcon network={network} size={22} key={network.caip2ChainId} />
              ))}
              {networks.length === 1 && <Text style={[styles.networkName, { color: colors.textPrimary }]}>{networks[0]?.name}</Text>}
              {networks.length > 9 && <Text style={{ color: colors.textSecondary }}>… +{networks.length - 9}</Text>}
              {onSelectNetworks && <ArrowRight color={colors.textPrimary} width={16} height={16} />}
            </Pressable>
          </View>
        </SheetBody>
      </SheetScrollView>
      <SheetFooter>
        <View style={styles.btnArea}>
          <Button
            style={[
              styles.btn,
              accounts ? { borderColor: colors.down, backgroundColor: colors.bgPrimary } : { backgroundColor: isHTTPS ? undefined : colors.down },
            ]}
            textColor={accounts ? colors.down : undefined}
            onPress={onReject}
            testID="reject"
            disabled={rejecting || approving}
            loading={rejecting}
          >
            {t('common.cancel')}
          </Button>
          <Button style={styles.btn} onPress={onApprove} testID="approve" disabled={disabled || approving} loading={approving}>
            {approveLabel ?? t('common.connect')}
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
  connectionInfo: { marginTop: 28 },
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
    marginTop: 4,
    marginBottom: 16,
    textAlign: 'center',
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
  networkWarp: {
    marginTop: 24,
  },
  network: {
    display: 'flex',
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  networkField: { minHeight: 50, borderWidth: 1, borderRadius: 6, paddingHorizontal: 16, paddingVertical: 12 },
  networkName: { fontSize: 14, lineHeight: 18, fontWeight: '600' },
  btnArea: {
    display: 'flex',
    flexDirection: 'row',
    gap: 16,
  },
  btn: {
    flex: 1,
    height: 48,
  },
});
