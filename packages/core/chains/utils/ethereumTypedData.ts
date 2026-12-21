import type { EvmTypedDataV4, Hex } from '@core/types';
import { arrayRegex, bytesRegex, integerRegex } from 'ox/Solidity';
import { getSignPayload } from 'ox/TypedData';
import { z } from 'zod';

const typedDataFields = z
  .array(z.object({ name: z.string(), type: z.string() }))
  .refine((fields) => new Set(fields.map((field) => field.name)).size === fields.length);

const typedDataV4Schema = z.object({
  domain: z.record(z.string(), z.unknown()),
  types: z.record(z.string(), typedDataFields),
  primaryType: z.string().min(1),
  message: z.record(z.string(), z.unknown()),
});

export function parseTypedDataV4(value: unknown) {
  const typedData = typedDataV4Schema.parse(value);
  return { typedData, message: readTypedDataMessage(typedData) };
}

// Build a separate message in declaration order. Ox encodes only the declared fields.
function readTypedDataMessage({ primaryType, types, message }: EvmTypedDataV4): Record<string, unknown> | undefined {
  if (primaryType === 'EIP712Domain') return undefined;

  function readStruct(type: string, value: unknown): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`Expected a ${type} object.`);
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      types[type].map(({ name, type: fieldType }) => {
        if (!Object.hasOwn(record, name)) throw new TypeError(`Missing field ${type}.${name}.`);
        return [name, readValue(fieldType, record[name])];
      }),
    );
  }

  function readValue(type: string, value: unknown): unknown {
    if (Object.hasOwn(types, type)) return readStruct(type, value);

    const array = arrayRegex.exec(type);
    if (array) {
      const [, itemType, length] = array;
      if (!Array.isArray(value) || (length !== '' && value.length !== Number(length))) throw new TypeError(`Expected a ${type} array.`);
      return value.map((item) => readValue(itemType, item));
    }

    // Check JSON value types before Ox can coerce them during encoding.
    if (type === 'bool' && typeof value === 'boolean') return value;
    if (integerRegex.test(type) && (typeof value === 'number' || typeof value === 'string')) return value;
    if ((type === 'string' || type === 'address' || bytesRegex.test(type)) && typeof value === 'string') return value;
    throw new TypeError(`Expected a ${type} value.`);
  }

  return readStruct(primaryType, message);
}

export function hashTypedDataV4(data: EvmTypedDataV4): Hex {
  // Match MetaMask's empty domain definition when the request omits it.
  const types: EvmTypedDataV4['types'] = { EIP712Domain: [], ...data.types };
  return getSignPayload({ ...data, types });
}
