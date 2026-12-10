import { CoreError, DAPP_ACCOUNT_UNAUTHORIZED, DAPP_NETWORK_NOT_FOUND } from '@core/errors';
import type { Logger } from '@core/runtime/types';
import type { AccountService, AddressValidationService, SigningHistoryService, SigningService, TransactionService } from '@core/services';
import type { SiteConnectionService } from '@core/services/connection/SiteConnectionService';
import type { NetworkService } from '@core/services/network';
import type { IChainRegistry } from '@core/types';
import type { NetworkType } from '@core/utils/consts';
import { confluxNetworkType, createConfluxBrowserMethods, createConfluxMethods } from './conflux';
import { createEthereumBrowserMethods, createEthereumMethods, ethereumNetworkType } from './ethereum';
import type { RpcRequestInfo } from './types';

type Dependencies = {
  connections: Pick<
    SiteConnectionService,
    'getProviderNetwork' | 'getProviderConnection' | 'hasChainPermission' | 'approveConnection' | 'selectNetwork' | 'disconnect'
  >;
  accounts: Pick<AccountService, 'getAccountById'>;
  networks: Pick<NetworkService, 'getAvailableNetworkByChain'>;
  chainRegistry: Pick<IChainRegistry, 'get'>;
  signing: Pick<SigningService, 'signPersonalMessage' | 'signTypedDataV4'>;
  transactions: Pick<TransactionService, 'sendDappTransaction' | 'isPendingTxsFull'>;
  signingHistory: Pick<SigningHistoryService, 'add'>;
  addressValidation: Pick<AddressValidationService, 'isContractAddress'>;
  logger: Logger;
};

export function createBrowserMethods(dependencies: Dependencies) {
  const { connections, accounts, networks, chainRegistry, signing, transactions, signingHistory, addressValidation, logger } = dependencies;

  async function getNetwork({ origin }: RpcRequestInfo, networkType: NetworkType) {
    const network = await connections.getProviderNetwork(origin, networkType);
    if (!network) throw new CoreError({ code: DAPP_NETWORK_NOT_FOUND, message: 'No network is configured for the site provider.' });
    return network;
  }

  async function getAuthorizedAccount({ origin }: RpcRequestInfo, networkType: NetworkType, requestedAddress: string) {
    const { address, network } = await connections.getProviderConnection(origin, networkType);
    if (!address || !network || address.address.toLowerCase() !== requestedAddress.toLowerCase()) {
      throw new CoreError({ code: DAPP_ACCOUNT_UNAUTHORIZED, message: 'The requested account is not authorized.' });
    }
    const account = await accounts.getAccountById(address.accountId);
    if (!account) throw new CoreError({ code: DAPP_ACCOUNT_UNAUTHORIZED, message: 'The authorized account is unavailable.' });
    return { account, address, network };
  }

  const ethereum = createEthereumMethods<RpcRequestInfo>(
    { chainRegistry, signing, transactions, signingHistory, addressValidation, logger },
    (info) => getNetwork(info, ethereumNetworkType),
    (info, requestedAddress) => getAuthorizedAccount(info, ethereumNetworkType, requestedAddress),
  );

  const conflux = createConfluxMethods<RpcRequestInfo>({ chainRegistry }, (info) => getNetwork(info, confluxNetworkType));

  return {
    ethereum: createEthereumBrowserMethods({ connections, networks }, ethereum),
    conflux: createConfluxBrowserMethods({ connections, networks }, conflux),
  };
}
