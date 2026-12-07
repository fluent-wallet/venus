import type { EvmTypedDataV4, Hex } from '@core/types';
import { getSignPayload } from 'ox/TypedData';

export function hashTypedDataV4(data: EvmTypedDataV4): Hex {
  // Match MetaMask's empty domain definition when the request omits it.
  const types: EvmTypedDataV4['types'] = { EIP712Domain: [], ...data.types };
  return getSignPayload({ ...data, types });
}
