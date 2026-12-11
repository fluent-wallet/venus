import { APPROVAL_NOT_FOUND, CoreError } from '@core/errors';
import type { Logger } from '@core/runtime/types';
import type { AccountService, AddressValidationService, SigningHistoryService, SigningService, TransactionService } from '@core/services';
import type { SiteConnectionService } from '@core/services/connection/SiteConnectionService';
import type { INetwork, NetworkService } from '@core/services/network';
import type { IChainRegistry } from '@core/types';
import type { JsonRpcError } from '@core/types/rpc';
import type { NetworkType } from '@core/utils/consts';
import type { ProviderInitialState } from '@venus/providers/types';
import type { ApprovalService } from '../approvals';
import { createBrowserMethods } from './browserMethods';
import { toEip1193RpcError } from './browserRpcErrors';
import { confluxNetworkType } from './conflux';
import { createEthereumMethods, ethereumNetworkType } from './ethereum';
import { createEthereumApprovalHandler, type EthereumApprovalInput } from './ethereum/approvals';
import type { RpcAccount, RpcHandler, RpcRequestInfo } from './types';

export type DappRpcDependencies = {
  chainRegistry: Pick<IChainRegistry, 'get'>;
  connections: Pick<
    SiteConnectionService,
    'getProviderNetwork' | 'getProviderConnection' | 'hasChainPermission' | 'approveConnection' | 'selectNetwork' | 'disconnect'
  >;
  networks: Pick<NetworkService, 'getAvailableNetworkByChain'>;
  accounts: Pick<AccountService, 'getAccountById'>;
  approvals: ApprovalService;
  signing: Pick<SigningService, 'getSigner' | 'signPersonalMessage' | 'signTypedDataV4'>;
  transactions: Pick<TransactionService, 'sendDappTransaction' | 'isPendingTxsFull'>;
  signingHistory: Pick<SigningHistoryService, 'add'>;
  addressValidation: Pick<AddressValidationService, 'isContractAddress'>;
  logger: Logger;
};

type BrowserRpcProvider = {
  readonly networkType: NetworkType;
  readonly methods: ReadonlyMap<string, RpcHandler<RpcRequestInfo>>;
  readonly formatError: (error: unknown) => JsonRpcError;
};

export class DappRpcService {
  readonly browserProviders: Readonly<Record<keyof ProviderInitialState, BrowserRpcProvider>>;
  private readonly providers: Partial<
    Record<
      NetworkType,
      {
        createMethods: <Info extends RpcRequestInfo>(
          getNetwork: (info: Info) => Promise<INetwork>,
          getAuthorizedAccount: (info: Info, requestedAddress: string) => Promise<RpcAccount>,
        ) => ReadonlyMap<string, RpcHandler<Info>>;
        approve: (approvalId: string, data?: EthereumApprovalInput) => Promise<void>;
      }
    >
  >;

  constructor(dependencies: DappRpcDependencies) {
    const { chainRegistry, connections, networks, accounts, approvals, signing, transactions, signingHistory, addressValidation, logger } = dependencies;
    const browser = createBrowserMethods({ connections, accounts, networks, chainRegistry, signing, transactions, signingHistory, addressValidation, logger });
    this.browserProviders = {
      ethereum: { networkType: ethereumNetworkType, methods: browser.ethereum, formatError: toEip1193RpcError },
      conflux: { networkType: confluxNetworkType, methods: browser.conflux, formatError: toEip1193RpcError },
    };
    this.providers = {
      [ethereumNetworkType]: {
        createMethods: (getNetwork, getAuthorizedAccount) =>
          createEthereumMethods({ chainRegistry, signing, transactions, signingHistory, addressValidation, logger }, getNetwork, getAuthorizedAccount),
        approve: createEthereumApprovalHandler(approvals, signing),
      },
    };
  }

  createMethods<Info extends RpcRequestInfo>(
    networkType: NetworkType,
    getNetwork: (info: Info) => Promise<INetwork>,
    getAuthorizedAccount: (info: Info, requestedAddress: string) => Promise<RpcAccount>,
  ): ReadonlyMap<string, RpcHandler<Info>> {
    const provider = this.providers[networkType];
    if (!provider) throw new Error('External RPC methods are unavailable for this network type.');
    return provider.createMethods(getNetwork, getAuthorizedAccount);
  }

  async approveRequest({ approvalId, networkType, data }: { approvalId: string; networkType: NetworkType; data?: EthereumApprovalInput }): Promise<void> {
    const provider = this.providers[networkType];
    if (!provider) throw new CoreError({ code: APPROVAL_NOT_FOUND, message: 'The signing approval is unavailable.' });
    await provider.approve(approvalId, data);
  }
}
