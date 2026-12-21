import type { Address, EvmRpcTransactionRequest, EvmTypedDataV4, Hex } from '@core/types';

export type { EvmTypedDataV4 } from '@core/types';

// Text is UTF-8; raw contains message bytes.
export type EvmSignableMessage = string | { raw: Hex };

export type EvmSignMessageParameters = {
  from: Address;
  message: EvmSignableMessage;
};

export type EvmSignTypedDataParameters = {
  from: Address;
  typedData: EvmTypedDataV4;
};
