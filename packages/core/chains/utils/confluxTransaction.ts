import type { IChainRpc } from '@core/types';
import { MAX_EPOCH_NUMBER_OFFSET_IN_CORE } from '@core/utils/consts';

export async function getConfluxEpochHeight(rpc: IChainRpc): Promise<number> {
  const epoch = await rpc.request<string>('cfx_epochNumber', ['latest_state']);
  const height = Number(BigInt(epoch));
  if (!Number.isSafeInteger(height)) throw new Error('Invalid Conflux epochHeight.');
  return height;
}

export function isEpochHeightInRange(epochHeight: string, current: number): boolean {
  const distance = BigInt(current) - BigInt(epochHeight);
  return distance >= -MAX_EPOCH_NUMBER_OFFSET_IN_CORE && distance <= MAX_EPOCH_NUMBER_OFFSET_IN_CORE;
}
