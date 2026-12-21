import { type ChainType, NetworkType } from '@core/types';
import * as conflux from './conflux/tokenTransfer';
import * as ethereum from './ethereum/tokenTransfer';

export type TransferMethod = 'transfer' | 'transferFrom' | 'safeTransferFrom';
export type TokenTransfer = { from?: string; to: string; value: string; tokenId?: string };

export function getTokenTransferEncoder(networkType: ChainType) {
  return networkType === NetworkType.Conflux ? conflux.encode : ethereum.encode;
}

export function decodeTokenTransfer(network: { networkType: ChainType; netId: number }, method: TransferMethod, data: string): TokenTransfer {
  return network.networkType === NetworkType.Conflux ? conflux.decodeTokenTransfer(method, data, network.netId) : ethereum.decodeTokenTransfer(method, data);
}
