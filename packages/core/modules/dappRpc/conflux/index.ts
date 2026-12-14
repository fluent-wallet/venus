import type { INetwork } from '@core/services/network';
import type { IChainRegistry } from '@core/types';
import { NetworkType } from '@core/utils/consts';
import { createAccountHandlers } from '../handlers/accounts';
import { createRevokePermissionsHandler } from '../handlers/permissions';
import { createSitePermissionRequest } from '../handlers/siteApproval';
import { createSwitchChainHandler } from '../handlers/switchChain';
import { createMethodMap } from '../methodMap';
import { createNodeQueryMethods } from '../nodeQueries';
import { noParamsSchema, parseRpcParams } from '../params';
import type { RpcHandler, RpcRequestInfo, SiteRpcDependencies } from '../types';
import { confluxQueries } from './queries';

export const confluxNetworkType = NetworkType.Conflux;

type Dependencies = {
  chainRegistry: Pick<IChainRegistry, 'get'>;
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

export function createConfluxBrowserMethods({ connections, networks }: SiteRpcDependencies, shared: ReadonlyMap<string, RpcHandler<RpcRequestInfo>>) {
  const requestPermission = createSitePermissionRequest();
  const { getAccounts, requestAccounts } = createAccountHandlers(connections, confluxNetworkType, requestPermission);
  const switchChain = createSwitchChainHandler(networks, connections, requestPermission, { networkType: confluxNetworkType });

  return createMethodMap<RpcRequestInfo>(
    [...shared],
    [
      ['cfx_accounts', getAccounts],
      ['wallet_requestAccounts', requestAccounts],
      ['wallet_revokePermissions', createRevokePermissionsHandler(connections, 'cfx_accounts')],
      ['wallet_switchConfluxChain', switchChain],
    ],
  );
}
