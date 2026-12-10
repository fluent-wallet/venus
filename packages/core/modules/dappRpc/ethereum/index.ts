import type { Logger } from '@core/runtime/types';
import type { AddressValidationService, SigningHistoryService, SigningService, TransactionService } from '@core/services';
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
import type { RpcAccount, RpcHandler, RpcMethod, RpcRequestInfo } from '../types';
import { ethereumQueries } from './queries';
import { createSignatureMethods } from './signatures';
import { createTransactionMethods } from './transactions';

export const ethereumNetworkType = NetworkType.Ethereum;

type Dependencies = {
  chainRegistry: Pick<IChainRegistry, 'get'>;
  signing: Pick<SigningService, 'signPersonalMessage' | 'signTypedDataV4'>;
  signingHistory: Pick<SigningHistoryService, 'add'>;
  transactions: Pick<TransactionService, 'sendDappTransaction' | 'isPendingTxsFull'>;
  addressValidation: Pick<AddressValidationService, 'isContractAddress'>;
  logger: Logger;
};

type BrowserDependencies = {
  connections: Pick<
    SiteConnectionService,
    'getProviderNetwork' | 'getProviderConnection' | 'hasChainPermission' | 'approveConnection' | 'selectNetwork' | 'disconnect'
  >;
  networks: Pick<NetworkService, 'getAvailableNetworkByChain'>;
};

function createEthereumQueries<Info>(chainRegistry: Pick<IChainRegistry, 'get'>, getNetwork: (info: Info) => Promise<INetwork>): readonly RpcMethod<Info>[] {
  async function getChainId(params: unknown, info: Info) {
    parseRpcParams(params, noParamsSchema);
    return (await getNetwork(info)).chainId;
  }

  return [['eth_chainId', getChainId], ...createNodeQueryMethods(ethereumQueries, ethereumNetworkType, chainRegistry, getNetwork)];
}

export function createEthereumMethods<Info extends RpcRequestInfo>(
  dependencies: Dependencies,
  getNetwork: (info: Info) => Promise<INetwork>,
  getAuthorizedAccount: (info: Info, requestedAddress: string) => Promise<RpcAccount>,
): ReadonlyMap<string, RpcHandler<Info>> {
  return createMethodMap<Info>(
    createEthereumQueries(dependencies.chainRegistry, getNetwork),
    createSignatureMethods({
      getAuthorizedAccount,
      signing: dependencies.signing,
      signingHistory: dependencies.signingHistory,
      logger: dependencies.logger,
    }),
    createTransactionMethods({
      getAuthorizedAccount,
      transactions: dependencies.transactions,
      addressValidation: dependencies.addressValidation,
    }),
  );
}

export function createEthereumBrowserMethods({ connections, networks }: BrowserDependencies, shared: ReadonlyMap<string, RpcHandler<RpcRequestInfo>>) {
  const { getAccounts, requestAccounts } = createAccountHandlers(connections, ethereumNetworkType, 'eth_requestAccounts');
  return createMethodMap<RpcRequestInfo>(
    [...shared],
    [
      ['eth_accounts', getAccounts],
      ['eth_requestAccounts', requestAccounts],
      ['wallet_revokePermissions', createRevokePermissionsHandler(connections, 'eth_accounts')],
      ['wallet_switchEthereumChain', createSwitchChainHandler(networks, connections, ethereumNetworkType, 'wallet_switchEthereumChain')],
    ],
  );
}
