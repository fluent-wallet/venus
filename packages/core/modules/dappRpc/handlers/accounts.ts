import { CoreError, DAPP_NETWORK_NOT_FOUND } from '@core/errors';
import type { SiteConnectionService } from '@core/services/connection/SiteConnectionService';
import type { NetworkType } from '@core/utils/consts';
import { z } from 'zod';
import { parseRpcParams } from '../params';
import type { RpcRequestInfo } from '../types';
import type { SiteRequestApproval } from './siteApproval';

export type WebsiteConnectionApproval = {
  provider: 'browser';
  type: 'connection';
  origin: string;
  caip2ChainId: string;
  accountId: string | null;
};

const accountParamsSchema = z.tuple([]).optional();
const accountChoiceSchema = z.looseObject({ accountId: z.string().min(1), addressId: z.string().min(1) });

export function createAccountHandlers(
  connections: Pick<SiteConnectionService, 'getProviderConnection' | 'approveConnection' | 'selectNetwork'>,
  networkType: NetworkType,
  method: string,
) {
  async function getAccounts(params: unknown, { origin }: Pick<RpcRequestInfo, 'origin'>): Promise<string[]> {
    parseRpcParams(params, accountParamsSchema);
    const state = await connections.getProviderConnection(origin, networkType);

    return state.address ? [state.address.address] : [];
  }

  async function requestAccounts(params: unknown, { origin }: Pick<RpcRequestInfo, 'origin'>, requestApproval: SiteRequestApproval): Promise<string[]> {
    parseRpcParams(params, accountParamsSchema);
    const state = await connections.getProviderConnection(origin, networkType);

    if (state.address) {
      await connections.selectNetwork({ origin, caip2ChainId: state.address.caip2ChainId });
      return [state.address.address];
    }
    if (!state.network) throw new CoreError({ code: DAPP_NETWORK_NOT_FOUND, message: 'No network is configured for the site provider.' });
    if (!state.network.endpoint) throw new Error('The site network has no RPC endpoint.');

    const { caip2ChainId } = state.network;
    return requestApproval({
      key: method,
      request: { provider: 'browser', type: 'connection', origin, caip2ChainId, accountId: state.accountId } satisfies WebsiteConnectionApproval,
      requiredNetwork: { networkType, caip2ChainId },
      onApprove: async (data) => {
        const choice = accountChoiceSchema.safeParse(data);
        if (!choice.success) throw new Error('An approved account and address are required.');

        const { accountId, addressId } = choice.data;
        const address = await connections.approveConnection({ origin, caip2ChainId, accountId, addressId });
        return [address.address];
      },
    });
  }

  return { getAccounts, requestAccounts };
}
