import { z } from 'zod';

const documentIdentityFields = {
  origin: z.string(),
  documentId: z.string().min(1),
};

const documentOpenedMessageSchema = z.looseObject({
  type: z.literal('bim-wallet:document-opened'),
  ...documentIdentityFields,
});

const rpcRequestMessageSchema = z.looseObject({
  type: z.literal('bim-wallet:request'),
  ...documentIdentityFields,
  provider: z.enum(['ethereum', 'conflux']),
  // Keep enough identity to return an error even when the RPC body is invalid.
  request: z.looseObject({ id: z.number().refine(Number.isSafeInteger) }),
});

const browserMessageSchema = z.discriminatedUnion('type', [documentOpenedMessageSchema, rpcRequestMessageSchema]);

export const rpcRequestBodySchema = z.looseObject({
  jsonrpc: z.literal('2.0'),
  method: z.string().refine((method) => method.trim().length > 0),
  params: z.unknown().optional(),
});

export type DocumentOpenedMessage = z.infer<typeof documentOpenedMessageSchema>;
export type RpcRequestMessage = z.infer<typeof rpcRequestMessageSchema>;

export function parseBrowserMessage(value: unknown): z.infer<typeof browserMessageSchema> | undefined {
  const parsed = browserMessageSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
