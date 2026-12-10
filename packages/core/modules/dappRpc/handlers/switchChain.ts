import { CoreError, SWITCH_CHAIN_NOT_FOUND } from '@core/errors';
import type { SiteConnectionService } from '@core/services/connection/SiteConnectionService';
import type { NetworkService } from '@core/services/network';
import type { NetworkType } from '@core/utils/consts';
import { z } from 'zod';
import { parseRpcParams } from '../params';
import type { RpcRequestInfo } from '../types';
import type { SiteRequestApproval } from './siteApproval';

export type WebsiteNetworkSwitchApproval = {
  provider: 'browser';
  type: 'network-switch';
  origin: string;
  caip2ChainId: string;
};

const switchChainParamsSchema = z.tuple([z.strictObject({ chainId: z.string() })]);
const chainIdSchema = z.string().regex(/^0x[1-9a-f][0-9a-f]*$/);
const safeChainIdSchema = z.string().refine((chainId) => BigInt(chainId) <= BigInt(Number.MAX_SAFE_INTEGER));

function getRequestedChainId(params: unknown): string {
  const [{ chainId }] = parseRpcParams(params, switchChainParamsSchema);
  const lowercasedChainId = parseRpcParams(
    chainId.toLowerCase(),
    chainIdSchema,
    `Expected 0x-prefixed, unpadded, non-zero hexadecimal string 'chainId'. Received:\n${chainId}`,
  );

  // Validate the syntax before converting the value to BigInt.
  return parseRpcParams(
    lowercasedChainId,
    safeChainIdSchema,
    `Invalid chain ID "${lowercasedChainId}": numerical value greater than max safe value. Received:\n${chainId}`,
  );
}

export function createSwitchChainHandler(
  networks: Pick<NetworkService, 'getAvailableNetworkByChain'>,
  connections: Pick<SiteConnectionService, 'getProviderNetwork' | 'hasChainPermission' | 'selectNetwork'>,
  networkType: NetworkType,
  method: string,
) {
  return async (params: unknown, { origin }: Pick<RpcRequestInfo, 'origin'>, requestApproval: SiteRequestApproval): Promise<null> => {
    const chainId = getRequestedChainId(params);
    const network = await networks.getAvailableNetworkByChain(networkType, chainId);
    if (!network) throw new CoreError({ code: SWITCH_CHAIN_NOT_FOUND, message: `Unrecognized chain ID "${chainId}".` });
    if (!network.endpoint) throw new Error('The requested network has no RPC endpoint.');

    const current = await connections.getProviderNetwork(origin, networkType);
    if (current?.caip2ChainId === network.caip2ChainId) return null;

    const allowed = await connections.hasChainPermission(origin, network.caip2ChainId);
    if (allowed) {
      await connections.selectNetwork({ origin, caip2ChainId: network.caip2ChainId });
      return null;
    }

    return requestApproval({
      key: `${method}:${network.caip2ChainId}`,
      request: { provider: 'browser', type: 'network-switch', origin, caip2ChainId: network.caip2ChainId } satisfies WebsiteNetworkSwitchApproval,
      onApprove: async () => {
        await connections.selectNetwork({ origin, caip2ChainId: network.caip2ChainId });
        return null;
      },
    });
  };
}
