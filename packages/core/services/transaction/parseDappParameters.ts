import { hashTypedDataV4 } from '@core/chains/utils/ethereumTypedData';
import { CoreError, TX_INVALID_PARAMS } from '@core/errors';
import type { Address, EvmRpcTransactionRequest, Hex } from '@core/types';
import { accessListify } from 'ethers';
import { validate as isEvmAddress } from 'ox/Address';
import { z } from 'zod';
import type { EvmSignableMessage, EvmSignMessageParameters, EvmSignTypedDataParameters, EvmTypedDataV4 } from './dappTypes';

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const isHexBytes = (value: string): value is Hex => value.length % 2 === 0 && /^0x[0-9a-fA-F]*$/.test(value);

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

const typedDataV4Schema = z.object({
  domain: z.record(z.string(), z.unknown()),
  types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
  primaryType: z.string().min(1),
  message: z.record(z.string(), z.unknown()),
});

const parseTypedDataV4 = (value: unknown): EvmTypedDataV4 => {
  const raw = typeof value === 'string' ? parseJson(value) : value;
  try {
    const data = typedDataV4Schema.parse(raw);
    hashTypedDataV4(data);
    return data;
  } catch (error) {
    throw new CoreError({
      code: TX_INVALID_PARAMS,
      message: error instanceof z.ZodError ? 'Data must conform to EIP-712 schema. See https://git.io/fNtcx.' : 'Invalid method parameter(s).',
      cause: error,
    });
  }
};

export const parseSignMessageParameters = (params: unknown): EvmSignMessageParameters => {
  const list = parseRpcParamsArray(params);
  const { from, payload } = pickAddressAndPayload(list, 1);
  return { from, message: toSignableMessage(payload) };
};
export const parseSignTypedDataParameters = (params: unknown): EvmSignTypedDataParameters => {
  const list = parseRpcParamsArray(params);
  const { from, payload } = pickAddressAndPayload(list, 0);
  return { from, typedData: parseTypedDataV4(payload) };
};

const isHexQuantity = (value: string): value is Hex => /^0x[0-9a-fA-F]+$/.test(value);

const requireQuantity = (value: unknown, field: string): Hex => {
  if (typeof value === 'string') {
    const quantity = `0x${value.replace(/^0x/i, '')}`;
    if (isHexQuantity(quantity)) return quantity;
  }

  throw new CoreError({
    code: TX_INVALID_PARAMS,
    message: `Invalid transaction params: ${field} is not a valid hexadecimal string. got: (${String(value)})`,
  });
};

const optionalHexQuantity = (value: unknown, field: string): Hex | undefined => {
  if (value === undefined || value === null) return undefined;
  return requireQuantity(value, field);
};

const optionalHexBytes = (value: unknown, field: string): Hex | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string' && isHexBytes(value)) return value;
  throw new CoreError({
    code: TX_INVALID_PARAMS,
    message: `Invalid transaction params: ${field} is not a valid hexadecimal string. got: (${String(value)})`,
  });
};

const assertHexQuantityFitsNumber = (value: Hex, field: string): void => {
  const asBigInt = BigInt(value);
  if (asBigInt > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new CoreError({
      code: TX_INVALID_PARAMS,
      message: `${field} exceeds Number.MAX_SAFE_INTEGER.`,
    });
  }
};

const optionalEvmAddress = (value: unknown, field: string): Address | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string' && isEvmAddress(value, { strict: false })) return value;
  throw new CoreError({
    code: TX_INVALID_PARAMS,
    message: `Invalid "${field}" address.`,
  });
};

const accessListSchema = z.array(z.object({ address: z.string(), storageKeys: z.array(z.string()) }));
const transactionEnvelopeTypes = ['0x0', '0x1', '0x2', '0x4'];

const optionalAccessList = (value: unknown): EvmRpcTransactionRequest['accessList'] => {
  if (value === undefined || value === null) return undefined;
  try {
    return accessListify(accessListSchema.parse(value));
  } catch (error) {
    throw new CoreError({ code: TX_INVALID_PARAMS, message: 'Invalid method parameter(s).', cause: error });
  }
};

const validateTransactionFees = ({ type, gasPrice, maxFeePerGas, maxPriorityFeePerGas }: EvmRpcTransactionRequest): void => {
  const transactionType = type === undefined ? undefined : Number(type);
  const has1559Fees = maxFeePerGas !== undefined || maxPriorityFeePerGas !== undefined;
  let reason: string | undefined;

  if (transactionType === 2 && gasPrice !== undefined) {
    reason = `Invalid transaction envelope type: specified type "${type}" but included a gasPrice instead of maxFeePerGas and maxPriorityFeePerGas`;
  } else if (gasPrice !== undefined && has1559Fees) {
    const otherField = maxFeePerGas !== undefined ? 'maxFeePerGas' : 'maxPriorityFeePerGas';
    reason = `Invalid transaction params: specified gasPrice but also included ${otherField}, these cannot be mixed`;
  } else if ((transactionType === 0 || transactionType === 1) && has1559Fees) {
    const field = maxFeePerGas !== undefined ? 'maxFeePerGas' : 'maxPriorityFeePerGas';
    reason = `Invalid transaction envelope type: specified type "${type}" but including ${field} requires type: "0x2, 0x4"`;
  } else if (maxFeePerGas !== undefined && maxPriorityFeePerGas !== undefined && BigInt(maxPriorityFeePerGas) > BigInt(maxFeePerGas)) {
    reason = 'maxFeePerGas cannot be less than maxPriorityFeePerGas (The total must be the larger of the two)';
  }

  if (reason) {
    throw new CoreError({
      code: TX_INVALID_PARAMS,
      message: reason,
    });
  }
};

export const parseEvmRpcTransactionRequest = (params: unknown): EvmRpcTransactionRequest => {
  const list = parseRpcParamsArray(params);
  const first = list[0];

  if (!isPlainObject(first)) {
    throw new CoreError({
      code: TX_INVALID_PARAMS,
      message: 'Invalid method parameter(s).',
      context: { reason: 'Expected params[0] to be a transaction object.' },
    });
  }

  const tx = first as Record<string, unknown>;

  const from = optionalEvmAddress(tx.from, 'from');
  if (!from) {
    throw new CoreError({
      code: TX_INVALID_PARAMS,
      message: `Invalid "from" address ${String(tx.from)}: not a string.`,
    });
  }

  const to = tx.to === '' || tx.to === '0x' ? undefined : optionalEvmAddress(tx.to, 'to');
  const data = optionalHexBytes(tx.data, 'data');
  if (!to && (!data || data === '0x')) {
    throw new CoreError({
      code: TX_INVALID_PARAMS,
      message: 'Invalid "to" address: must be specified for transactions without contract deployment bytecode.',
    });
  }

  const nonce = optionalHexQuantity(tx.nonce, 'nonce');
  if (nonce) assertHexQuantityFitsNumber(nonce, 'nonce');

  const accessList = optionalAccessList(tx.accessList);
  const type = optionalHexQuantity(tx.type, 'type') ?? (accessList ? '0x1' : undefined);
  if (type === '0x4' || tx.authorizationList) {
    throw new CoreError({ code: TX_INVALID_PARAMS, message: 'External EIP-7702 transactions are not supported' });
  }
  if (type !== undefined && !transactionEnvelopeTypes.includes(type)) {
    throw new CoreError({
      code: TX_INVALID_PARAMS,
      message: `Invalid transaction envelope type: "${type}". Must be one of: ${transactionEnvelopeTypes.join(', ')}`,
    });
  }
  if (type === '0x0' && accessList) {
    throw new CoreError({ code: TX_INVALID_PARAMS, message: 'legacy transaction cannot have accessList' });
  }

  const request: EvmRpcTransactionRequest = {
    from,
    to,
    data,
    accessList,

    value: optionalHexQuantity(tx.value, 'value'),
    gas: optionalHexQuantity(tx.gas, 'gas'),
    gasPrice: optionalHexQuantity(tx.gasPrice, 'gasPrice'),
    maxFeePerGas: optionalHexQuantity(tx.maxFeePerGas, 'maxFeePerGas'),
    maxPriorityFeePerGas: optionalHexQuantity(tx.maxPriorityFeePerGas, 'maxPriorityFeePerGas'),

    nonce,
    type,
  };

  validateTransactionFees(request);
  return request;
};
