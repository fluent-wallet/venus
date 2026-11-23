import { assertNoParams } from '../params';
import type { ExternalRpcCall, ExternalRpcMethod } from '../types';

function getChainId({ target: { network }, params }: ExternalRpcCall): string {
  assertNoParams(params);
  return network.chainId;
}

function getNetId({ target: { network }, params }: ExternalRpcCall): string {
  assertNoParams(params);
  return String(network.netId);
}

export const confluxChainMethods: readonly ExternalRpcMethod[] = [
  ['cfx_chainId', getChainId],
  ['wallet_chainId', getChainId],

  ['cfx_netVersion', getNetId],
  ['net_version', getNetId],
];
