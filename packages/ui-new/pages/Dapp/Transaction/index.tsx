import MessageFail from '@assets/icons/message-fail.svg';
import DefaultSiteIcon from '@assets/images/browser-site-default.webp';
import Button from '@components/Button';
import Icon from '@components/Icon';
import { SheetFooter, SheetHeader, SheetScrollView } from '@components/Sheet';
import Text from '@components/Text';
import { ASSET_TYPE, type EvmRpcTransactionRequest } from '@core/types';
import { convertBalanceToDecimal } from '@core/utils/balance';
import { isApproveMethod } from '@core/utils/txData';
import useFormatBalance from '@hooks/useFormatBalance';
import { AccountItemView } from '@modules/AccountsList';
import GasFeeSetting from '@modules/GasFee/GasFeeSetting';
import DappParamsWarning from '@modules/GasFee/GasFeeSetting/DappParamsWarning';
import EstimateFee from '@modules/GasFee/GasFeeSetting/EstimateFee';
import { useGasFeeSettings } from '@modules/GasFee/GasFeeSetting/useGasFeeSettings';
import HardwareSignVerify from '@pages/SendTransaction/HardwareSignVerify';
import { styles as transactionConfirmStyle } from '@pages/SendTransaction/Step4Confirm/index';
import SendAsset from '@pages/SendTransaction/Step4Confirm/SendAsset';
import { useHardwareSigningUiState } from '@pages/SendTransaction/Step4Confirm/useHardwareSigningUiState';
import { useTheme } from '@react-navigation/native';
import type { DappTransactionStackName, StackScreenProps } from '@router/configs';
import { isSigningCanceledError, useRpcApproval } from '@service/approval';
import { useAssetsOfAddress } from '@service/asset';
import { useBrowserSiteIcon } from '@service/browserTabs';
import { getAssetService, getTransactionService } from '@service/core';
import { calculateTokenPrice } from '@utils/calculateTokenPrice';
import { handleBSIMHardwareUnavailable } from '@utils/handleBSIMHardwareUnavailable';
import matchRPCErrorMessage from '@utils/matchRPCErrorMssage';
import { dataLength } from 'ethers';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { showMessage } from 'react-native-flash-message';
import { applyGasSettings, hasLowGasParameters, updateApprovalAmount } from './approval';
import SendContract, { type ContractDetails } from './Contract';
import EditAllowance from './EditAllowance';

const APPROVE_CALLDATA_BYTES = 4 + 32 + 32; // selector + padded spender + amount

async function getContractDetails(addressId: string, { to, data }: EvmRpcTransactionRequest): Promise<ContractDetails> {
  const parsed = await getTransactionService().decodeContractData({ addressId, to, data });
  const { functionName } = parsed;

  // Decoding ignores trailing bytes, but editing the amount would discard them.
  if (!to || !data || !isApproveMethod(parsed) || dataLength(data) !== APPROVE_CALLDATA_BYTES) return { functionName };

  const token = await getAssetService().inspectContractAsset({ addressId, contractAddress: to });
  if (token.assetType !== ASSET_TYPE.ERC20 || token.decimals == null) return { functionName };

  return {
    functionName,
    approval: { spender: parsed.address, amount: parsed.value, decimals: token.decimals, symbol: token.symbol, balance: token.balance },
  };
}

const isBsimHardwareError = (error: unknown): error is { code: string; message: string } => {
  return Boolean(
    error && typeof error === 'object' && (error as { name?: unknown }).name === 'BSIMHardwareError' && typeof (error as { code?: unknown }).code === 'string',
  );
};

function DappTransaction({ navigation, route }: StackScreenProps<typeof DappTransactionStackName>) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const [showGasFeeSetting, setShowGasFeeSetting] = useState(false);
  const { approvalId, request } = route.params;
  const { account, address, network, isContract, metadata, origin, transaction: originalTransaction } = request;
  const { addressId } = address;
  const approval = useRpcApproval(approvalId, network.networkType);
  const { data: siteIcon } = useBrowserSiteIcon(origin);
  // An empty WalletConnect icon list must not fall back to a browser tab.
  const dappIcon = metadata.icons ? metadata.icons[0] : siteIcon;

  const { data: assets } = useAssetsOfAddress(addressId);
  const nativeAsset = useMemo(() => assets?.find((a) => a.type === ASSET_TYPE.Native) ?? null, [assets]);

  const [errorMsg, setError] = useState('');
  const [details, setDetails] = useState<ContractDetails>();
  const [showEditAllowance, setShowEditAllowance] = useState(false);
  const [allowance, setAllowance] = useState<bigint>();
  const [gasWarningDismissed, setGasWarningDismissed] = useState(false);

  useEffect(() => {
    if (!isContract) return;
    getContractDetails(addressId, originalTransaction)
      .then(setDetails)
      .catch(() => setDetails({ functionName: 'unknown' }));
  }, [addressId, isContract, originalTransaction]);

  const transaction = useMemo(() => {
    if (allowance === undefined || !details?.approval) return originalTransaction;
    return updateApprovalAmount(originalTransaction, details.approval, allowance);
  }, [originalTransaction, details, allowance]);

  const { to, value, nonce, gas, gasPrice, maxFeePerGas, maxPriorityFeePerGas } = transaction;
  const gasSettings = useGasFeeSettings(transaction, addressId, {
    gasLimit: gas,
    nonce: nonce === undefined ? undefined : Number(nonce),
    gasPrice,
    maxFeePerGas,
    maxPriorityFeePerGas,
  });
  const showGasWarning = !gasWarningDismissed && !!gasSettings && hasLowGasParameters(transaction, gasSettings.estimate);

  const nativeAmount = convertBalanceToDecimal(value, nativeAsset?.decimals ?? 18);
  const amount = useFormatBalance(nativeAmount);
  const price = isContract ? null : calculateTokenPrice({ price: nativeAsset?.priceInUSDT, amount: nativeAmount });

  const { state: hardwareSignState, clear: clearHardwareSignState } = useHardwareSigningUiState(addressId);
  const hardwareSign = useRef<AbortController | null>(null);
  useEffect(() => () => hardwareSign.current?.abort(), []);

  function closeHardwareSign() {
    hardwareSign.current?.abort();
    clearHardwareSignState();
  }

  async function handleApprove() {
    if (!gasSettings || hardwareSign.current) return;

    const controller = account.isHardwareWallet ? new AbortController() : null;
    hardwareSign.current = controller;
    setError('');
    clearHardwareSignState();

    try {
      await approval.approve({ transaction: applyGasSettings(transaction, gasSettings), signal: controller?.signal });
    } catch (error: unknown) {
      if (handleBSIMHardwareUnavailable(error, navigation, { beforeNavigate: closeHardwareSign })) return;

      if (controller?.signal.aborted || isSigningCanceledError(error)) {
        clearHardwareSignState();
        return;
      }

      if (account.isHardwareWallet && isBsimHardwareError(error)) {
        setError(error.message);
        return;
      }

      const msg = matchRPCErrorMessage(error as Parameters<typeof matchRPCErrorMessage>[0]);
      setError(msg);
      showMessage({ message: msg, type: 'danger' });
      clearHardwareSignState();
    } finally {
      hardwareSign.current = null;
    }
  }

  return (
    <View style={styles.container} collapsable={false}>
      <SheetHeader title={t('wc.dapp.tx.title')} />
      <SheetScrollView persistentScrollbar={!isContract}>
        <View style={styles.dappInfo}>
          {dappIcon ? <Icon source={dappIcon} placeholder={DefaultSiteIcon} width={32} height={32} style={styles.dappIcon} /> : null}
          <View style={styles.dappDetails}>
            <Text style={[styles.requestLabel, { color: colors.textSecondary }]}>{t('wc.dapp.tx.transactionRequest')}</Text>
            <Text style={[styles.dappName, { color: colors.textPrimary }]}>{metadata.name || origin}</Text>
          </View>
        </View>

        {isContract ? (
          <SendContract networkName={network.name} to={to} details={details} openEditAllowance={() => setShowEditAllowance(true)} customAllowance={allowance} />
        ) : (
          <>
            <Text style={[transactionConfirmStyle.sendTitle, styles.sendTitle, { color: colors.textPrimary }]}>{t('common.send')}</Text>
            <SendAsset amount={amount} symbol={nativeAsset?.symbol ?? 'CFX'} price={price} icon={nativeAsset?.icon} recipientAddress={to ?? ''} />
          </>
        )}

        {errorMsg && (
          <View style={[styles.error, { borderColor: colors.down }]}>
            <MessageFail color={colors.down} width={24} height={24} />
            <Text style={{ color: colors.down, fontSize: 16, flexShrink: 1 }}>{errorMsg}</Text>
          </View>
        )}

        {details?.approval && (
          <EditAllowance
            isOpen={showEditAllowance}
            approval={details.approval}
            savedValue={allowance}
            onSave={setAllowance}
            onClose={() => setShowEditAllowance(false)}
          />
        )}

        <GasFeeSetting
          show={showGasFeeSetting}
          onClose={() => setShowGasFeeSetting(false)}
          settings={gasSettings}
          network={network}
          nativeAsset={nativeAsset}
        />
        <HardwareSignVerify state={account.isHardwareWallet ? hardwareSignState : null} onClose={closeHardwareSign} onRetry={handleApprove} />

        <DappParamsWarning isOpen={showGasWarning} onClose={() => setGasWarningDismissed(true)} onPressUse={() => gasSettings?.applyRecommendedFees()} />
      </SheetScrollView>
      <SheetFooter style={styles.footer}>
        <View style={[transactionConfirmStyle.divider, !isContract && transactionConfirmStyle.dividerSpacing, { backgroundColor: colors.borderFourth }]} />

        <Text style={[transactionConfirmStyle.signWith, { color: colors.textSecondary }]}>{t('tx.confirm.signingWith')}</Text>
        <AccountItemView nickname={account.nickname} addressValue={address.address}>
          <Text style={[transactionConfirmStyle.networkName, { color: colors.textSecondary }]} numberOfLines={1}>
            on {network.name}
          </Text>
        </AccountItemView>

        <Text style={[transactionConfirmStyle.estimateFee, { color: isContract ? colors.textPrimary : colors.textSecondary }]}>
          {t('tx.confirm.estimatedFee')}
        </Text>
        <EstimateFee
          addressId={addressId}
          gasSetting={gasSettings?.gasSetting}
          advanceSetting={gasSettings?.advanceSetting}
          onPressSettingIcon={() => setShowGasFeeSetting(true)}
        />

        <View style={[transactionConfirmStyle.btnArea, styles.btnArea]}>
          <Button testID="reject" style={transactionConfirmStyle.btn} size="small" onPress={approval.reject} disabled={approval.processing}>
            {t('common.cancel')}
          </Button>
          <Button
            testID="approve"
            style={transactionConfirmStyle.btn}
            loading={approval.processing}
            size="small"
            onPress={handleApprove}
            disabled={!gasSettings || (isContract && !details)}
          >
            {isContract ? t('common.confirm') : t('common.send')}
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
  footer: {
    paddingHorizontal: 0,
  },
  dappInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    gap: 8,
    marginBottom: 24,
  },
  dappIcon: {
    borderRadius: 8,
  },
  dappDetails: {
    flex: 1,
    gap: 4,
  },
  requestLabel: {
    fontSize: 12,
    fontWeight: '300',
  },
  dappName: {
    fontSize: 14,
    fontWeight: '600',
  },
  sendTitle: {
    marginTop: 0,
  },
  error: {
    borderWidth: 1,
    padding: 16,
    borderRadius: 6,
    marginTop: 16,
    marginHorizontal: 16,
    display: 'flex',
    flexDirection: 'row',
  },
  btnArea: {
    marginTop: 40,
  },
});

export default DappTransaction;
