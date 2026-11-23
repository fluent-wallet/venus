import type { INetwork } from '@core/services/network';
import type { AnyChainProvider } from '@core/types';

export type ExternalRpcTarget = {
  network: INetwork;
  chainProvider: AnyChainProvider;
};

export type ExternalRpcCall = {
  target: ExternalRpcTarget;
  params?: object;
};

export type ExternalRpcHandler = (call: ExternalRpcCall) => unknown | Promise<unknown>;

export type ExternalRpcMethod = readonly [name: string, handler: ExternalRpcHandler];
