import ERC721 from '@core/contracts/ABI/ERC721';
import ERC777 from '@core/contracts/ABI/ERC777';
import ERC1155 from '@core/contracts/ABI/ERC1155';
import type { Hex } from '@core/types';
import type { Address } from 'cive';
import { decodeFunctionData, encodeFunctionData, getAbiItem } from 'cive/utils';
import type { TokenTransfer, TransferMethod } from '../tokenTransfer';

const transferAbi = [
  getAbiItem({ abi: ERC777, name: 'transfer' }),
  getAbiItem({ abi: ERC721, name: 'transferFrom' }),
  getAbiItem({ abi: ERC1155, name: 'safeTransferFrom' }),
] as const;

export const encode = {
  transfer(to: string, amount: bigint) {
    return encodeFunctionData({ abi: transferAbi, functionName: 'transfer', args: [to as Address, amount] });
  },
  transferFrom(from: string, to: string, tokenId: bigint) {
    return encodeFunctionData({ abi: transferAbi, functionName: 'transferFrom', args: [from as Address, to as Address, tokenId] });
  },
  safeTransferFrom(from: string, to: string, tokenId: bigint, amount: bigint) {
    return encodeFunctionData({ abi: transferAbi, functionName: 'safeTransferFrom', args: [from as Address, to as Address, tokenId, amount, '0x'] });
  },
};

export function decodeTokenTransfer(method: TransferMethod, data: string, netId: number): TokenTransfer {
  const call = decodeFunctionData({ abi: transferAbi, data: data as Hex, networkId: netId });
  if (call.functionName !== method) throw new Error(`Expected ${method}, got ${call.functionName}`);

  if (call.functionName === 'transfer') {
    const [to, amount] = call.args;
    return { to, value: amount.toString() };
  }

  const [from, to, tokenId] = call.args;
  const value = call.functionName === 'transferFrom' ? '1' : call.args[3].toString();
  return { from, to, tokenId: tokenId.toString(), value };
}
