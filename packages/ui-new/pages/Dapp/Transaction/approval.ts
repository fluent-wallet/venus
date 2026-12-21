import { iface777 } from '@core/contracts';
import type { EvmRpcTransactionRequest, Hex } from '@core/types';
import { isEip1559GasSetting } from '@modules/GasFee/GasFeeSetting/gasSetting';
import type { GasFeeSettings } from '@modules/GasFee/GasFeeSetting/useGasFeeSettings';
import type { ITransactionGasEstimate } from '@service/transaction';
import { MaxUint256 } from 'ethers';
import * as OxHex from 'ox/Hex';
import * as Value from 'ox/Value';

export type TokenApproval = {
  spender: string;
  amount: bigint;
  decimals: number;
  symbol: string | null;
  balance: string | null;
};

const unsignedDecimalPattern = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

export function parseAllowance(input: string, decimals: number): bigint | undefined {
  if (!unsignedDecimalPattern.test(input)) return;
  // Value.from rounds excess decimals. Never round an approved amount.
  const fraction = input.split('.')[1] ?? '';
  if (fraction.length > decimals) return;
  const amount = Value.from(input, decimals);
  return amount <= MaxUint256 ? amount : undefined;
}

export function updateApprovalAmount(transaction: EvmRpcTransactionRequest, approval: TokenApproval, amount: bigint): EvmRpcTransactionRequest {
  if (amount === approval.amount) return transaction;
  const data = iface777.encodeFunctionData('approve', [approval.spender, amount]) as Hex;
  return { ...transaction, data };
}

export function hasLowGasParameters(transaction: EvmRpcTransactionRequest, estimate: ITransactionGasEstimate): boolean {
  const price = transaction.gasPrice ?? transaction.maxFeePerGas;
  return (
    (transaction.gas !== undefined && BigInt(transaction.gas) < BigInt(estimate.gasLimit)) || (price !== undefined && BigInt(price) < BigInt(estimate.gasPrice))
  );
}

export function applyGasSettings(
  transaction: EvmRpcTransactionRequest,
  { gasSetting, advanceSetting }: Pick<GasFeeSettings, 'gasSetting' | 'advanceSetting'>,
): EvmRpcTransactionRequest {
  const { gasPrice: _gasPrice, maxFeePerGas: _maxFee, maxPriorityFeePerGas: _priorityFee, ...call } = transaction;
  const gas = OxHex.fromNumber(BigInt(advanceSetting.gasLimit));
  const nonce = advanceSetting.nonce == null ? transaction.nonce : OxHex.fromNumber(advanceSetting.nonce);

  if (transaction.type !== '0x0' && transaction.type !== '0x1' && isEip1559GasSetting(gasSetting)) {
    return {
      ...call,
      gas,
      nonce,
      type: '0x2',
      maxFeePerGas: OxHex.fromNumber(BigInt(gasSetting.suggestedMaxFeePerGas)),
      maxPriorityFeePerGas: OxHex.fromNumber(BigInt(gasSetting.suggestedMaxPriorityFeePerGas)),
    };
  }

  const price = gasSetting.suggestedGasPrice ?? gasSetting.suggestedMaxFeePerGas;
  return { ...call, gas, nonce, type: transaction.type === '0x1' ? '0x1' : '0x0', gasPrice: OxHex.fromNumber(BigInt(price)) };
}
