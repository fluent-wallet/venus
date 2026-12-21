import Spinner from '@components/Spinner';
import Text from '@components/Text';
import { SPEED_UP_ACTION } from '@core/types';
import { maxUint256 } from '@core/utils/number';
import useFormatBalance from '@hooks/useFormatBalance';
import { useShowSpeedUp } from '@hooks/useShowSpeedUp';
import NFTIcon from '@modules/AssetsList/NFTsList/NFTIcon';
import TokenIcon from '@modules/AssetsList/TokensList/TokenIcon';
import SpeedUpButton from '@modules/SpeedUpButton';
import { useTheme } from '@react-navigation/native';
import type { IActivityTransaction } from '@service/core';
import { getTransactionSummaryStatus, isTransactionPendingState, TX_STATUS, type TxStatusValue } from '@service/transactionStatus';
import { shortenAddress } from '@utils/address';
import type React from 'react';
import { type ComponentProps, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type LayoutChangeEvent, Pressable, StyleSheet, View, type ViewProps } from 'react-native';

const TextEllipsisWithSuffix: React.FC<{
  defaultSuffixWidth?: number;
  style?: ViewProps['style'];
  text: JSX.Element;
  suffix?: React.ReactNode;
  suffixStyle?: ViewProps['style'];
}> = ({ style, text, defaultSuffixWidth = 0, suffix, suffixStyle }) => {
  const [suffixWidth, setSuffixWidth] = useState(0);
  const onSuffixLayout = (e: LayoutChangeEvent) => {
    if (suffixWidth) return;
    setSuffixWidth(e.nativeEvent.layout.width);
  };
  useEffect(() => {
    setSuffixWidth(0);
  }, [suffix]);
  return (
    <View style={[styles.textEllipsisWrapper, { paddingRight: suffixWidth || defaultSuffixWidth }, style]}>
      {text}
      {suffix && (
        <View onLayout={onSuffixLayout} style={[suffixStyle, !!suffixWidth && { width: suffixWidth }]}>
          {suffix}
        </View>
      )}
    </View>
  );
};

interface Props extends Omit<ComponentProps<typeof Pressable>, 'onPress'> {
  onPress?: (txId: string) => void;
  tx: IActivityTransaction;
}

const AssetInfo: React.FC<{ tx: IActivityTransaction; status: TxStatusValue }> = ({ tx, status }) => {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const { amount, tokenId } = tx.display;
  const formattedAmount = useFormatBalance(amount?.value, amount?.decimals);
  const isApproval = tx.method === 'approve';
  const isUnlimited = isApproval && amount?.value === maxUint256.toString();
  const color = status === TX_STATUS.Failed ? colors.textSecondary : colors.textPrimary;
  const symbolSuffix = useMemo(
    () => (
      <Text style={[styles.assetText, { color }]} numberOfLines={1}>
        {tx.asset?.symbol}
        {tokenId && <>&nbsp;#{tokenId}</>}
      </Text>
    ),
    [color, tx.asset?.symbol, tokenId],
  );

  return (
    <View style={styles.assetWrapper}>
      {tokenId ? (
        <NFTIcon source={tx.asset?.icon} style={[styles.assetIcon, { borderRadius: 2 }]} />
      ) : (
        <TokenIcon source={tx.asset?.icon} style={[styles.assetIcon, { borderRadius: 40 }]} />
      )}
      {amount ? (
        <TextEllipsisWithSuffix
          text={
            <Text style={[styles.assetText, { color }]} numberOfLines={1}>
              {!isApproval && '-'}&nbsp;{isUnlimited ? t('common.approve.unlimited') : formattedAmount}
            </Text>
          }
          suffix={symbolSuffix}
          defaultSuffixWidth={50}
        />
      ) : (
        symbolSuffix
      )}
    </View>
  );
};

const PendingIcon = () => {
  const { colors, mode } = useTheme();
  return <Spinner color={mode === 'dark' ? '#00000080' : '#FFFFFFB2'} backgroundColor={colors.iconPrimary} width={24} height={24} strokeWidth={5} />;
};

const ActivityItem: React.FC<Props> = ({ onPress, tx }) => {
  const { colors } = useTheme();
  const { t } = useTranslation();

  const status = getTransactionSummaryStatus(tx.state);
  const { display } = tx;

  const isPending = isTransactionPendingState(tx.state);
  const isCanceling = isPending && tx.sendAction === SPEED_UP_ACTION.Cancel;
  const showSpeedUp = useShowSpeedUp(tx);
  const statusSuffix = useMemo(() => {
    if (status === TX_STATUS.Pending) {
      return <PendingIcon />;
    }
    if (status === TX_STATUS.Failed) {
      return <Text style={[styles.statusText, { color: colors.down, borderColor: colors.down }]}>{t('tx.activity.status.failed')}</Text>;
    }
  }, [status, colors.down, t]);

  return (
    <Pressable
      style={[styles.container, isPending && styles.pendingContainer, isPending && { borderColor: colors.borderFourth }]}
      onPress={() => onPress?.(tx.id)}
      testID="activityItem"
    >
      {isCanceling && (
        <View style={[styles.canceling, { backgroundColor: colors.borderFourth }]}>
          <Text style={[styles.cancelingText, { color: colors.textPrimary }]}>{t('tx.activity.canceling')}</Text>
        </View>
      )}
      <View style={[styles.content, isCanceling && { paddingTop: 8 }]}>
        <View style={styles.title}>
          <TextEllipsisWithSuffix
            text={
              <Text style={[styles.typeText, { color: colors.textPrimary }]} numberOfLines={1}>
                {tx.source === 'self' ? t('common.send') : tx.method}
              </Text>
            }
            suffix={statusSuffix}
            defaultSuffixWidth={50}
          />
          {display.to && <Text style={[styles.address, { color: colors.textSecondary }]}>To {shortenAddress(display.to)}</Text>}
        </View>
        {(display.amount || !!display.tokenId) && <AssetInfo tx={tx} status={status} />}

        {showSpeedUp && <SpeedUpButton txId={tx.id} containerStyle={styles.speedUp} cancelDisabled={isCanceling} />}
      </View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  container: {
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
  },
  pendingContainer: {
    borderWidth: 1,
    borderRadius: 6,
    marginBottom: 24,
  },
  content: {
    padding: 16,
  },
  title: {
    display: 'flex',
    flexDirection: 'row',
    alignItems: 'center',
    height: 24,
  },
  typeText: {
    fontSize: 14,
    fontWeight: '600',
    marginRight: 4,
  },
  statusText: {
    marginLeft: 12,
    fontSize: 12,
    fontWeight: '300',
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 8,
    transform: [{ translateY: 2 }],
  },
  address: {
    fontSize: 12,
    fontWeight: '300',
    marginLeft: 4,
  },
  assetWrapper: {
    marginTop: 8,
    display: 'flex',
    flexDirection: 'row',
    alignItems: 'center',
  },
  assetIcon: {
    width: 20,
    height: 20,
  },
  assetText: {
    fontSize: 12,
    fontWeight: '300',
    marginLeft: 4,
  },
  speedUp: {
    marginTop: 16,
  },
  textEllipsisWrapper: {
    flex: 1,
    display: 'flex',
    flexDirection: 'row',
    alignItems: 'center',
  },
  canceling: {
    padding: 8,
    borderTopRightRadius: 6,
    borderTopLeftRadius: 6,
  },
  cancelingText: {
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '300',
  },
});

export default ActivityItem;
