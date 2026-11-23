import { assertNoParams } from '../params';
import type { ExternalRpcCall, ExternalRpcMethod } from '../types';

function getChainId({ target: { network }, params }: ExternalRpcCall): string {
  assertNoParams(params);
  return network.chainId;
}

export const ethereumChainMethods: readonly ExternalRpcMethod[] = [['eth_chainId', getChainId]];
