import { CoreError, DAPP_NETWORK_NOT_FOUND } from '@core/errors';
import type { SiteConnectionApproval, SiteConnectionService } from '@core/services/connection/SiteConnectionService';
import type { NetworkType } from '@core/utils/consts';
import { z } from 'zod';
import { parseRpcParams } from '../params';
import type { RequestApproval, RpcRequestInfo } from '../types';
import type { RequestSitePermission } from './siteApproval';

const accountParamsSchema = z.tuple([]).optional();

export function createAccountHandlers(
  connections: Pick<SiteConnectionService, 'getProviderConnection' | 'approveConnection' | 'selectNetwork'>,
  networkType: NetworkType,
  requestPermission: RequestSitePermission,
) {
  async function getAccounts(params: unknown, { origin }: Pick<RpcRequestInfo, 'origin'>): Promise<string[]> {
    parseRpcParams(params, accountParamsSchema);
    const state = await connections.getProviderConnection(origin, networkType);

    return state.address ? [state.address.address] : [];
  }

  async function requestAccounts(params: unknown, { origin }: Pick<RpcRequestInfo, 'origin'>, requestApproval: RequestApproval): Promise<string[]> {
    parseRpcParams(params, accountParamsSchema);
    const state = await connections.getProviderConnection(origin, networkType);

    if (state.address) {
      await connections.selectNetwork({ origin, caip2ChainId: state.address.caip2ChainId });
      return [state.address.address];
    }
    if (!state.network) throw new CoreError({ code: DAPP_NETWORK_NOT_FOUND, message: 'No network is configured for the site provider.' });
    if (!state.network.endpoint) throw new Error('The site network has no RPC endpoint.');

    const { caip2ChainId } = state.network;
    return requestPermission(requestApproval, {
      request: { provider: 'browser', type: 'connection', origin, caip2ChainId },
      onApprove: async (approval: SiteConnectionApproval) => {
        const address = await connections.approveConnection({ ...approval, origin, networkType });
        return [address.address];
      },
    });
  }

  return { getAccounts, requestAccounts };
}
