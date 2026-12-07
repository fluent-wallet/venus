import { CORE_IDENTIFIERS } from '@core/di';
import type { ApprovalService } from '@core/modules/approvals';
import { AssetsSyncService } from '@core/modules/assetsSync';
import type { AuthService } from '@core/modules/auth';
import { DappProviderService } from '@core/modules/dappProvider/DappProviderService';
import { DappRpcService } from '@core/modules/dappRpc/DappRpcService';
import type { CoreEventMap } from '@core/modules/eventBus';
import { WalletConnectService } from '@core/modules/walletConnect';
import type { RuntimeConfig } from '@core/runtime/types';
import {
  AccountGroupService,
  type AccountPreview,
  AccountService,
  AddressService,
  AddressValidationService,
  AssetService,
  type BrowserHistoryItem,
  BrowserHistoryService,
  type BrowserTab,
  BrowserTabsService,
  type BrowserTabsState,
  type IAccount,
  type IAccountGroup,
  type IActivityTransaction,
  type IAddress,
  type IAsset,
  type INetwork,
  type INftCollection,
  type INftItem,
  type INftItemsPage,
  type ITransaction,
  type ITransactionDetail,
  type IVault,
  KeyValueStorageService,
  NetworkService,
  NftService,
  type RecentlyAddress,
  SigningHistoryService,
  SigningService,
  TransactionService,
  UiPreferencesService,
  VaultService,
  WalletMaintenanceService,
} from '@core/services';
import { SiteConnectionService, type SiteProviderConnection } from '@core/services/connection/SiteConnectionService';
import { HardwareWalletService } from '@core/services/hardware/HardwareWalletService';
import { QueryClient } from '@tanstack/react-query';
import type { Container } from 'inversify';

let uiServiceContainer: Container | null = null;
let uiQueryClient: QueryClient | null = null;

export type { AccountPreview, IAccount, IAddress, INetwork, IAsset, ITransaction, IVault, RecentlyAddress };
export type { IAccountGroup };
export type { INftCollection, INftItem, INftItemsPage };
export type { IActivityTransaction, ITransactionDetail };
export type { BrowserHistoryItem };
export type { BrowserTab, BrowserTabsState };
export type { SiteProviderConnection };
export { VaultSourceType, VaultType } from '@core/types/vault';

export function setUiServiceContainer(container: Container) {
  uiServiceContainer = container;
}

export function setUiQueryClient(client: QueryClient) {
  uiQueryClient = client;
}

function getContainer(): Container {
  if (!uiServiceContainer) {
    throw new Error('UI runtime container is not initialized. RootProvider must call setUiServiceContainer() before rendering App.');
  }

  return uiServiceContainer;
}

const defaultQueryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false } },
});

export function getQueryClient(): QueryClient {
  return uiQueryClient ?? defaultQueryClient;
}

export function getAccountService(): AccountService {
  return getContainer().get(AccountService);
}

export function getAddressService(): AddressService {
  return getContainer().get(AddressService);
}

export function getAccountGroupService(): AccountGroupService {
  return getContainer().get(AccountGroupService);
}

export function getAddressValidationService(): AddressValidationService {
  return getContainer().get(AddressValidationService);
}

export function getNetworkService(): NetworkService {
  return getContainer().get(NetworkService);
}

export function getAssetService(): AssetService {
  return getContainer().get(AssetService);
}

export function getNftService(): NftService {
  return getContainer().get(NftService);
}

export function getTransactionService(): TransactionService {
  return getContainer().get(TransactionService);
}

export function getAssetsSyncService(): AssetsSyncService {
  return getContainer().get(AssetsSyncService);
}

export function getVaultService(): VaultService {
  return getContainer().get(VaultService);
}

export function getHardwareWalletService(): HardwareWalletService {
  return getContainer().get(HardwareWalletService);
}

export function getSigningHistoryService(): SigningHistoryService {
  return getContainer().get(SigningHistoryService);
}

export function getSigningService(): SigningService {
  return getContainer().get(SigningService);
}

export function getAuthService(): AuthService {
  return getContainer().get<AuthService>(CORE_IDENTIFIERS.AUTH);
}

export function getApprovalService(): ApprovalService {
  return getContainer().get<ApprovalService>(CORE_IDENTIFIERS.APPROVALS);
}

export function getDappRpcService(): DappRpcService {
  return getContainer().get(DappRpcService);
}

export function getWalletConnectService(): WalletConnectService {
  return getContainer().get(WalletConnectService);
}

export function getDappProviderService(): DappProviderService {
  return getContainer().get(DappProviderService);
}

export function getSiteConnectionService(): SiteConnectionService {
  return getContainer().get(SiteConnectionService);
}

export function getRuntimeConfig(): RuntimeConfig {
  return getContainer().get<RuntimeConfig>(CORE_IDENTIFIERS.CONFIG);
}

export function getRuntimeEventBus(): import('@core/modules/eventBus').EventBus<CoreEventMap> {
  return getContainer().get<import('@core/modules/eventBus').EventBus<CoreEventMap>>(CORE_IDENTIFIERS.EVENT_BUS);
}

export function getEventBus(): import('@core/modules/eventBus').EventBus<CoreEventMap> {
  return getRuntimeEventBus();
}

export function getKeyValueStorageService(): KeyValueStorageService {
  return getContainer().get(KeyValueStorageService);
}

export function getBrowserHistoryService(): BrowserHistoryService {
  return getContainer().get(BrowserHistoryService);
}

export function getBrowserTabsService(): BrowserTabsService {
  return getContainer().get(BrowserTabsService);
}

export function getUiPreferencesService(): UiPreferencesService {
  return getContainer().get(UiPreferencesService);
}

export function getWalletMaintenanceService(): WalletMaintenanceService {
  return getContainer().get(WalletMaintenanceService);
}
