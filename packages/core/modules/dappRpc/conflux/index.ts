import type { SiteConnectionService } from '@core/services/connection/SiteConnectionService';
import type { INetwork, NetworkService } from '@core/services/network';
import type { IChainRegistry } from '@core/types';
import { NetworkType } from '@core/utils/consts';
import { createAccountHandlers } from '../handlers/accounts';
import { createRevokePermissionsHandler } from '../handlers/permissions';
import { createSwitchChainHandler } from '../handlers/switchChain';
import { createMethodMap } from '../methodMap';
import { createNodeQueryMethods } from '../nodeQueries';
import { noParamsSchema, parseRpcParams } from '../params';
import type { RpcHandler, RpcRequestInfo } from '../types';
import { confluxQueries } from './queries';

export const confluxNetworkType = NetworkType.Conflux;

type Dependencies = {
  chainRegistry: Pick<IChainRegistry, 'get'>;
};

type BrowserDependencies = {
  connections: Pick<
    SiteConnectionService,
    'getProviderNetwork' | 'getProviderConnection' | 'hasChainPermission' | 'approveConnection' | 'selectNetwork' | 'disconnect'
  >;
  networks: Pick<NetworkService, 'getAvailableNetworkByChain'>;
};

export function createConfluxMethods<Info>(
  { chainRegistry }: Dependencies,
  getNetwork: (info: Info) => Promise<INetwork>,
): ReadonlyMap<string, RpcHandler<Info>> {
  async function getChainId(params: unknown, info: Info) {
    parseRpcParams(params, noParamsSchema);
    const { chainId } = await getNetwork(info);
    return chainId;
  }

  async function getNetId(params: unknown, info: Info) {
    parseRpcParams(params, noParamsSchema);
    const { netId } = await getNetwork(info);
    return String(netId);
  }

  return createMethodMap<Info>(
    [
      ['cfx_chainId', getChainId],
      ['wallet_chainId', getChainId],
      ['cfx_netVersion', getNetId],
      ['net_version', getNetId],
    ],
    createNodeQueryMethods(confluxQueries, confluxNetworkType, chainRegistry, getNetwork),
  );
}

export function createConfluxBrowserMethods({ connections, networks }: BrowserDependencies, shared: ReadonlyMap<string, RpcHandler<RpcRequestInfo>>) {
  const { getAccounts, requestAccounts } = createAccountHandlers(connections, confluxNetworkType, 'wallet_requestAccounts');
  return createMethodMap<RpcRequestInfo>(
    [...shared],
    [
      ['cfx_accounts', getAccounts],
      ['wallet_requestAccounts', requestAccounts],
      ['wallet_revokePermissions', createRevokePermissionsHandler(connections, 'cfx_accounts')],
      ['wallet_switchConfluxChain', createSwitchChainHandler(networks, connections, confluxNetworkType, 'wallet_switchConfluxChain')],
    ],
  );
}
