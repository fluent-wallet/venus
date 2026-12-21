import Failed from '@assets/icons/message-fail.svg';
import Warning from '@assets/icons/warn.svg';
import Button from '@components/Button';
import Sheet, { SheetBody, SheetFooter, SheetHeader } from '@components/Sheet';
import Text from '@components/Text';
import { useTheme } from '@react-navigation/native';
import Decimal from 'decimal.js';
import type React from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { styles, TextInput } from './CustomizeGasSetting';
import type { AdvanceSetting } from './index';

interface Props {
  isOpen: boolean;
  customizeAdvanceSetting: Partial<AdvanceSetting> | null;
  estimateGasLimit: string;
  estimateNonce?: number;
  onConfirm: (customizeAdvanceSetting: Partial<AdvanceSetting>) => void;
  onClose: () => void;
  nonceDisabled?: boolean;
}

type FormData = {
  gasLimit: string;
  nonce: string;
};

const positiveInteger = /^0*[1-9]\d*$/;

const CustomizeAdvanceSetting: React.FC<Props> = ({ isOpen, ...props }) => {
  const { colors } = useTheme();

  return (
    <Sheet isPresented={isOpen} height={{ height: 448 }} containerColor={colors.bgFourth} onDismiss={props.onClose}>
      <CustomizeAdvanceSettingContent {...props} />
    </Sheet>
  );
};

const CustomizeAdvanceSettingContent: React.FC<Omit<Props, 'isOpen'>> = ({
  customizeAdvanceSetting,
  estimateGasLimit,
  estimateNonce,
  nonceDisabled,
  onClose,
  onConfirm,
}) => {
  const { t } = useTranslation();
  const { colors } = useTheme();

  const {
    control,
    handleSubmit,
    watch,
    formState: { errors, dirtyFields },
  } = useForm<FormData>({
    defaultValues: {
      gasLimit: new Decimal(customizeAdvanceSetting?.gasLimit ?? estimateGasLimit).toString(),
      nonce: String(customizeAdvanceSetting?.nonce ?? estimateNonce ?? ''),
    },
    mode: 'onChange',
  });

  const handleConfirm = (data: FormData) => {
    onConfirm({
      ...customizeAdvanceSetting,
      ...(dirtyFields.gasLimit && { gasLimit: new Decimal(data.gasLimit).toHex() }),
      ...(dirtyFields.nonce && { nonce: Number(data.nonce) }),
    });
    onClose();
  };

  const gasLimit = watch('gasLimit');
  const isGasLimitLowerThanEstimate = positiveInteger.test(gasLimit) && new Decimal(gasLimit).lt(estimateGasLimit);

  return (
    <>
      <SheetHeader title={t('tx.gasFee.advanceSetting.title')} />
      <SheetBody style={styles.contentStyle}>
        <Text style={[styles.inputTitle, { color: colors.textSecondary }]}>{t('tx.gasFee.advanceSetting.gasLimit')}</Text>
        <Controller
          control={control}
          rules={{ required: true, pattern: positiveInteger }}
          render={({ field: { onChange, onBlur, value } }) => (
            <TextInput error={!!errors.gasLimit} colors={colors} onBlur={onBlur} onChangeText={onChange} value={value} showGweiSuffix={false} />
          )}
          name="gasLimit"
        />
        {errors.gasLimit ? (
          <View style={styles.tooLowTipWrapper}>
            <Failed color={colors.down} />
            <Text style={[styles.tooLowTip, { color: colors.down }]}>{t('tx.gasFee.advanceSetting.invalidGasLimit')}</Text>
          </View>
        ) : isGasLimitLowerThanEstimate ? (
          <View style={styles.tooLowTipWrapper}>
            <Warning color={colors.middle} />
            <Text style={[styles.tooLowTip, { color: colors.textPrimary }]}>{t('tx.gasFee.advanceSetting.lowWarning')}</Text>
          </View>
        ) : null}

        <Text style={[styles.inputTitle, { color: colors.textSecondary }]}>{t('tx.gasFee.advanceSetting.nonce')}</Text>
        <Controller
          control={control}
          rules={{ required: true, pattern: /^\d+$/, validate: (value) => Number.isSafeInteger(Number(value)) }}
          render={({ field: { onChange, onBlur, value } }) => (
            <TextInput
              error={!!errors.nonce}
              colors={colors}
              onBlur={onBlur}
              onChangeText={onChange}
              value={value}
              showGweiSuffix={false}
              disabled={nonceDisabled}
            />
          )}
          name="nonce"
        />
      </SheetBody>
      <SheetFooter>
        <View style={styles.btnArea}>
          <Button testID="cancel" style={styles.btn} size="small" onPress={onClose}>
            {t('common.cancel')}
          </Button>
          <Button testID="confirm" style={styles.btn} size="small" disabled={!!errors.gasLimit || !!errors.nonce} onPress={() => handleSubmit(handleConfirm)()}>
            {t('common.confirm')}
          </Button>
        </View>
      </SheetFooter>
    </>
  );
};

export default CustomizeAdvanceSetting;
