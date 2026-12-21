import * as Hex from 'ox/Hex';

export function applyGasBuffer(gas: bigint, multiplier: number): Hex.Hex {
  // Round up without converting the node's gas estimate to a floating-point number.
  const factor = BigInt(Math.round(multiplier * 1000));
  return Hex.fromNumber((gas * factor + 999n) / 1000n);
}
