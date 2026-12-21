import { hashTypedDataV4, parseTypedDataV4 } from '@core/chains/utils/ethereumTypedData';
import { CoreError, TX_INVALID_PARAMS } from '@core/errors';
import type { EvmSignableMessage, EvmSignMessageParameters } from '@core/services/transaction/dappTypes';
import type { Address } from '@core/types';
import { validate as isEvmAddress } from 'ox/Address';
import { z } from 'zod';

const parseRpcParamsArray = (params: unknown): unknown[] => {
  if (Array.isArray(params)) return params;
  throw new CoreError({
    code: TX_INVALID_PARAMS,
    message: 'Invalid method parameter(s).',
    context: { reason: 'Params must be an array.' },
  });
};

const pickAddressAndPayload = (params: unknown[], addressIndex: 0 | 1): { from: Address; payload: unknown } => {
  if (params.length < 2) {
    throw new CoreError({
      code: TX_INVALID_PARAMS,
      message: 'Invalid method parameter(s).',
      context: { reason: 'Expected at least 2 parameters.' },
    });
  }

  const address = params[addressIndex];
  const payload = params[1 - addressIndex];

  // Prefer the method's standard order before accepting reversed parameters.
  if (typeof address === 'string' && isEvmAddress(address, { strict: false })) return { from: address, payload };
  if (typeof payload === 'string' && isEvmAddress(payload, { strict: false })) return { from: payload, payload: address };

  throw new CoreError({
    code: TX_INVALID_PARAMS,
    message: `Invalid "from" address: ${String(address)} must be a valid string.`,
    context: { reason: 'Expected an EVM address among the first two parameters.' },
  });
};

const toSignableMessage = (value: unknown): EvmSignableMessage => {
  if (typeof value !== 'string' || !value) {
    throw new CoreError({
      code: TX_INVALID_PARAMS,
      message: `Invalid message "data": ${String(value)} must be a valid string.`,
    });
  }

  const hex = value.replace(/^0x/i, '');
  if (/^[0-9a-fA-F]+$/.test(hex)) {
    return { raw: `0x${hex.length % 2 === 0 ? hex : `0${hex}`}` };
  }

  return value;
};

const parseJson = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch (error) {
    throw new CoreError({
      code: TX_INVALID_PARAMS,
      message: 'Data must be passed as a valid JSON string.',
      cause: error,
    });
  }
};

export const parseSignMessageParameters = (params: unknown): EvmSignMessageParameters => {
  const list = parseRpcParamsArray(params);
  const { from, payload } = pickAddressAndPayload(list, 1);
  return { from, message: toSignableMessage(payload) };
};

export const parseSignTypedDataParameters = (params: unknown) => {
  const list = parseRpcParamsArray(params);
  const { from, payload } = pickAddressAndPayload(list, 0);

  try {
    const raw = typeof payload === 'string' ? parseJson(payload) : structuredClone(payload);
    const { typedData, message } = parseTypedDataV4(raw);
    hashTypedDataV4(typedData);
    return { signingRequest: { from, typedData }, message };
  } catch (error) {
    if (error instanceof CoreError) throw error;
    throw new CoreError({
      code: TX_INVALID_PARAMS,
      message: error instanceof z.ZodError ? 'Data must conform to EIP-712 schema. See https://git.io/fNtcx.' : 'Invalid method parameter(s).',
      cause: error,
    });
  }
};
