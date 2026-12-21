import { CoreError, TX_INVALID_PARAMS } from '@core/errors';
import type { EvmRpcTransactionRequest, Hex } from '@core/types';
import { accessListify, isHexString } from 'ethers';
import { validate as isEvmAddress } from 'ox/Address';
import { z } from 'zod';

const address = z.string().refine((value) => isEvmAddress(value, { strict: false }));
const recipient = z.preprocess((value) => (value == null || value === '' || value === '0x' ? undefined : value), address.optional());

// Some DApps omit the hex prefix on quantities.
const quantity = z
  .string()
  .regex(/^(?:0x)?[0-9a-f]+$/i)
  .transform((value): Hex => `0x${value.replace(/^0x/i, '')}`);
const calldata = z.string().refine((value) => isHexString(value, true));
const chainIdSchema = z.string().regex(/^0x[0-9a-fA-F]+$/);
const accessList = z.array(z.object({ address: z.string(), storageKeys: z.array(z.string()) }));
const transactionEnvelopeTypes = ['0x0', '0x1', '0x2', '0x4'];

function optionalField<T extends z.ZodType>(schema: T) {
  return schema.nullish().transform((value) => value ?? undefined);
}

const optionalQuantity = optionalField(quantity);
const transactionSchema = z.object({
  chainId: chainIdSchema.optional(),
  from: address,
  to: recipient,
  data: optionalField(calldata),
  input: optionalField(calldata),
  nonce: optionalField(quantity.refine((value) => BigInt(value) <= BigInt(Number.MAX_SAFE_INTEGER))),
  accessList: optionalField(accessList),
  type: optionalField(quantity.refine((value) => transactionEnvelopeTypes.includes(value))),
  authorizationList: z.unknown().optional(),
  value: optionalQuantity,
  gas: optionalQuantity,
  gasLimit: optionalQuantity,
  gasPrice: optionalQuantity,
  maxFeePerGas: optionalQuantity,
  maxPriorityFeePerGas: optionalQuantity,
});

function transactionFieldError(field: PropertyKey | undefined, input: unknown): string {
  if (field === undefined) return 'Invalid parameters: expected the first parameter to be an object';
  if (field === 'chainId') return "Transaction data 'chainId' is not valid";
  if (input !== null && typeof input === 'object') return 'Invalid method parameter(s).';
  const value = String(input);
  switch (field) {
    case 'from':
      return typeof input === 'string' && input ? 'Invalid "from" address.' : `Invalid "from" address ${value}: not a string.`;
    case 'to':
      return 'Invalid "to" address.';
    case 'nonce':
      return "Transaction data 'nonce' is not valid";
    case 'type':
      return `Invalid transaction envelope type: "${value}". Must be one of: ${transactionEnvelopeTypes.join(', ')}`;
    case 'value':
      if (value.includes('-')) return `Invalid transaction value "${value}": not a positive number.`;
      if (value.includes('.')) return `Invalid transaction value "${value}": number must be in wei.`;
      return `Invalid transaction value ${value}: number must be a valid number.`;
    case 'gas':
    case 'gasLimit':
    case 'gasPrice':
    case 'maxFeePerGas':
    case 'maxPriorityFeePerGas':
      return `Invalid transaction params: ${field} is not a valid hexadecimal string. got: (${value})`;
    default:
      return 'Invalid method parameter(s).';
  }
}

const validateTransactionFees = ({ type, gasPrice, maxFeePerGas, maxPriorityFeePerGas }: EvmRpcTransactionRequest): void => {
  const has1559Fees = maxFeePerGas !== undefined || maxPriorityFeePerGas !== undefined;
  let reason: string | undefined;

  if (type === '0x2' && gasPrice !== undefined) {
    reason = `Invalid transaction envelope type: specified type "${type}" but included a gasPrice instead of maxFeePerGas and maxPriorityFeePerGas`;
  } else if (gasPrice !== undefined && has1559Fees) {
    const otherField = maxFeePerGas !== undefined ? 'maxFeePerGas' : 'maxPriorityFeePerGas';
    reason = `Invalid transaction params: specified gasPrice but also included ${otherField}, these cannot be mixed`;
  } else if ((type === '0x0' || type === '0x1') && has1559Fees) {
    reason = `Invalid transaction envelope type: specified type "${type}" but including maxFeePerGas and maxPriorityFeePerGas requires type: "0x2, 0x4"`;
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

export function parseTransactionParams(input: unknown): { transaction: EvmRpcTransactionRequest; chainId?: string } {
  const parsed = transactionSchema.safeParse(input, { error: (issue) => transactionFieldError(issue.path?.[0], issue.input) });
  if (!parsed.success) {
    throw new CoreError({ code: TX_INVALID_PARAMS, message: parsed.error.issues[0].message, cause: parsed.error });
  }

  const { chainId, authorizationList, input: callData, gasLimit, ...transaction } = parsed.data;
  if (callData !== undefined) {
    if (transaction.data !== undefined && transaction.data.toLowerCase() !== callData.toLowerCase()) {
      throw new CoreError({
        code: TX_INVALID_PARAMS,
        message: 'both "data" and "input" are set and not equal.',
      });
    }
    transaction.data ??= callData;
  }
  if (gasLimit !== undefined) transaction.gas ??= gasLimit;

  if (!transaction.to && (!transaction.data || transaction.data === '0x')) {
    throw new CoreError({
      code: TX_INVALID_PARAMS,
      message: 'Invalid "to" address: must be specified for transactions without contract deployment bytecode.',
    });
  }

  if (transaction.accessList) {
    try {
      transaction.accessList = accessListify(transaction.accessList);
    } catch (cause) {
      throw new CoreError({ code: TX_INVALID_PARAMS, message: 'Invalid method parameter(s).', cause });
    }
    transaction.type ??= '0x1';
  }

  const { type } = transaction;
  if (type === '0x4' || authorizationList) {
    throw new CoreError({ code: TX_INVALID_PARAMS, message: 'External EIP-7702 transactions are not supported' });
  }
  if (type === '0x0' && transaction.accessList) {
    throw new CoreError({ code: TX_INVALID_PARAMS, message: 'legacy transaction cannot have accessList' });
  }

  validateTransactionFees(transaction);
  return { transaction, chainId };
}
