import Copy from '@assets/icons/copy.svg';
import Button from '@components/Button';
import Icon from '@components/Icon';
import { PlaintextMessage } from '@components/PlaintextMessage';
import { SheetFooter, SheetHeader, SheetScrollView } from '@components/Sheet';
import Text from '@components/Text';
import type { EvmSignableMessage } from '@core/services/transaction';
import useInAsync from '@hooks/useInAsync';
import { AccountItemView } from '@modules/AccountsList';
import HardwareSignVerify from '@pages/SendTransaction/HardwareSignVerify';
import { styles as transactionConfirmStyle } from '@pages/SendTransaction/Step4Confirm/index';
import { useHardwareSigningUiState } from '@pages/SendTransaction/Step4Confirm/useHardwareSigningUiState';
import Clipboard from '@react-native-clipboard/clipboard';
import { useTheme } from '@react-navigation/native';
import type { DappSignMessageStackName, StackScreenProps } from '@router/configs';
import { isSigningCanceledError, useRpcApproval } from '@service/approval';
import { handleBSIMHardwareUnavailable } from '@utils/handleBSIMHardwareUnavailable';
import matchRPCErrorMessage from '@utils/matchRPCErrorMssage';
import { toUtf8String } from 'ethers';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { showMessage } from 'react-native-flash-message';

function formatPersonalMessage(message: EvmSignableMessage): string {
  if (typeof message === 'string') return message;
  try {
    return toUtf8String(message.raw);
  } catch {
    return message.raw;
  }
}

function DappSignMessage({ navigation, route }: StackScreenProps<typeof DappSignMessageStackName>) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { approvalId, request } = route.params;
  const { account, address, network, metadata } = request;
  const icon = Array.isArray(metadata.icons) ? metadata.icons[0] : undefined;
  const approval = useRpcApproval(approvalId, network.networkType);
  const { state: hardwareSignState, clear: clearHardwareSignState } = useHardwareSigningUiState(address.addressId);

  const message = useMemo(() => (request.method === 'personal_sign' ? formatPersonalMessage(request.message) : request.message), [request]);

  function handleCopy() {
    Clipboard.setString(typeof message === 'string' ? message : (JSON.stringify(message) ?? ''));
    showMessage({
      message: t('common.copied'),
      type: 'success',
      duration: 1500,
      width: 160,
    });
  }

  const { inAsync: rejectLoading, execAsync: handleReject } = useInAsync(approval.reject);
  const { inAsync: approveLoading, execAsync: handleApprove } = useInAsync(async () => {
    clearHardwareSignState();
    try {
      await approval.approve();
    } catch (error) {
      if (handleBSIMHardwareUnavailable(error, navigation, { beforeNavigate: clearHardwareSignState })) return;
      if (!isSigningCanceledError(error)) {
        showMessage({ message: matchRPCErrorMessage(error as Parameters<typeof matchRPCErrorMessage>[0]), type: 'danger' });
      }
      clearHardwareSignState();
    }
  });

  return (
    <View style={styles.container} collapsable={false}>
      <SheetHeader title={t('wc.request.signature')}>
        <View style={[styles.subTitle, styles.flexWithRow]}>
          <Icon source={icon} width={32} height={32} style={{ borderRadius: 8 }} />
          <View>
            <Text style={[styles.method, { color: colors.textSecondary }]}>{t('wc.sign.signData')}</Text>
            <Text style={[styles.h2, { color: colors.textPrimary }]}>{metadata.name}</Text>
          </View>
        </View>
      </SheetHeader>
      <SheetScrollView style={[styles.content, { borderColor: colors.borderFourth }]} stickyHeaderIndices={[0]}>
        <Pressable onPress={handleCopy} testID="copy">
          <View style={[styles.flexWithRow, styles.scrollTitle, { backgroundColor: colors.bgFourth }]}>
            <Text style={[styles.h2, { color: colors.textPrimary }]}>{t('wc.sign.message')}</Text>
            <Copy color={colors.textSecondary} />
          </View>
        </Pressable>
        <View style={{ marginBottom: 16 }}>
          {typeof message === 'string' ? <Text style={{ color: colors.textPrimary }}>{message}</Text> : <PlaintextMessage data={message} />}
        </View>
        <HardwareSignVerify state={account.isHardwareWallet ? hardwareSignState : null} onClose={clearHardwareSignState} onRetry={handleApprove} />
      </SheetScrollView>

      <SheetFooter style={[styles.footer, { borderColor: colors.borderFourth }]}>
        <AccountItemView nickname={account.nickname} addressValue={address.address}>
          <Text style={[transactionConfirmStyle.networkName, { color: colors.textSecondary }]} numberOfLines={1}>
            on {network.name}
          </Text>
        </AccountItemView>

        <View style={styles.btnArea}>
          <Button style={styles.btn} testID="reject" onPress={handleReject} loading={rejectLoading}>
            {t('common.cancel')}
          </Button>
          <Button style={styles.btn} testID="approve" onPress={handleApprove} loading={approveLoading || approval.processing}>
            {t('common.confirm')}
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
  flexWithRow: {
    display: 'flex',
    flexDirection: 'row',
  },
  h2: {
    fontSize: 14,
    fontWeight: '600',
  },
  subTitle: {
    paddingHorizontal: 16,
    gap: 8,
    marginBottom: 24,
  },
  method: {
    fontSize: 12,
    fontWeight: '300',
  },
  content: {
    marginHorizontal: 16,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderRadius: 8,
  },
  scrollTitle: {
    paddingVertical: 16,
    gap: 8,
  },
  footer: {
    paddingHorizontal: 0,
    borderTopWidth: 1,
    paddingTop: 24,
  },
  btnArea: {
    display: 'flex',
    flexDirection: 'row',
    gap: 16,
    paddingHorizontal: 16,
  },
  btn: {
    width: '50%',
    flexShrink: 1,
  },
});

export default DappSignMessage;
