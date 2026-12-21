import { CoreError, SWITCH_CHAIN_NOT_FOUND } from '@core/errors';
import type { SiteConnectionApproval, SiteConnectionService } from '@core/services/connection/SiteConnectionService';
import type { NetworkService } from '@core/services/network';
import type { NetworkType } from '@core/utils/consts';
import { z } from 'zod';
import { parseRpcParams } from '../params';
import type { RequestApproval, RpcRequestInfo } from '../types';
import type { RequestSitePermission } from './siteApproval';

type SwitchChainConnections = Pick<
  SiteConnectionService,
  'getProviderConnection' | 'hasChainPermission' | 'selectNetwork' | 'approveNetworkSwitch' | 'approveConnection'
>;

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
  connections: SwitchChainConnections,
  requestPermission: RequestSitePermission,
  { networkType, connectOnSwitch }: { networkType: NetworkType; connectOnSwitch?: true },
) {
  function connectToRequestedChain(origin: string, caip2ChainId: string, requestApproval: RequestApproval) {
    return requestPermission(requestApproval, {
      request: { provider: 'browser', type: 'connection', origin, caip2ChainId, networkLocked: true },
      onApprove: ({ accounts, selectedAddressId }: SiteConnectionApproval) =>
        connections.approveConnection({
          origin,
          networkType,
          accounts,
          selectedAddressId,
          caip2ChainIds: [caip2ChainId],
          selectedCaip2ChainId: caip2ChainId,
        }),
    });
  }

  return async function switchChain(params: unknown, { origin }: Pick<RpcRequestInfo, 'origin'>, requestApproval: RequestApproval): Promise<null> {
    const chainId = getRequestedChainId(params);
    const target = await networks.getAvailableNetworkByChain(networkType, chainId);
    if (!target) throw new CoreError({ code: SWITCH_CHAIN_NOT_FOUND, message: `Unrecognized chain ID "${chainId}".` });
    if (!target.endpoint) throw new Error('The requested network has no RPC endpoint.');

    const { caip2ChainId } = target;
    const current = await connections.getProviderConnection(origin, networkType);

    // A disconnected provider can already be on the requested default chain.
    if (connectOnSwitch && !current.address) {
      await connectToRequestedChain(origin, caip2ChainId, requestApproval);
      return null;
    }

    if (current.network?.caip2ChainId === caip2ChainId) return null;

    const selection = { origin, caip2ChainId };
    if (await connections.hasChainPermission(origin, caip2ChainId)) {
      await connections.selectNetwork(selection);
    } else {
      const currentAddress = connectOnSwitch ? current.address : null;
      await requestPermission(requestApproval, {
        request: { provider: 'browser', type: 'network-switch', ...selection, currentAddress },
        onApprove: () => connections.approveNetworkSwitch(selection),
      });
    }

    return null;
  };
}
