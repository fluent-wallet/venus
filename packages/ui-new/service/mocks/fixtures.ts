import { ASSET_SOURCE, AssetType, TX_EXECUTION_STATUS, TX_LIFECYCLE_STATUS } from '@core/types';
import { VaultSourceType, VaultType } from '@core/types/vault';
import { ChainType, NetworkType } from '@core/utils/consts';
import type { IAccount, IAddress, IAsset, INetwork, ITransaction, IVault, RecentlyAddress } from '../core';

export const mockAccount: IAccount = {
  id: 'acc_1',
  nickname: 'Main',
  balance: '0',
  formattedBalance: '0',
  isHardwareWallet: false,
  vaultType: VaultType.HierarchicalDeterministic,
  accountGroupId: 'group_1',
  index: 0,
  hidden: false,
  selected: true,
};

export const mockAddress: IAddress = {
  accountId: 'acc_1',
  addressId: 'addr_1',
  caip2ChainId: 'eip155:71',
  address: '0xabc',
};

export const mockAsset: IAsset = {
  name: 'test',
  contractAddress: '0x123',
  icon: '',
  source: ASSET_SOURCE.Custom,
  id: 'asset_1',
  symbol: 'CFX',
  decimals: 18,
  balance: '100',
  priceValue: '2',
  type: AssetType.ERC20,
  formattedBalance: '0',
  priceInUSDT: '0',
  networkId: '1',
  assetRuleId: '1',
};

export const mockNetwork: INetwork = {
  id: 'net_1',
  name: 'eSpace Testnet',
  endpoint: 'https://rpc.test',
  endpointsList: [],
  netId: 71,
  chainId: '0x47',
  caip2ChainId: 'eip155:71',
  gasBuffer: 1.1,
  networkType: NetworkType.Ethereum,
  chainType: ChainType.Testnet,
  icon: null,
  scanUrl: null,
  selected: true,
  builtin: true,
};

export const mockVault: IVault = {
  id: 'vault_1',
  type: VaultType.HierarchicalDeterministic,
  device: 'Device',
  hardwareDeviceId: null,
  isBackup: true,
  source: VaultSourceType.CREATE_BY_WALLET,
  isGroup: false,
  accountGroupId: 'group_1',
};

export const mockTransaction: ITransaction = {
  dapp: null,
  id: 'tx_1',
  hash: '0xhash',
  from: '0xaaa',
  to: '0xbbb',
  value: '1',
  state: {
    lifecycle: TX_LIFECYCLE_STATUS.Pending,
    execution: TX_EXECUTION_STATUS.Unknown,
  },
  timestamp: 1_700_000_000_000,
  networkId: 'net_1',
};

export const mockRecentlyAddress: RecentlyAddress = {
  addressValue: '0xccc',
  direction: 'inbound',
  isLocalAccount: true,
  lastUsedAt: 1_700_000_100_000,
};
