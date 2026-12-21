import ArrowRight from '@assets/icons/arrow-right2.svg';
import Warning from '@assets/icons/message-warning.svg';
import GasCustomizeDark from '@assets/images/gas/gas-customize-dark.png';
import GasCustomizeLight from '@assets/images/gas/gas-customize-light.png';
import GasHigh from '@assets/images/gas/gas-high.png';
import GasLow from '@assets/images/gas/gas-low.png';
import GasMedium from '@assets/images/gas/gas-medium.png';
import Button from '@components/Button';
import HourglassLoading from '@components/Loading/Hourglass';
import Sheet, { SheetBody, SheetFooter, SheetHeader, SheetScrollView } from '@components/Sheet';
import Text from '@components/Text';
import { numberFormat } from '@core/utils/balance';
import { useTheme } from '@react-navigation/native';
import type { IAsset, INetwork } from '@service/core';
import { calculateTokenPrice } from '@utils/calculateTokenPrice';
import Decimal from 'decimal.js';
import { Image } from 'expo-image';
import * as Value from 'ox/Value';
import type React from 'react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import CustomizeAdvanceSetting from './CustomizeAdvanceSetting';
import CustomizeGasSetting from './CustomizeGasSetting';
import { type GasSetting, type GasSettingWithLevel, getGasSettingPrimaryFee } from './gasSetting';
import type { GasFeeSettings, GasSelection } from './useGasFeeSettings';

export type { GasSetting } from './gasSetting';
export type { AdvanceSetting } from './useGasFeeSettings';

export type SpeedUpLevel = 'higher' | 'faster' | 'customize';

const MinUSDT = 0.01;

type FeeAsset = Pick<IAsset, 'symbol' | 'decimals' | 'priceInUSDT'>;

interface Props {
  show: boolean;
  onClose: () => void;
  settings: GasFeeSettings | null;
  nativeAsset: FeeAsset | null;
  network?: INetwork;
}

function GasFeeSetting({ show, onClose, settings, nativeAsset, network }: Props) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const [draft, setDraft] = useState<GasSelection>();
  const [showCustomizeSetting, setShowCustomizeSetting] = useState(false);
  const [showCustomizeAdvanceSetting, setShowCustomizeAdvanceSetting] = useState(false);

  const handleClose = () => {
    setDraft(undefined);
    onClose();
  };

  const handleConfirm = () => {
    if (draft) settings?.setSelection(draft);
    handleClose();
  };

  const renderOptions = () => {
    if (!settings || !nativeAsset) return <HourglassLoading style={styles.loading} />;

    const { estimate } = settings;
    const editing = draft ?? settings.selection;
    const customFee = editing.customFee ?? settings.customFee;
    const gasLimit = editing.advance.gasLimit ?? estimate.gasLimit;
    const showLongTime = editing.level === 'customize' && !!editing.customFee && BigInt(getGasSettingPrimaryFee(editing.customFee)) < BigInt(estimate.gasPrice);

    return (
      <>
        {(['low', 'medium', 'high'] as const).map((level) => (
          <GasOption
            key={level}
            level={level}
            nativeAsset={nativeAsset}
            gasSetting={estimate.levels[level]}
            gasLimit={gasLimit}
            selected={editing.level === level}
            onPress={() => setDraft({ ...editing, level })}
          />
        ))}
        <GasOption
          level="customize"
          showLongTime={showLongTime}
          nativeAsset={nativeAsset}
          gasSetting={customFee}
          gasLimit={gasLimit}
          selected={editing.level === 'customize'}
          onPress={() => setShowCustomizeSetting(true)}
        />
        <Pressable style={styles.advanceWrapper} onPress={() => setShowCustomizeAdvanceSetting(true)}>
          <Text style={[styles.advance, { color: colors.textSecondary }]}>{t('tx.gasFee.advance')}</Text>
          <ArrowRight color={colors.iconPrimary} />
        </Pressable>
        <CustomizeGasSetting
          network={network}
          isOpen={showCustomizeSetting}
          customizeGasSetting={customFee}
          onConfirm={(customFee) => setDraft({ ...editing, level: 'customize', customFee })}
          onClose={() => setShowCustomizeSetting(false)}
          estimateCurrentGasPrice={estimate.gasPrice}
        />
        <CustomizeAdvanceSetting
          isOpen={showCustomizeAdvanceSetting}
          customizeAdvanceSetting={editing.advance}
          estimateNonce={estimate.nonce}
          estimateGasLimit={estimate.gasLimit}
          onConfirm={(advance) => setDraft({ ...editing, advance })}
          onClose={() => setShowCustomizeAdvanceSetting(false)}
        />
      </>
    );
  };

  return (
    <Sheet isPresented={show} height={{ height: 700 }} containerColor={colors.bgFourth} onDismiss={handleClose}>
      <SheetHeader title={t('tx.gasFee.title')} />
      <SheetScrollView>
        <SheetBody>{renderOptions()}</SheetBody>
      </SheetScrollView>
      <SheetFooter>
        <Button testID="confirm" size="small" disabled={!settings} onPress={handleConfirm} loading={!settings}>
          {t('common.confirm')}
        </Button>
      </SheetFooter>
    </Sheet>
  );
}

export const OptionLevel: React.FC<{
  level: GasSettingWithLevel['level'] | SpeedUpLevel;
}> = ({ level }) => {
  const { t } = useTranslation();
  const { colors, mode } = useTheme();

  const map = useMemo(
    () => ({
      low: {
        label: t('tx.gasFee.level.low'),
        color: '#FFB763',
        gasCircleSrc: GasLow,
      },
      medium: {
        label: t('tx.gasFee.level.medium'),
        color: '#64AEFF',
        gasCircleSrc: GasMedium,
      },
      high: {
        label: t('tx.gasFee.level.high'),
        color: '#36C4C4',
        gasCircleSrc: GasHigh,
      },
      customize: {
        label: t('tx.gasFee.level.customize'),
        color: colors.textPrimary,
        gasCircleSrc: mode === 'light' ? GasCustomizeLight : GasCustomizeDark,
      },
      higher: {
        label: t('tx.action.level.higher'),
        color: '#64AEFF',
        gasCircleSrc: GasMedium,
      },
      faster: {
        label: t('tx.action.level.faster'),
        color: '#36C4C4',
        gasCircleSrc: GasHigh,
      },
    }),
    [colors, mode, t],
  );

  return (
    <View style={styles.gasOptionLevelWrapper}>
      <Image style={styles.gasCircle} source={map[level].gasCircleSrc} contentFit="contain" />
      <Text style={[styles.gasOptionLevel, { color: map[level].color }]}>{map[level].label}</Text>
    </View>
  );
};

export const GasOption: React.FC<{
  level: GasSettingWithLevel['level'] | SpeedUpLevel;
  selected: boolean;
  onPress: VoidFunction;
  nativeAsset: FeeAsset;
  gasSetting: GasSetting;
  gasLimit: string;
  showLongTime?: boolean;
}> = ({ level, nativeAsset, gasSetting, gasLimit, selected, onPress, showLongTime }) => {
  const { t } = useTranslation();
  const { colors } = useTheme();

  const feePerGas = getGasSettingPrimaryFee(gasSetting);
  const priceGwei = Value.formatGwei(BigInt(feePerGas));
  const gasCost = useMemo(
    () =>
      new Decimal(feePerGas)
        .mul(gasLimit)
        .div(Decimal.pow(10, nativeAsset.decimals ?? 18))
        .toString(),
    [nativeAsset.decimals, gasLimit, feePerGas],
  );
  const costPriceInUSDT = useMemo(() => {
    const res =
      nativeAsset?.priceInUSDT && gasCost
        ? calculateTokenPrice({
            price: nativeAsset.priceInUSDT,
            amount: gasCost,
          })
        : null;
    if (res && Number(res) < MinUSDT) return ' < $0.01';
    if (res) return ` ≈ $${numberFormat(res, 2)}`;
    return null;
  }, [gasCost, nativeAsset?.priceInUSDT]);

  return (
    <Pressable
      style={[styles.gasOptionWrapper, { borderColor: selected ? colors.borderPrimary : colors.borderFourth }]}
      onPress={onPress}
      pointerEvents={selected && level !== 'customize' ? 'none' : undefined}
    >
      <View style={styles.gasOptionHeader}>
        <OptionLevel level={level} />
        <View style={styles.customize}>
          <Text style={[styles.gasOptionCost, { color: colors.textSecondary }]}>
            {gasCost} {nativeAsset?.symbol}
            {costPriceInUSDT}
          </Text>
          {level === 'customize' && <ArrowRight color={colors.textSecondary} style={styles.gasOptionArrowRight} />}
        </View>
      </View>
      <View style={styles.gasOptionFooter}>
        <Text style={[styles.gasOptionCost, { color: colors.textSecondary }]}>{priceGwei} Gwei</Text>

        {level === 'customize' && showLongTime && (
          <View style={styles.longTimeWrapper}>
            <Warning color={colors.middle} style={{ transform: [{ translateY: -1 }] }} />
            <Text style={[styles.gasOptionCost, { color: colors.textPrimary, fontWeight: '300' }]}>{t('tx.gasFee.longTime')}</Text>
          </View>
        )}
      </View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  loading: {
    marginTop: 60,
    alignSelf: 'center',
    width: 60,
    height: 60,
  },
  gasOptionWrapper: {
    borderWidth: 1,
    borderRadius: 6,
    padding: 16,
    marginTop: 24,
  },
  gasOptionLevelWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  gasCircle: {
    width: 16,
    height: 16,
    marginRight: 6,
    transform: [{ translateY: -1 }],
  },
  gasOptionLevel: {
    fontSize: 14,
    fontWeight: '300',
    lineHeight: 18,
  },
  gasOptionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  gasOptionFooter: {
    marginTop: 12,
    paddingLeft: 21,
    height: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  gasOptionCost: {
    fontSize: 14,
    lineHeight: 16,
  },
  gasOptionArrowRight: {
    marginLeft: 8,
    transform: [{ translateY: -1 }],
  },
  longTimeWrapper: {
    display: 'flex',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  advanceWrapper: {
    marginTop: 24,
    flexDirection: 'row',
    gap: 12,
  },
  customize: {
    display: 'flex',
    flexDirection: 'row',
    alignItems: 'center',
  },
  advance: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 18,
  },
});

export default GasFeeSetting;
