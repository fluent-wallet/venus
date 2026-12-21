import { CoreError, DAPP_NETWORK_NOT_FOUND } from '@core/errors';
import type { SiteConnectionApproval, SiteConnectionService } from '@core/services/connection/SiteConnectionService';
import type { NetworkType } from '@core/utils/consts';
import { z } from 'zod';
import { parseRpcParams } from '../params';
import type { RequestApproval, RpcRequestInfo } from '../types';
import type { RequestSitePermission } from './siteApproval';

const accountParamsSchema = z.tuple([]).optional();

export function createAccountHandlers(
  connections: Pick<SiteConnectionService, 'getProviderConnection' | 'approveConnection'>,
  networkType: NetworkType,
  requestPermission: RequestSitePermission,
) {
  async function getAccounts(params: unknown, { origin }: Pick<RpcRequestInfo, 'origin'>): Promise<string[]> {
    parseRpcParams(params, accountParamsSchema);
    const { address } = await connections.getProviderConnection(origin, networkType);

    return address ? [address.address] : [];
  }

  async function requestAccounts(params: unknown, { origin }: Pick<RpcRequestInfo, 'origin'>, requestApproval: RequestApproval): Promise<string[]> {
    parseRpcParams(params, accountParamsSchema);
    const { address, network } = await connections.getProviderConnection(origin, networkType);

    if (address) return [address.address];
    if (!network) throw new CoreError({ code: DAPP_NETWORK_NOT_FOUND, message: 'No network is configured for the site provider.' });
    if (!network.endpoint) throw new Error('The site network has no RPC endpoint.');

    return requestPermission(requestApproval, {
      request: { provider: 'browser', type: 'connection', origin, caip2ChainId: network.caip2ChainId },
      onApprove: async (approval: SiteConnectionApproval) => {
        const approved = await connections.approveConnection({ ...approval, origin, networkType });
        return [approved.address];
      },
    });
  }

  return { getAccounts, requestAccounts };
}
