import Copy from '@assets/icons/copy.svg';
import Button from '@components/Button';
import Icon from '@components/Icon';
import { PlaintextMessage } from '@components/PlaintextMessage';
import { SheetFooter, SheetHeader, SheetScrollView } from '@components/Sheet';
import Text from '@components/Text';
import { parseSignMessageParameters, parseSignTypedDataParameters } from '@core/services/transaction';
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
import { sanitizeTypedData } from '@utils/santitizeTypedData';
import { toUtf8String } from 'ethers';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { showMessage } from 'react-native-flash-message';

function DappSignMessage({ navigation, route }: StackScreenProps<typeof DappSignMessageStackName>) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { approvalId, request } = route.params;
  const approval = useRpcApproval(approvalId, request.network.networkType);
  const currentAccount = request.account;
  const currentAddress = { id: request.address.addressId, value: request.address.address };
  const currentNetwork = request.network;

  const metadata = request?.metadata ?? { name: '', url: '' };
  const icons = Array.isArray(metadata.icons) ? metadata.icons : [];
  const name = metadata.name ?? '';

  const method = request?.method ?? 'personal_sign';

  const addressId = currentAddress?.id ?? '';
  const { state: hardwareSignState, clear: clearHardwareSignState } = useHardwareSigningUiState(addressId || undefined);

  const signMsg = useMemo(() => {
    if (!request) return '';

    if (method === 'personal_sign') {
      const parsed = parseSignMessageParameters(request.params);
      if (typeof parsed.message === 'string') return parsed.message;
      try {
        return toUtf8String(parsed.message.raw);
      } catch {
        return parsed.message.raw;
      }
    }

    // eth_signTypedData_v4
    try {
      const parsed = parseSignTypedDataParameters(request.params);
      const sanitized = sanitizeTypedData(parsed.typedData);
      return JSON.stringify(sanitized, null, 4);
    } catch {
      return '';
    }
  }, [method, request]);
  const handleCoy = useCallback(
    (value: string) => {
      Clipboard.setString(value);
      showMessage({
        message: t('common.copied'),
        type: 'success',
        duration: 1500,
        width: 160,
      });
    },
    [t],
  );

  const _handleReject = useCallback(async () => approval.reject(), [approval]);

  const _handleApprove = async () => {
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
  };

  const { inAsync: approveLoading, execAsync: handleApprove } = useInAsync(_handleApprove);
  const { inAsync: rejectLoading, execAsync: handleReject } = useInAsync(_handleReject);

  const { shownMessage, jsonMessage } = useMemo(() => {
    let jsonMessage: Record<string, unknown> = {};
    let shownMessage = signMsg ?? '';
    try {
      if (method !== 'personal_sign') {
        jsonMessage = JSON.parse(shownMessage).message || {};
        shownMessage = JSON.stringify(jsonMessage) ?? '';
      }
      return {
        shownMessage,
        jsonMessage,
      };
    } catch (error) {
      console.log('parse message error:', error);
      return {
        shownMessage,
        jsonMessage,
      };
    }
  }, [signMsg, method]);

  const renderMessage = useCallback(() => {
    if (method === 'personal_sign') {
      return <Text style={{ color: colors.textPrimary }}>{shownMessage}</Text>;
    }
    return <PlaintextMessage data={jsonMessage} />;
  }, [shownMessage, jsonMessage, method, colors.textPrimary]);

  return (
    <View style={styles.container} collapsable={false}>
      <SheetHeader title={t('wc.request.signature')}>
        <View style={[styles.subTitle, styles.flexWithRow]}>
          <Icon source={icons[0]} width={32} height={32} style={{ borderRadius: 8 }} />
          <View>
            <Text style={[styles.method, { color: colors.textSecondary }]}>{t('wc.sign.signData')}</Text>
            <Text style={[styles.h2, { color: colors.textPrimary }]}>{name}</Text>
          </View>
        </View>
      </SheetHeader>
      <SheetScrollView style={[styles.content, { borderColor: colors.borderFourth }]} stickyHeaderIndices={[0]}>
        <Pressable onPress={() => handleCoy(shownMessage)} testID="copy">
          <View style={[styles.flexWithRow, styles.scrollTitle, { backgroundColor: colors.bgFourth }]}>
            <Text style={[styles.h2, { color: colors.textPrimary }]}>{t('wc.sign.message')}</Text>
            <Copy color={colors.textSecondary} />
          </View>
        </Pressable>
        <View style={{ marginBottom: 16 }}>{renderMessage()}</View>
        <HardwareSignVerify state={currentAccount?.isHardwareWallet ? hardwareSignState : null} onClose={clearHardwareSignState} onRetry={handleApprove} />
      </SheetScrollView>

      <SheetFooter style={[styles.footer, { borderColor: colors.borderFourth }]}>
        <AccountItemView nickname={currentAccount?.nickname} addressValue={currentAddress?.value ?? ''}>
          <Text style={[transactionConfirmStyle.networkName, { color: colors.textSecondary }]} numberOfLines={1}>
            on {currentNetwork?.name}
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
