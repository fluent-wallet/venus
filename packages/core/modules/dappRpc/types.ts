import type { IAccount, IAddress, INetwork } from '@core/services';
import type { SiteConnectionService } from '@core/services/connection/SiteConnectionService';
import type { NetworkService } from '@core/services/network';
import type { ApprovalRequest } from '../approvals';

export type SiteRpcDependencies = {
  connections: Pick<
    SiteConnectionService,
    'getProviderNetwork' | 'getProviderConnection' | 'hasChainPermission' | 'approveConnection' | 'selectNetwork' | 'approveNetworkSwitch' | 'disconnect'
  >;
  networks: Pick<NetworkService, 'getAvailableNetworkByChain'>;
};

export type RpcMetadata = { name: string; url: string; icons?: string[]; description?: string };
export type RpcAccount = { account: IAccount; address: IAddress; network: INetwork };
export type RpcRequestInfo = {
  origin: string;
  metadata: RpcMetadata;
};

export type RequestApproval = <TResult, TData = void>(approval: ApprovalRequest<TResult, TData>) => Promise<TResult>;

export type RpcHandler<RequestInfo> = (params: unknown, info: RequestInfo, requestApproval: RequestApproval) => unknown | Promise<unknown>;
export type RpcMethod<RequestInfo> = readonly [name: string, handler: RpcHandler<RequestInfo>];
