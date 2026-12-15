import MessageFail from '@assets/icons/message-fail.svg';
import DefaultSiteIcon from '@assets/images/browser-site-default.webp';
import Button from '@components/Button';
import Icon from '@components/Icon';
import { SheetFooter, SheetHeader, SheetScrollView } from '@components/Sheet';
import Text from '@components/Text';
import { parseEvmRpcTransactionRequest } from '@core/services/transaction';
import { ASSET_TYPE, type AssetTypeValue, type Hex } from '@core/types';
import { convertBalanceToDecimal } from '@core/utils/balance';
import { isApproveMethod, type ParseTxDataReturnType } from '@core/utils/txData';
import useFormatBalance from '@hooks/useFormatBalance';
import useInAsync from '@hooks/useInAsync';
import { AccountItemView } from '@modules/AccountsList';
import GasFeeSetting, { type GasEstimate, type GasFeeSettingMethods } from '@modules/GasFee/GasFeeSetting';
import DappParamsWarning from '@modules/GasFee/GasFeeSetting/DappParamsWarning';
import EstimateFee from '@modules/GasFee/GasFeeSetting/EstimateFee';
import { getGasSettingPrimaryFee, isEip1559GasSetting } from '@modules/GasFee/GasFeeSetting/gasSetting';
import HardwareSignVerify from '@pages/SendTransaction/HardwareSignVerify';
import { styles as transactionConfirmStyle } from '@pages/SendTransaction/Step4Confirm/index';
import SendAsset from '@pages/SendTransaction/Step4Confirm/SendAsset';
import { useHardwareSigningUiState } from '@pages/SendTransaction/Step4Confirm/useHardwareSigningUiState';
import { useTheme } from '@react-navigation/native';
import type { DappTransactionStackName, StackScreenProps } from '@router/configs';
import { type EthereumApprovalInput, isSigningCanceledError, useRpcApproval } from '@service/approval';
import { useAssetsOfAddress } from '@service/asset';
import { useBrowserSiteIcon } from '@service/browserTabs';
import { getAssetService, getTransactionService } from '@service/core';
import { calculateTokenPrice } from '@utils/calculateTokenPrice';
import { handleBSIMHardwareUnavailable } from '@utils/handleBSIMHardwareUnavailable';
import matchRPCErrorMessage from '@utils/matchRPCErrorMssage';
import Decimal from 'decimal.js';
import { Interface } from 'ethers';
import { isNil } from 'lodash-es';
import * as OxHex from 'ox/Hex';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { showMessage } from 'react-native-flash-message';
import SendContract from './Contract';
import EditAllowance from './EditAllowance';

export type TxDataWithTokenInfo = ParseTxDataReturnType & {
  symbol?: string;
  balance?: string;
  decimals?: number;
  assetType?: AssetTypeValue;
};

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
  const approval = useRpcApproval(approvalId, request.network.networkType);
  const currentAccount = request.account;
  const currentAddress = { id: request.address.addressId, value: request.address.address };
  const currentNetwork = request.network;
  const { isContract, metadata, origin } = request;
  const { data: siteIcon } = useBrowserSiteIcon(origin);
  // An empty WalletConnect icon list must not fall back to a browser tab.
  const dappIcon = metadata.icons ? metadata.icons[0] : siteIcon;

  const { data: assets } = useAssetsOfAddress(currentAddress.id);
  const nativeAsset = useMemo(() => assets?.find((a) => a.type === ASSET_TYPE.Native) ?? null, [assets]);

  const [errorMsg, setError] = useState('');
  const [parseData, setParseData] = useState<TxDataWithTokenInfo>();
  const [showEditAllowance, setShowEditAllowance] = useState(false);
  const [allowanceValue, setAllowanceValue] = useState('');

  const rpcTx = useMemo(() => {
    try {
      return parseEvmRpcTransactionRequest(request?.params);
    } catch {
      return null;
    }
  }, [request?.params]);

  const to = rpcTx?.to;
  const value = rpcTx?.value;
  const data = rpcTx?.data;
  const nonce = rpcTx?.nonce;
  const gas = rpcTx?.gas;
  const gasPrice = rpcTx?.gasPrice;
  const type = rpcTx?.type;
  const accessList = rpcTx?.accessList;
  const maxFeePerGas = rpcTx?.maxFeePerGas;
  const maxPriorityFeePerGas = rpcTx?.maxPriorityFeePerGas;

  const txData = useMemo(() => {
    if (allowanceValue && parseData && isApproveMethod(parseData) && parseData.assetType === ASSET_TYPE.ERC20) {
      const value = parseData.decimals ? new Decimal(allowanceValue).mul(new Decimal(10).pow(parseData.decimals)).toFixed(0) : allowanceValue;
      // is approve and allowance value is set , so we need to encode the date

      const iface = new Interface([parseData.readableABI]);
      return iface.encodeFunctionData(parseData.functionName, [parseData.address, value]) as Hex;
    }
    return data;
  }, [allowanceValue, data, parseData]);

  const txHalf = useMemo(
    () => ({
      to,
      value: value ?? '0x0',
      data: txData || '0x',
      type,
      accessList,
      from: currentAddress?.value,
      chainId: currentNetwork?.chainId,
    }),
    [currentAddress?.value, currentNetwork?.chainId, to, txData, value, type, accessList],
  );

  const [gasEstimate, setGasEstimate] = useState<GasEstimate | null>(null);
  const dappCustomizeGasSetting = useMemo(() => {
    if (gasPrice !== undefined) return { suggestedGasPrice: gasPrice };
    if (maxFeePerGas !== undefined || maxPriorityFeePerGas !== undefined) {
      return { suggestedMaxFeePerGas: maxFeePerGas, suggestedMaxPriorityFeePerGas: maxPriorityFeePerGas };
    }
    return undefined;
  }, [gasPrice, maxFeePerGas, maxPriorityFeePerGas]);

  const dappCustomizeAdvanceSetting = useMemo(
    () =>
      !isNil(gas) || !isNil(nonce)
        ? {
            ...(gas ? { gas } : null),
            ...(nonce ? { nonce: Number(nonce) } : null),
          }
        : undefined,
    [gas, nonce],
  );

  const gasSettingMethods = useRef<GasFeeSettingMethods | null>(null);
  const [showDappParamsWarning, setShowDappParamsWarning] = useState<boolean | null>(() => null);
  const abortRef = useRef<AbortController | null>(null);
  const addressId = currentAddress?.id ?? '';
  const { state: hardwareSignState, clear: clearHardwareSignState } = useHardwareSigningUiState(addressId || undefined);
  const checkDappParamsSuitable = useCallback(
    (_gasEstimate: GasEstimate) => {
      if (!_gasEstimate || showDappParamsWarning !== null) return;
      const isAdvanceSettingSuitable = dappCustomizeAdvanceSetting?.gas
        ? new Decimal(dappCustomizeAdvanceSetting.gas).greaterThanOrEqualTo(_gasEstimate.estimateAdvanceSetting.gasLimit)
        : true;

      const customizePrice = getGasSettingPrimaryFee(dappCustomizeGasSetting);
      const isGasSettingSuitable = customizePrice ? new Decimal(customizePrice).greaterThanOrEqualTo(_gasEstimate.estimateCurrentGasPrice) : true;

      if (!isAdvanceSettingSuitable || !isGasSettingSuitable) {
        setShowDappParamsWarning(true);
      }
    },
    [dappCustomizeAdvanceSetting, dappCustomizeGasSetting, showDappParamsWarning],
  );

  const isSupport1559 = !!gasEstimate?.gasSetting && isEip1559GasSetting(gasEstimate.gasSetting);
  const shouldUse1559 = isSupport1559 && (isNil(type) || (Number(type) !== 0 && Number(type) !== 1));

  const nativeAmount = convertBalanceToDecimal(value, nativeAsset?.decimals ?? 18);
  const amount = useFormatBalance(nativeAmount);
  const price = isContract ? null : calculateTokenPrice({ price: nativeAsset?.priceInUSDT, amount: nativeAmount });

  const _handleReject = async () => approval.reject();
  useEffect(() => () => abortRef.current?.abort(), []);

  const _handleApprove = async () => {
    if (!gasEstimate || !rpcTx) return;
    setError('');
    const controller = currentAccount.isHardwareWallet ? new AbortController() : null;
    abortRef.current = controller;
    clearHardwareSignState();

    try {
      const gasPriceOrMaxFee = getGasSettingPrimaryFee(gasEstimate.gasSetting);
      const transaction: NonNullable<EthereumApprovalInput['transaction']> = {
        data: txData || '0x',
        gas: gasEstimate.advanceSetting ? OxHex.fromNumber(BigInt(gasEstimate.advanceSetting.gasLimit)) : undefined,
        nonce: gasEstimate.advanceSetting?.nonce != null ? OxHex.fromNumber(gasEstimate.advanceSetting.nonce) : undefined,
        ...(shouldUse1559 && isEip1559GasSetting(gasEstimate.gasSetting)
          ? {
              gasPrice: undefined,
              maxFeePerGas: OxHex.fromNumber(BigInt(gasEstimate.gasSetting.suggestedMaxFeePerGas)),
              maxPriorityFeePerGas: OxHex.fromNumber(BigInt(gasEstimate.gasSetting.suggestedMaxPriorityFeePerGas)),
              type: '0x2',
            }
          : {
              gasPrice: gasPriceOrMaxFee == null ? undefined : OxHex.fromNumber(BigInt(gasPriceOrMaxFee)),
              maxFeePerGas: undefined,
              maxPriorityFeePerGas: undefined,
              type: type === '0x1' ? '0x1' : '0x0',
            }),
      };

      await approval.approve({ transaction, signal: controller?.signal });
    } catch (error: unknown) {
      if (
        handleBSIMHardwareUnavailable(error, navigation, {
          beforeNavigate: () => {
            clearHardwareSignState();
            abortRef.current?.abort();
          },
        })
      ) {
        return;
      }

      if (controller?.signal.aborted || isSigningCanceledError(error)) {
        clearHardwareSignState();
        return;
      }

      if (currentAccount?.isHardwareWallet && isBsimHardwareError(error)) {
        setError(error.message);
        return;
      }

      const msg = matchRPCErrorMessage(error as Parameters<typeof matchRPCErrorMessage>[0]);
      setError(msg);
      showMessage({ message: msg, type: 'danger' });
      clearHardwareSignState();
    } finally {
      abortRef.current = null;
    }
  };

  useEffect(() => {
    async function parseAndTryGetTokenInfo() {
      if (!currentAddress?.id) return;
      if (!rpcTx) return;
      if (!isContract) return;

      const parsed = await getTransactionService().decodeContractData({
        addressId: currentAddress.id,
        data,
        to,
      });

      if (to) {
        const inspection = await getAssetService().inspectContractAsset({ addressId: currentAddress.id, contractAddress: to });
        const assetType = inspection.assetType ?? undefined;

        setParseData({
          ...parsed,
          symbol: inspection.symbol ?? undefined,
          balance: inspection.balance ?? undefined,
          decimals: inspection.decimals ?? undefined,
          assetType,
        });
      } else {
        setParseData(parsed);
      }
    }
    parseAndTryGetTokenInfo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, to, isContract, currentAddress?.id, rpcTx]);

  const handleOpenEditAllowanceModel = useCallback(() => {
    if (parseData?.functionName === 'approve' && parseData?.assetType === ASSET_TYPE.ERC20) {
      setShowEditAllowance(true);
    }
  }, [parseData]);

  const handleSaveEditAllowance = useCallback((value: string) => {
    setAllowanceValue(value);
  }, []);

  const { inAsync: rejectLoading, execAsync: handleReject } = useInAsync(_handleReject);

  const { inAsync: approveLoading, execAsync: handleApprove } = useInAsync(_handleApprove);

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
          <SendContract
            networkName={currentNetwork.name}
            to={to}
            data={data}
            parseData={parseData}
            openEditAllowance={handleOpenEditAllowanceModel}
            customAllowance={allowanceValue}
          />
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

        {parseData && (
          <EditAllowance
            isOpen={showEditAllowance}
            parseData={parseData}
            savedValue={allowanceValue}
            onSave={handleSaveEditAllowance}
            onClose={() => setShowEditAllowance(false)}
          />
        )}

        <GasFeeSetting
          addressId={currentAddress.id}
          network={currentNetwork}
          ref={gasSettingMethods}
          show={showGasFeeSetting}
          tx={txHalf}
          onClose={() => setShowGasFeeSetting(false)}
          onConfirm={(newGasEstimate) => {
            setGasEstimate(newGasEstimate);
            checkDappParamsSuitable(newGasEstimate);
          }}
          dappCustomizeGasSetting={dappCustomizeGasSetting}
          dappCustomizeAdvanceSetting={dappCustomizeAdvanceSetting}
          force155={!isNil(type) && (Number(type) === 0 || Number(type) === 1)}
        />
        <HardwareSignVerify
          state={currentAccount?.isHardwareWallet ? hardwareSignState : null}
          onClose={() => {
            abortRef.current?.abort();
            clearHardwareSignState();
          }}
          onRetry={handleApprove}
        />

        <DappParamsWarning
          isOpen={!!showDappParamsWarning}
          onClose={() => setShowDappParamsWarning(false)}
          onPressUse={() => gasSettingMethods.current?.resetCustomizeSetting?.()}
        />
      </SheetScrollView>
      <SheetFooter style={styles.footer}>
        <View style={[transactionConfirmStyle.divider, !isContract && transactionConfirmStyle.dividerSpacing, { backgroundColor: colors.borderFourth }]} />

        <Text style={[transactionConfirmStyle.signWith, { color: colors.textSecondary }]}>{t('tx.confirm.signingWith')}</Text>
        <AccountItemView nickname={currentAccount?.nickname} addressValue={currentAddress?.value ?? ''}>
          <Text style={[transactionConfirmStyle.networkName, { color: colors.textSecondary }]} numberOfLines={1}>
            on {currentNetwork?.name}
          </Text>
        </AccountItemView>

        <Text style={[transactionConfirmStyle.estimateFee, { color: isContract ? colors.textPrimary : colors.textSecondary }]}>
          {t('tx.confirm.estimatedFee')}
        </Text>
        <EstimateFee
          addressId={currentAddress.id}
          gasSetting={gasEstimate?.gasSetting}
          advanceSetting={gasEstimate?.advanceSetting ?? gasEstimate?.estimateAdvanceSetting}
          onPressSettingIcon={() => setShowGasFeeSetting(true)}
        />

        <View style={[transactionConfirmStyle.btnArea, styles.btnArea]}>
          <Button testID="reject" style={transactionConfirmStyle.btn} loading={rejectLoading} size="small" onPress={handleReject} disabled={approveLoading}>
            {t('common.cancel')}
          </Button>
          <Button
            testID="approve"
            style={transactionConfirmStyle.btn}
            loading={approveLoading || approval.processing}
            size="small"
            onPress={handleApprove}
            disabled={isContract ? !parseData : false}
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
