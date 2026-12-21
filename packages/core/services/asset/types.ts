import type { AssetSource, AssetTypeValue } from '@core/types';

export interface IAsset {
  /** Discovered assets have no ID until saved locally. */
  id: string | null;
  name: string | null;
  symbol: string | null;
  type: AssetTypeValue;
  contractAddress: string | null;
  decimals: number | null;
  icon: string | null;
  source: AssetSource | null;
  balance: string;
  formattedBalance: string;
  priceInUSDT: string | null;
  priceValue: string | null;
  networkId: string;
  assetRuleId: string;
}

export type AssetMetadata = Pick<IAsset, 'type' | 'contractAddress' | 'name' | 'symbol' | 'decimals' | 'icon' | 'priceInUSDT'>;

export interface AddCustomTokenInput {
  addressId: string;
  contractAddress: string;
  name?: string;
  symbol?: string;
  decimals?: number;
  icon?: string;
}

export type Erc20TokenInfo = {
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  /**
   * ERC20 `balanceOf` result in base units (decimal string).
   */
  balance: string;
};

export type ContractAssetInspection = {
  assetType: AssetTypeValue | null;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  balance: string | null;
};
