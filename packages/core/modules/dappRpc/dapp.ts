import type { DappInfo } from '@core/types';
import type { RpcRequestInfo } from './types';

export function getDappInfo({ origin, metadata }: RpcRequestInfo): DappInfo {
  return { origin, name: metadata.name || origin, icon: metadata.icons?.[0] ?? null };
}
