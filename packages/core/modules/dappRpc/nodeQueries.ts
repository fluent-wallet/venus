import { CHAIN_PROVIDER_NOT_FOUND, CoreError } from '@core/errors';
import type { INetwork } from '@core/services/network';
import type { IChainRegistry } from '@core/types';
import type { NetworkType } from '@core/utils/consts';
import { z } from 'zod';
import { parseRpcParams } from './params';
import type { RpcMethod } from './types';

const nodeQueryParamsSchema = z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]).optional();

export function createNodeQueryMethods<RequestInfo>(
  names: readonly string[],
  networkType: NetworkType,
  chainRegistry: Pick<IChainRegistry, 'get'>,
  getNetwork: (info: RequestInfo) => Promise<INetwork>,
): readonly RpcMethod<RequestInfo>[] {
  return names.map((method) => [
    method,
    async (params, info) => {
      const queryParams = parseRpcParams(params, nodeQueryParamsSchema);
      const network = await getNetwork(info);
      const chainProvider = network.networkType === networkType ? chainRegistry.get(network.chainId, networkType) : undefined;
      if (!network.endpoint || !chainProvider || chainProvider.networkId !== network.id) {
        throw new CoreError({ code: CHAIN_PROVIDER_NOT_FOUND, message: 'Network connection is unavailable.' });
      }
      return chainProvider.rpc.request(method, queryParams);
    },
  ]);
}
