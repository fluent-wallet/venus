import { iface721, iface777, iface1155 } from '@core/contracts';
import type { Hex } from '@core/types';
import type { TokenTransfer, TransferMethod } from '../tokenTransfer';

export const encode = {
  transfer(to: string, amount: bigint) {
    return iface777.encodeFunctionData('transfer', [to, amount]) as Hex;
  },
  transferFrom(from: string, to: string, tokenId: bigint) {
    return iface721.encodeFunctionData('transferFrom', [from, to, tokenId]) as Hex;
  },
  safeTransferFrom(from: string, to: string, tokenId: bigint, amount: bigint) {
    return iface1155.encodeFunctionData('safeTransferFrom', [from, to, tokenId, amount, '0x']) as Hex;
  },
};

export function decodeTokenTransfer(method: TransferMethod, data: string): TokenTransfer {
  switch (method) {
    case 'transfer': {
      const [to, amount] = iface777.decodeFunctionData(method, data);
      return { to, value: amount.toString() };
    }
    case 'transferFrom': {
      const [from, to, tokenId] = iface721.decodeFunctionData(method, data);
      return { from, to, tokenId: tokenId.toString(), value: '1' };
    }
    case 'safeTransferFrom': {
      const [from, to, tokenId, amount] = iface1155.decodeFunctionData(method, data);
      return { from, to, tokenId: tokenId.toString(), value: amount.toString() };
    }
  }
}
