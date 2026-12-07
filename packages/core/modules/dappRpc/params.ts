import { z } from 'zod';
import { invalidParamsError, RpcRequestError } from './errors';

export const noParamsSchema = z.union([z.tuple([]), z.strictObject({})]).optional();

export function parseRpcParams<Schema extends z.ZodType>(value: unknown, schema: Schema, message = invalidParamsError.message): z.output<Schema> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new RpcRequestError({ code: invalidParamsError.code, message });
  return parsed.data;
}
