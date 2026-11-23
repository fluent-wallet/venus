import { CHAIN_PROVIDER_NOT_FOUND, CoreError, EXTERNAL_RPC_METHOD_NOT_FOUND, EXTERNAL_RPC_QUERY_FAILED } from '@core/errors';
import type { INetwork } from '@core/services/network';
import type { IChainRegistry } from '@core/types';
import { NetworkType } from '@core/utils/consts';
import { confluxMethods } from './conflux';
import { ethereumMethods } from './ethereum';
import { assertRpcParams } from './params';
import type { ExternalRpcTarget } from './types';

const methods = {
  [NetworkType.Conflux]: confluxMethods,
  [NetworkType.Ethereum]: ethereumMethods,
};

export class ExternalRpcService {
  constructor(private readonly chainRegistry: Pick<IChainRegistry, 'get'>) {}

  supports(networkType: NetworkType, method: string): boolean {
    return methods[networkType].has(method);
  }

  async request(networkType: NetworkType, network: INetwork | null, method: string, params?: unknown): Promise<unknown> {
    const handler = methods[networkType].get(method);
    if (!handler) throw new CoreError({ code: EXTERNAL_RPC_METHOD_NOT_FOUND, message: 'Unsupported method.' });

    const target = this.resolveTarget(networkType, network);
    assertRpcParams(params);
    try {
      return await handler({ target, params });
    } catch (error) {
      if (error instanceof CoreError) throw error;
      throw new CoreError({ code: EXTERNAL_RPC_QUERY_FAILED, message: 'JSON-RPC query failed.', cause: error });
    }
  }

  private resolveTarget(networkType: NetworkType, network: INetwork | null): ExternalRpcTarget {
    const chainProvider = network?.networkType === networkType ? this.chainRegistry.get(network.chainId, networkType) : undefined;
    if (!network || !chainProvider || chainProvider.networkId !== network.id) {
      throw new CoreError({ code: CHAIN_PROVIDER_NOT_FOUND, message: 'Network connection is unavailable.' });
    }
    return { network, chainProvider };
  }
}
