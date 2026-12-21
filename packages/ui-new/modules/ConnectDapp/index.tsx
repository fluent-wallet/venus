import ArrowRight from '@assets/icons/arrow-right2.svg';
import Button from '@components/Button';
import NetworkIcon from '@components/NetworkIcon';
import { SheetBody, SheetFooter, SheetHandle, SheetHeader, SheetScrollView } from '@components/Sheet';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import type { INetwork } from '@service/core';
import { shortenAddress } from '@utils/address';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import AccountField, { type ConnectionAccountSummary } from './AccountField';

const MAX_VISIBLE_NETWORKS = 9;

type AccountProps =
  | { accounts: { items: ConnectionAccountSummary[]; onSelect: () => void }; connectedAccount?: never }
  | { accounts?: never; connectedAccount?: ConnectionAccountSummary };

type Props = AccountProps & {
  name: string;
  url: string;
  icons: string[];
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

function formatConnectedAccount({ name, address }: ConnectionAccountSummary) {
  const shortAddress = shortenAddress(address);
  return name ? `${name} (${shortAddress})` : shortAddress;
}

function NetworkField({ networks, onSelect, disabled }: { networks: Props['networks']; onSelect?: () => void; disabled: boolean }) {
  const { colors } = useTheme();
  const visibleNetworks = networks.slice(0, MAX_VISIBLE_NETWORKS);
  const hiddenCount = networks.length - visibleNetworks.length;
  const summary = (
    <>
      {visibleNetworks.map((network) => (
        <NetworkIcon network={network} size={22} key={network.caip2ChainId} />
      ))}
      {networks.length === 1 && <Text style={[styles.networkName, { color: colors.textPrimary }]}>{networks[0].name}</Text>}
      {hiddenCount > 0 && <Text style={{ color: colors.textSecondary }}>… +{hiddenCount}</Text>}
    </>
  );

  if (!onSelect) {
    const label = networks.map((network) => network.name).join(', ');
    return (
      <View accessible accessibilityLabel={label} testID="connection-networks" style={styles.network}>
        {summary}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      testID="connection-networks"
      onPress={onSelect}
      disabled={disabled}
      style={[styles.network, styles.networkField, { borderColor: colors.borderFourth }]}
    >
      {summary}
      <ArrowRight color={colors.textPrimary} width={16} height={16} />
    </Pressable>
  );
}

export default function ConnectDapp({
  name,
  url,
  icons,
  accounts,
  connectedAccount,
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
  const showsAccount = Boolean(accounts || connectedAccount);
  const busy = approving || rejecting;
  const warningColor = isHTTPS ? undefined : colors.down;
  const cancelStyle = showsAccount ? { borderColor: colors.down, backgroundColor: colors.bgPrimary } : { backgroundColor: warningColor };

  return (
    <View style={styles.container} collapsable={false}>
      {showsAccount ? <SheetHeader title={t('common.connect')} /> : <SheetHandle />}
      <SheetScrollView>
        <SheetBody>
          <View style={[styles.info, showsAccount && styles.connectionInfo]}>
            <Image source={icons[0]} style={styles.icon} />
            <Text style={[styles.textStrong, styles.name, { color: colors.textPrimary }]}>{name}</Text>
            <Text style={[styles.describe, { color: colors.textPrimary }]}>{description ?? t('wc.proposal.describe')}</Text>
            <View style={styles.url}>
              {!isHTTPS ? <Text style={[styles.urlWarning, { borderColor: colors.down, color: colors.down }]}>{t('common.unsafe')}</Text> : null}
              <Text style={{ color: isHTTPS ? colors.up : colors.down, textDecorationLine: isHTTPS ? 'none' : 'underline' }}>{url}</Text>
            </View>
          </View>
          {accounts && <AccountField accounts={accounts.items} onSelect={accounts.onSelect} disabled={busy} />}
          {connectedAccount && (
            <View>
              <Text style={[styles.label, { color: colors.textSecondary }]}>{t('dappConnection.connectedAccount')}</Text>
              <Text style={{ color: colors.textPrimary }}>{formatConnectedAccount(connectedAccount)}</Text>
            </View>
          )}
          <View style={styles.networkSection}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>{t('common.network')}</Text>
            <NetworkField networks={networks} onSelect={onSelectNetworks} disabled={busy} />
          </View>
        </SheetBody>
      </SheetScrollView>
      <SheetFooter>
        <View style={styles.btnArea}>
          <Button
            style={[styles.btn, cancelStyle]}
            textColor={showsAccount ? colors.down : undefined}
            onPress={onReject}
            testID="reject"
            disabled={busy}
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
  networkSection: {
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
