import type { GasEstimateTransaction } from '@core/services';
import { usePollingGasEstimateAndNonce } from '@service/transaction';
import { useState } from 'react';
import { type GasSetting, type GasSettingWithLevel, getRequestedFees, type RequestedFees } from './gasSetting';

export interface AdvanceSetting {
  gasLimit: string;
  storageLimit?: string;
  nonce?: number;
}

export interface GasSelection {
  level: GasSettingWithLevel['level'];
  customFee?: GasSetting;
  advance: Partial<AdvanceSetting>;
}

type RequestedGas = RequestedFees & { gasLimit?: string; nonce?: number };

export function useGasFeeSettings(tx: GasEstimateTransaction | null, addressId: string, requested: RequestedGas = {}) {
  const estimate = usePollingGasEstimateAndNonce(tx, true, addressId);
  const [selection, setSelection] = useState<GasSelection>();
  if (!estimate) return null;

  const recommended = estimate.levels.medium;
  const requestedFee = getRequestedFees(requested, recommended);
  const confirmed: GasSelection = selection ?? {
    level: requestedFee ? 'customize' : 'medium',
    advance: { gasLimit: requested.gasLimit, nonce: requested.nonce },
  };
  const { level, advance } = confirmed;
  const customFee = confirmed.customFee ?? requestedFee ?? recommended;
  const fees = level === 'customize' ? customFee : estimate.levels[level];
  const gasSetting: GasSettingWithLevel = { ...fees, level };

  return {
    estimate,
    selection: confirmed,
    setSelection,
    customFee,
    gasSetting,
    advanceSetting: {
      gasLimit: advance.gasLimit ?? estimate.gasLimit,
      storageLimit: estimate.storageLimit,
      // Only an explicit nonce should override the chain provider at send time.
      nonce: advance.nonce,
    },
    applyRecommendedFees: () => setSelection({ level: 'medium', advance: { nonce: advance.nonce } }),
  };
}

export type GasFeeSettings = NonNullable<ReturnType<typeof useGasFeeSettings>>;
