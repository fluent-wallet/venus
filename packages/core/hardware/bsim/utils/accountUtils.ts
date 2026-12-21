import type { Hex } from '@core/types';
import type { PubkeyRecord } from 'react-native-bsim';
import { parseUncompressedPublicKey } from './hexUtils';

export interface BSIMPublicKey {
  coinType: number;
  index: number;
  algorithm: number;
  publicKey: Hex;
}

export function parsePublicKey({ coinType, index, alg, key }: PubkeyRecord): BSIMPublicKey {
  return { coinType, index, algorithm: alg, publicKey: parseUncompressedPublicKey(key) };
}
