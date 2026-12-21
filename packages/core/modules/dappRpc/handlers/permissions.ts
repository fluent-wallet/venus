import type { SiteConnectionService } from '@core/services/connection/SiteConnectionService';
import { z } from 'zod';
import { parseRpcParams } from '../params';
import type { RpcRequestInfo } from '../types';

export function createRevokePermissionsHandler(connections: Pick<SiteConnectionService, 'disconnect'>, permissionName: string) {
  const revokeParamsSchema = z.tuple([z.strictObject({ [permissionName]: z.strictObject({}) })]);

  return async (params: unknown, { origin }: Pick<RpcRequestInfo, 'origin'>): Promise<null> => {
    parseRpcParams(params, revokeParamsSchema);
    await connections.disconnect(origin);
    return null;
  };
}
