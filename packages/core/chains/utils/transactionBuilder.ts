import { type Address, AssetType, type ChainType, type Hex } from '@core/types';
import * as OxHex from 'ox/Hex';
import * as OxValue from 'ox/Value';
import { getTokenTransferEncoder } from '../tokenTransfer';

export interface TransactionBuildInput {
  from: Address;
  to: Address;
  amount: string;
  assetType: AssetType;
  assetDecimals: number;
  chainId: string;
  contractAddress?: Address;
  nftTokenId?: string;
}

export interface TransferPayload {
  from: Address;
  to: Address;
  value: Hex;
  data: Hex;
  chainId: string;
}

export function buildTransactionPayload(input: TransactionBuildInput, networkType: ChainType): TransferPayload {
  const { from, to, amount, assetType, assetDecimals, chainId, contractAddress } = input;
  if (assetType === AssetType.Native) {
    return { from, to, chainId, value: OxHex.fromNumber(OxValue.from(amount, assetDecimals)), data: '0x' };
  }

  if (!contractAddress) throw new Error(`${assetType} transfer requires contractAddress`);
  return { from, to: contractAddress, chainId, value: '0x0', data: encodeTokenTransfer(input, networkType) };
}

function encodeTokenTransfer(input: TransactionBuildInput, networkType: ChainType): Hex {
  const { from, to, amount, assetType, assetDecimals, nftTokenId } = input;
  const encode = getTokenTransferEncoder(networkType);

  if (assetType === AssetType.ERC20) {
    return encode.transfer(to, OxValue.from(amount, assetDecimals));
  }

  if (!nftTokenId) throw new Error(`${assetType} transfer requires nftTokenId`);
  const tokenId = BigInt(nftTokenId);
  if (assetType === AssetType.ERC721) {
    return encode.transferFrom(from, to, tokenId);
  }

  if (assetType === AssetType.ERC1155) {
    return encode.safeTransferFrom(from, to, tokenId, OxValue.from(amount, 0));
  }

  throw new Error(`Unsupported asset type: ${assetType}`);
}
