import type { TransactionParams } from '@core/types';
import type { Level } from '@service/transaction';

export interface LegacyGasSetting {
  suggestedGasPrice: string;
  suggestedMaxFeePerGas?: undefined;
  suggestedMaxPriorityFeePerGas?: undefined;
}

export interface Eip1559GasSetting {
  suggestedGasPrice?: undefined;
  suggestedMaxFeePerGas: string;
  suggestedMaxPriorityFeePerGas: string;
}

export type GasSetting = LegacyGasSetting | Eip1559GasSetting;

export type GasSettingWithLevel = GasSetting & {
  level: 'customize' | Level;
};

export type RequestedFees = Pick<TransactionParams, 'gasPrice' | 'maxFeePerGas' | 'maxPriorityFeePerGas'>;

export const isEip1559GasSetting = (setting: GasSetting): setting is Eip1559GasSetting => setting.suggestedMaxFeePerGas !== undefined;

export const getGasSettingPrimaryFee = (setting: GasSetting): string => setting.suggestedMaxFeePerGas ?? setting.suggestedGasPrice;

export const buildGasSetting = (params: { pricingKind: 'legacy' | 'eip1559'; primaryFee: string; priorityFee?: string }): GasSetting => {
  if (params.pricingKind === 'eip1559') {
    return {
      suggestedMaxFeePerGas: params.primaryFee,
      suggestedMaxPriorityFeePerGas: params.priorityFee ?? params.primaryFee,
    };
  }

  return {
    suggestedGasPrice: params.primaryFee,
  };
};

export function getRequestedFees({ gasPrice, maxFeePerGas, maxPriorityFeePerGas }: RequestedFees, estimate: GasSetting): GasSetting | undefined {
  if (!isEip1559GasSetting(estimate)) {
    const price = gasPrice ?? maxFeePerGas;
    return price === undefined ? undefined : { suggestedGasPrice: price };
  }

  if (gasPrice !== undefined) return { suggestedMaxFeePerGas: gasPrice, suggestedMaxPriorityFeePerGas: gasPrice };
  if (maxFeePerGas === undefined && maxPriorityFeePerGas === undefined) return;

  let maxFee = maxFeePerGas ?? estimate.suggestedMaxFeePerGas;
  let priority = maxPriorityFeePerGas ?? estimate.suggestedMaxPriorityFeePerGas;
  if (BigInt(priority) > BigInt(maxFee)) {
    if (maxFeePerGas === undefined) maxFee = priority;
    if (maxPriorityFeePerGas === undefined) priority = maxFee;
  }
  return { suggestedMaxFeePerGas: maxFee, suggestedMaxPriorityFeePerGas: priority };
}
