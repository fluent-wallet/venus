import Failed from '@assets/icons/message-fail.svg';
import Warning from '@assets/icons/warn.svg';
import Button from '@components/Button';
import Sheet, { SheetBody, SheetFooter, SheetHeader } from '@components/Sheet';
import Text from '@components/Text';
import _TextInput from '@components/TextInput';
import { useTheme } from '@react-navigation/native';
import type { INetwork } from '@service/core';
import { getTransactionService } from '@service/core';
import { useCurrentNetwork } from '@service/network';
import * as OxHex from 'ox/Hex';
import * as Value from 'ox/Value';
import type React from 'react';
import { type ComponentProps, memo, useMemo } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { buildGasSetting, type GasSetting, getGasSettingPrimaryFee, isEip1559GasSetting } from './gasSetting';

interface Props {
  network?: INetwork;
  isOpen: boolean;
  customizeGasSetting: GasSetting;
  estimateCurrentGasPrice: string;
  onConfirm: (customizeGasSetting: GasSetting) => void;
  onClose: () => void;
}

const GweiSuffix = memo(() => {
  const { colors } = useTheme();
  return <Text style={[styles.gwei, { color: colors.textPrimary }]}>Gwei</Text>;
});

export const TextInput: React.FC<
  ComponentProps<typeof _TextInput> & {
    colors: ReturnType<typeof useTheme>['colors'];
    showGweiSuffix?: boolean;
    error?: boolean;
  }
> = ({ colors, keyboardType = 'numeric', defaultHasValue = true, showVisible = false, showGweiSuffix = true, error, disabled, ...props }) => (
  <_TextInput
    {...props}
    containerStyle={[
      styles.textinput,
      { borderColor: colors[error ? 'down' : 'borderFourth'] },
      disabled && { backgroundColor: colors.bgPrimary, borderColor: colors.borderFourth },
    ]}
    style={disabled && { color: colors.textSecondary }}
    keyboardType={keyboardType}
    defaultHasValue={defaultHasValue}
    showVisible={showVisible}
    SuffixIcon={showGweiSuffix ? <GweiSuffix /> : undefined}
    disabled={disabled}
  />
);

type FormData = {
  primaryFee: string;
  priorityFee: string;
};

// Allow trailing zeros, but never a fraction of one wei.
const gweiPattern = /^(?:\d+|\d*\.\d{1,9}0*)$/;
const toGwei = (wei: string) => Value.formatGwei(BigInt(wei));
const toWeiHex = (gwei: string) => OxHex.fromNumber(Value.fromGwei(gwei));

const CustomizeGasSetting: React.FC<Props> = ({ isOpen, ...props }) => {
  const { colors } = useTheme();
  const height = isEip1559GasSetting(props.customizeGasSetting) ? 500 : 368;

  return (
    <Sheet isPresented={isOpen} height={{ height }} containerColor={colors.bgFourth} onDismiss={props.onClose}>
      <CustomizeGasSettingContent {...props} />
    </Sheet>
  );
};

const CustomizeGasSettingContent: React.FC<Omit<Props, 'isOpen'>> = ({ customizeGasSetting, estimateCurrentGasPrice, onClose, onConfirm, network }) => {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { data: homeNetwork } = useCurrentNetwork();
  const currentNetwork = network ?? homeNetwork;
  const is1559 = isEip1559GasSetting(customizeGasSetting);
  const minGasPrice = useMemo(
    () => (currentNetwork ? getTransactionService().getMinGasPriceWei({ chainId: currentNetwork.chainId, networkType: currentNetwork.networkType }) : null),
    [currentNetwork],
  );

  const {
    control,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<FormData>({
    defaultValues: {
      primaryFee: toGwei(getGasSettingPrimaryFee(customizeGasSetting)),
      priorityFee: is1559 ? toGwei(customizeGasSetting.suggestedMaxPriorityFeePerGas) : '',
    },
  });

  const currentPriceGwei = toGwei(estimateCurrentGasPrice);
  const primaryFee = watch('primaryFee');
  const isPriceLowerThanCurrent = gweiPattern.test(primaryFee) && Value.fromGwei(primaryFee) < BigInt(estimateCurrentGasPrice);

  const handleConfirm = (data: FormData) => {
    onConfirm(
      buildGasSetting({
        pricingKind: is1559 ? 'eip1559' : 'legacy',
        primaryFee: toWeiHex(data.primaryFee),
        priorityFee: is1559 ? toWeiHex(data.priorityFee) : undefined,
      }),
    );
    onClose();
  };

  const LessThanMinTip = useMemo(() => {
    if (minGasPrice === null) return null;

    return (
      <View style={styles.tooLowTipWrapper}>
        <Failed color={colors.down} />
        <Text style={[styles.tooLowTip, { color: colors.down }]}>
          {t('tx.gasFee.customizeGasSetting.minimumGasPrice', {
            network: currentNetwork?.name,
            gasPriceType: is1559 ? 'base fee' : 'gas price',
            gasPrice: toGwei(minGasPrice),
          })}
        </Text>
      </View>
    );
  }, [colors, currentNetwork?.name, minGasPrice, is1559, t]);

  const PriorityAboveMaxTip = useMemo(
    () => (
      <View style={styles.tooLowTipWrapper}>
        <Failed color={colors.down} />
        <Text style={[styles.tooLowTip, { color: colors.down }]}>{t('tx.gasFee.customizeGasSetting.greatThenMaxFeeError')}</Text>
      </View>
    ),
    [colors, t],
  );

  const LowerTip = useMemo(
    () => (
      <View style={styles.tooLowTipWrapper}>
        <Warning color={colors.middle} />
        <Text style={[styles.tooLowTip, { color: colors.textPrimary }]}>{t('tx.gasFee.customizeGasSetting.lowWarning')}</Text>
      </View>
    ),
    [colors, t],
  );

  return (
    <>
      <SheetHeader title={t('tx.gasFee.customizeGasSetting.title')} />
      <SheetBody style={styles.contentStyle}>
        <Text style={[styles.inputTitle, { color: colors.textSecondary }]}>
          {is1559 ? t('tx.gasFee.customizeGasSetting.maxFee') : t('tx.gasFee.customizeGasSetting.gasPrice')} ({t('tx.gasFee.customizeGasSetting.current')}:{' '}
          <Text style={{ fontWeight: '600', color: colors.textPrimary }}>{currentPriceGwei}</Text> Gwei)
        </Text>
        <Controller
          control={control}
          name="primaryFee"
          rules={{ required: true, pattern: gweiPattern, validate: (fee) => minGasPrice !== null && Value.fromGwei(fee) >= BigInt(minGasPrice) }}
          render={({ field: { onChange, onBlur, value } }) => (
            <TextInput error={!!errors.primaryFee} colors={colors} onBlur={onBlur} onChangeText={onChange} value={value} />
          )}
        />
        {errors.primaryFee?.type === 'validate' && LessThanMinTip}
        {!errors.primaryFee && isPriceLowerThanCurrent && LowerTip}

        {is1559 && (
          <>
            <Text style={[styles.inputTitle, { color: colors.textSecondary }]}>{t('tx.gasFee.customizeGasSetting.priorityFee')}</Text>
            <Controller
              control={control}
              name="priorityFee"
              rules={{
                required: true,
                pattern: gweiPattern,
                validate: (priority, { primaryFee }) => !gweiPattern.test(primaryFee) || Value.fromGwei(priority) <= Value.fromGwei(primaryFee),
              }}
              render={({ field: { onChange, onBlur, value } }) => (
                <TextInput error={!!errors.priorityFee} colors={colors} onBlur={onBlur} onChangeText={onChange} value={value} />
              )}
            />
            {errors.priorityFee?.type === 'validate' && PriorityAboveMaxTip}
          </>
        )}
      </SheetBody>
      <SheetFooter>
        <View style={styles.btnArea}>
          <Button testID="cancel" style={styles.btn} size="small" onPress={onClose}>
            {t('common.cancel')}
          </Button>
          <Button testID="confirm" style={styles.btn} size="small" disabled={minGasPrice === null} onPress={() => handleSubmit(handleConfirm)()}>
            {t('common.confirm')}
          </Button>
        </View>
      </SheetFooter>
    </>
  );
};

export const styles = StyleSheet.create({
  contentStyle: {
    paddingTop: 14,
  },
  inputTitle: {
    fontSize: 14,
    fontWeight: '300',
    lineHeight: 18,
  },
  textinput: {
    marginVertical: 16,
    borderWidth: 1,
    backgroundColor: 'transparent',
  },
  gwei: {
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 20,
  },
  tooLowTipWrapper: {
    marginBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 64,
  },
  tooLowTip: {
    fontSize: 14,
    fontWeight: '300',
    lineHeight: 18,
  },
  btnArea: {
    display: 'flex',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 16,
  },
  btn: {
    width: '50%',
    flexShrink: 1,
  },
});

export default CustomizeGasSetting;
