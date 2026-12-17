import ArrowLeft from '@assets/icons/arrow-left.svg';
import ModifyIcon from '@assets/icons/modify.svg';
import Spinner from '@components/Spinner';
import { numberWithCommas } from '@core/utils/balance';
import { useTheme } from '@react-navigation/native';
import { MaxUint256 } from 'ethers';
import * as Value from 'ox/Value';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { TokenApproval } from './approval';

export type ContractDetails = {
  functionName: string;
  approval?: TokenApproval;
};

interface IProps {
  networkName: string;
  to?: string;
  details?: ContractDetails;
  openEditAllowance: () => void;
  customAllowance?: bigint;
}

function Contract({ to, networkName, details, openEditAllowance, customAllowance }: IProps) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const approval = details?.approval;
  const amount = customAllowance ?? approval?.amount;
  const unlimited = amount === MaxUint256;

  return (
    <View style={{ paddingHorizontal: 16 }}>
      <View>
        {approval && amount !== undefined ? (
          <View>
            <View>
              <Text style={[styles.font14, { color: colors.textPrimary }]}>{t('wc.dapp.tx.simulatedResult')}</Text>
            </View>
            <Pressable testID="edit" style={[styles.mTop16, styles.flexWithRow]} onPress={openEditAllowance}>
              <Text style={[styles.font22, { color: colors.textPrimary, textTransform: 'capitalize' }]}>{details.functionName}</Text>
              <Text style={[styles.font22, styles.value, { color: unlimited ? colors.textNotice : colors.textPrimary }]} numberOfLines={1}>
                {unlimited ? t('wc.dapp.tx.unlimited') : numberWithCommas(Value.format(amount, approval.decimals))}
              </Text>
              {approval.symbol && <Text style={[styles.font22, { color: colors.textPrimary }]}>{approval.symbol}</Text>}
              <ModifyIcon width={24} height={24} color={colors.iconPrimary} />
            </Pressable>
          </View>
        ) : (
          <View>
            <View>
              <Text style={[styles.font16, { color: colors.textPrimary }]}>{t('wc.dapp.tx.contractInteraction')}</Text>
            </View>
            <View>
              <Text style={[styles.font14, { color: colors.textPrimary }]}>{t('wc.dapp.tx.unableSimulated')}</Text>
            </View>
          </View>
        )}
      </View>

      {!details ? (
        <View style={[styles.infoBox, styles.flexWithRow, styles.mTop24, { borderColor: colors.borderPrimary }]}>
          <Spinner color={colors.iconPrimary} width={24} height={24} />
          <Text style={[styles.font14, { color: colors.textPrimary }]}>{t('wc.dapp.tx.simulating')}...</Text>
        </View>
      ) : (
        <View style={[styles.infoBox, styles.mTop24, { borderColor: colors.borderFourth }]}>
          <Pressable testID="expand" onPress={() => setExpanded(!expanded)}>
            <View style={styles.flexWithRow}>
              <Text style={[styles.font14, { color: colors.textPrimary }]}>{t('wc.dapp.tx.viewData')}</Text>
              <ArrowLeft style={[{ transform: [{ rotate: expanded ? '-90deg' : '-180deg' }] }]} color={colors.textPrimary} width={14} height={14} />
            </View>
          </Pressable>
          {expanded && (
            <View>
              {to && (
                <View style={[styles.detailItem, styles.mTop16]}>
                  <Text style={[styles.font14, { color: colors.textSecondary }]}>{t('wc.dapp.tx.contract')}</Text>
                  <Text style={[styles.detailValue, { color: colors.textPrimary }]}>{to ? to : ''}</Text>
                </View>
              )}
              <View style={[styles.detailItem, styles.mTop16]}>
                <Text style={[styles.font14, { color: colors.textSecondary }]}>{t('wc.dapp.tx.function')}</Text>
                <Text style={[styles.detailValue, { color: colors.textPrimary }]}>{details.functionName || t('wc.dapp.tx.unknown')}</Text>
              </View>
              <View style={[styles.detailItem, styles.mTop16]}>
                <Text style={[styles.font14, { color: colors.textSecondary }]}>{t('wc.dapp.tx.network')}</Text>
                <Text style={[styles.detailValue, { color: colors.textPrimary }]}>{networkName}</Text>
              </View>
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  font14: {
    fontSize: 14,
    fontWeight: '300',
  },
  font16: {
    fontSize: 16,
    fontWeight: '600',
  },
  font22: {
    fontSize: 22,
    fontWeight: '600',
  },

  flexWithRow: {
    display: 'flex',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },

  infoBox: {
    borderWidth: 1,
    borderRadius: 6,
    padding: 16,
  },
  mTop16: {
    marginTop: 16,
  },
  mTop24: {
    marginTop: 24,
  },
  value: {
    flex: 1,
    textDecorationLine: 'underline',
    textAlign: 'right',
  },
  detailItem: {
    display: 'flex',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },

  detailValue: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'right',
  },
});
export default Contract;
