import ProhibitIcon from '@assets/icons/prohibit.svg';
import WarnIcon from '@assets/icons/warn.svg';
import Button from '@components/Button';
import { SheetFooter, SheetHeader, SheetScrollView } from '@components/Sheet';
import Text from '@components/Text';
import { buildTransactionPayload } from '@core/chains/utils/transactionBuilder';
import { AssetType, NetworkType } from '@core/types';
import useFormatBalance from '@hooks/useFormatBalance';
import { AccountItemView } from '@modules/AccountsList';
import { getDetailSymbol } from '@modules/AssetsList/NFTsList/NFTItemsGrid';
import GasFeeSetting from '@modules/GasFee/GasFeeSetting';
import EstimateFee from '@modules/GasFee/GasFeeSetting/EstimateFee';
import { useGasFeeSettings } from '@modules/GasFee/GasFeeSetting/useGasFeeSettings';
import { useNavigation, useTheme } from '@react-navigation/native';
import type { SendTransactionStep4StackName, StackNavigation, StackScreenProps } from '@router/configs';
import { useCurrentAccount, useCurrentAddress } from '@service/account';
import { isSigningCanceledError } from '@service/approval';
import { useAssetsOfCurrentAddress } from '@service/asset';
import { getAssetsSyncService } from '@service/core';
import { useCurrentNetwork } from '@service/network';
import { useSendTransaction } from '@service/transaction';
import backToHome from '@utils/backToHome';
import { calculateTokenPrice } from '@utils/calculateTokenPrice';
import { isSmallDevice } from '@utils/deviceInfo';
import { handleBSIMHardwareUnavailable } from '@utils/handleBSIMHardwareUnavailable';
import matchRPCErrorMessage from '@utils/matchRPCErrorMssage';
import Decimal from 'decimal.js';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, StyleSheet, View } from 'react-native';
import { showMessage } from 'react-native-flash-message';
import HardwareSignVerify from '../HardwareSignVerify';
import { NFT } from '../Step3Amount';
import SendAsset from './SendAsset';
import { useHardwareSigningUiState } from './useHardwareSigningUiState';

const SendTransactionStep4Confirm: React.FC<StackScreenProps<typeof SendTransactionStep4StackName>> = ({ navigation, route }) => {
  useEffect(() => Keyboard.dismiss(), []);
  const { t } = useTranslation();
  const { colors } = useTheme();
  const rootNavigation = useNavigation<StackNavigation>();

  const { data: currentNetwork } = useCurrentNetwork();
  const { data: currentAccount } = useCurrentAccount();
  const { data: currentAddress } = useCurrentAddress();
  const { data: assets } = useAssetsOfCurrentAddress();

  const {
    params: { asset, amount: _amount, nftItemDetail, recipientAddress, inMaxMode },
  } = route;

  const [showGasFeeSetting, setShowGasFeeSetting] = useState(false);
  const [gasCost, setGasCost] = useState<string | null>(null);

  const amount = useMemo(() => {
    if (!inMaxMode || asset.type !== AssetType.Native) {
      return _amount;
    }
    if (!gasCost) return _amount;
    return new Decimal(_amount).sub(gasCost).toString();
  }, [_amount, asset.type, gasCost, inMaxMode]);

  const formattedAmount = useFormatBalance(amount);

  const price = useMemo(() => calculateTokenPrice({ price: asset.priceInUSDT, amount: amount }), [asset.priceInUSDT, amount]);
  const symbol = useMemo(() => {
    if (!nftItemDetail) {
      return asset.symbol;
    }
    return getDetailSymbol(nftItemDetail);
  }, [asset.symbol, nftItemDetail]);

  const transfer = useMemo(
    () => ({
      to: recipientAddress,
      amount: amount || '0',
      assetType: asset.type as AssetType,
      assetDecimals: asset.decimals || 0,
      contractAddress: asset.type !== AssetType.Native && asset.contractAddress ? asset.contractAddress : undefined,
      nftTokenId: nftItemDetail?.tokenId,
    }),
    [asset, amount, recipientAddress, nftItemDetail?.tokenId],
  );

  const transaction = useMemo(() => {
    if (!currentNetwork?.chainId || !currentAddress?.value) return null;
    const { from, to, value, data } = buildTransactionPayload(
      { ...transfer, from: currentAddress.value, chainId: currentNetwork.chainId },
      currentNetwork.networkType,
    );
    return { from, to, value, data };
  }, [transfer, currentAddress?.value, currentNetwork?.chainId, currentNetwork?.networkType]);

  const [error, setError] = useState<{ type?: string; message: string } | null>(null);
  const { mutateAsync: sendTransaction, isPending: isSending } = useSendTransaction();
  const submitting = useRef(false);
  const addressId = currentAddress?.id ?? '';
  const currentAddressValue = currentAddress?.value ?? '';
  const gasSettings = useGasFeeSettings(transaction, addressId);

  const { state: hardwareSignState, clear: clearHardwareSignState } = useHardwareSigningUiState(addressId || undefined);
  const hardwareSign = useRef<AbortController | null>(null);
  useEffect(() => () => hardwareSign.current?.abort(), []);

  function closeHardwareSign() {
    hardwareSign.current?.abort();
    clearHardwareSignState();
  }

  async function handleSend() {
    if (submitting.current || !currentNetwork || !currentAccount || !currentAddress || !gasSettings) return;

    if (currentAccount.isHardwareWallet && currentNetwork.networkType === NetworkType.Conflux) {
      showMessage({
        message: 'BSIM not support Conflux Core',
        type: 'warning',
      });
      return;
    }

    const controller = currentAccount.isHardwareWallet ? new AbortController() : null;
    hardwareSign.current = controller;
    submitting.current = true;
    setError(null);
    clearHardwareSignState();

    try {
      const { gasSetting, advanceSetting } = gasSettings;
      await sendTransaction({
        ...transfer,
        addressId: currentAddress.id,
        assetId: asset.assetId,
        ...advanceSetting,
        gasPrice: gasSetting.suggestedGasPrice,
        maxFeePerGas: gasSetting.suggestedMaxFeePerGas,
        maxPriorityFeePerGas: gasSetting.suggestedMaxPriorityFeePerGas,
        signal: controller?.signal,
      });

      showMessage({
        type: 'success',
        message: t('tx.confirm.submitted.message'),
        description: t('tx.confirm.submitted.description'),
        icon: 'loading' as unknown as undefined,
      });

      if (navigation.isFocused()) {
        backToHome(navigation);
      }

      try {
        void getAssetsSyncService().refreshCurrent({ reason: 'manual' });
      } catch {
        //
      }
    } catch (error: unknown) {
      if (controller?.signal.aborted || isSigningCanceledError(error)) {
        clearHardwareSignState();
        return;
      }

      if (handleBSIMHardwareUnavailable(error, rootNavigation, { beforeNavigate: closeHardwareSign })) return;

      const rpcError = error as Parameters<typeof matchRPCErrorMessage>[0];
      const errString = String(rpcError?.data || rpcError?.message || error);
      const msg = matchRPCErrorMessage(rpcError);
      setError({
        message: errString,
        ...(errString.includes('out of balance') ? { type: 'out of balance' } : errString.includes('timed out') ? { type: 'network error' } : null),
      });
      if (hardwareSignState?.phase !== 'error') {
        showMessage({
          message: t('tx.confirm.failed'),
          description: msg,
          type: 'danger',
        });
      }
    } finally {
      submitting.current = false;
      hardwareSign.current = null;
    }
  }

  const nativeAsset = useMemo(() => assets?.find((a) => a.type === AssetType.Native) ?? null, [assets]);

  return (
    <View collapsable={false} style={styles.container}>
      <SheetHeader title={t('tx.confirm.title')} />
      <SheetScrollView
        // only support android: https://reactnative.dev/docs/scrollview#persistentscrollbar-android
        persistentScrollbar
      >
        <Text style={[styles.sendTitle, { color: colors.textPrimary }]}>{t('common.send')}</Text>

        {nftItemDetail && <NFT colors={colors} asset={asset} nftItemDetail={nftItemDetail} />}
        <SendAsset
          amount={asset.type !== AssetType.ERC721 ? (nftItemDetail ? amount : formattedAmount) : undefined}
          symbol={asset.type !== AssetType.ERC721 ? symbol : undefined}
          price={price}
          icon={asset.type === AssetType.Native || asset.type === AssetType.ERC20 ? asset.icon : undefined}
          recipientAddress={recipientAddress}
        />
        <HardwareSignVerify state={currentAccount?.isHardwareWallet ? hardwareSignState : null} onClose={closeHardwareSign} onRetry={handleSend} />

        <GasFeeSetting
          show={showGasFeeSetting}
          onClose={() => setShowGasFeeSetting(false)}
          settings={gasSettings}
          network={currentNetwork ?? undefined}
          nativeAsset={nativeAsset}
        />
      </SheetScrollView>
      <SheetFooter style={styles.footer}>
        <View style={[styles.divider, styles.dividerSpacing, { backgroundColor: colors.borderFourth }]} />

        <Text style={[styles.signWith, { color: colors.textSecondary }]}>{t('tx.confirm.signingWith')}</Text>
        <AccountItemView nickname={currentAccount?.nickname} addressValue={currentAddressValue}>
          <Text style={[styles.networkName, { color: colors.textSecondary }]} numberOfLines={1}>
            on {currentNetwork?.name}
          </Text>
        </AccountItemView>

        <Text style={[styles.estimateFee, { color: colors.textSecondary }]}>{t('tx.confirm.estimatedFee')}</Text>
        <EstimateFee
          gasSetting={gasSettings?.gasSetting}
          advanceSetting={gasSettings?.advanceSetting}
          onPressSettingIcon={() => setShowGasFeeSetting(true)}
          onGasCostChange={(newGasCost) => setGasCost(newGasCost)}
        />

        {error && (
          <>
            <View style={[styles.divider, styles.dividerSpacing, { backgroundColor: colors.borderFourth }]} />
            {error.type === 'out of balance' ? (
              <View style={styles.errorWarp}>
                <WarnIcon style={styles.errorIcon} color={colors.middle} width={24} height={24} />
                <Text style={[styles.errorText, { color: colors.middle }]}>
                  {`${asset.type === AssetType.Native ? t('tx.confirm.error.InsufficientBalance', { symbol: nativeAsset?.symbol }) : t('tx.confirm.error.InsufficientBalanceForGas', { symbol: nativeAsset?.symbol })}`}
                </Text>
              </View>
            ) : (
              <View style={styles.errorWarp}>
                <ProhibitIcon style={styles.errorIcon} width={24} height={24} />
                {error.type === 'network error' ? (
                  <Text style={[styles.errorText, { color: colors.down }]}>{t('tx.confirm.error.network')}</Text>
                ) : (
                  <Text style={[styles.errorText, { color: colors.down }]}>{t('tx.confirm.error.unknown')}</Text>
                )}
              </View>
            )}
          </>
        )}

        <View style={[styles.btnArea, { marginTop: error ? 16 : 40 }]}>
          <Button testID="cancel" style={styles.btn} size="small" onPress={() => backToHome(navigation)} disabled={isSending}>
            {t('common.cancel')}
          </Button>
          <Button testID="send" style={styles.btn} size="small" disabled={!gasSettings} onPress={handleSend} loading={isSending}>
            {error ? t('common.retry') : t('common.send')}
          </Button>
        </View>
      </SheetFooter>
    </View>
  );
};

export const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  footer: {
    paddingHorizontal: 0,
  },
  sendTitle: {
    marginTop: 16,
    marginBottom: isSmallDevice ? 16 : 24,
    paddingHorizontal: 16,
    fontSize: 22,
    fontWeight: '600',
    lineHeight: 28,
  },
  divider: {
    width: '100%',
    height: 1,
  },
  dividerSpacing: {
    marginVertical: isSmallDevice ? 16 : 24,
  },
  signWith: {
    marginVertical: 4,
    fontSize: 14,
    fontWeight: '300',
    paddingHorizontal: 16,
  },
  networkName: {
    fontSize: 12,
    fontWeight: '300',
    maxWidth: '60%',
    marginTop: 12,
    marginRight: 16,
    alignSelf: 'flex-start',
  },
  estimateFee: {
    marginTop: 16,
    marginBottom: 10,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '300',
    paddingHorizontal: 56,
  },
  errorWarp: {
    display: 'flex',
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    paddingHorizontal: 16,
  },
  errorIcon: {
    marginRight: 4,
  },
  errorText: {
    fontSize: 14,
    fontWeight: '300',
    lineHeight: 18,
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

export default SendTransactionStep4Confirm;
