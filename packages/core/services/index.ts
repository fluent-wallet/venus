export * from './account';
export * from './accountGroup';
export * from './address';
export * from './asset';
export * from './network';
export * from './nft';
export * from './signing';
export { SigningHistoryService } from './signing/SigningHistoryService';
export * from './storage';
export * from './transaction';
export * from './vault';

import { ChainRegistry } from '@core/chains';
import { EndpointManager } from '@core/chains/EndpointManager';
import { HardwareWalletRegistry } from '@core/hardware/HardwareWalletRegistry';
import type { Container } from 'inversify';
import { AccountService } from './account';
import { AccountGroupService } from './accountGroup';
import { AddressService } from './address/AddressService';
import { AddressValidationService } from './address/AddressValidationService';
import { AssetDiscoveryRegistry, AssetService } from './asset';
import { ESpaceAssetDiscoveryProvider } from './asset/discovery/providers/ESpaceAssetDiscoveryProvider';
import { ChainStatusService } from './chain/ChainStatusService';
import { AccountPermissionService } from './connection/AccountPermissionService';
import { SiteConnectionService } from './connection/SiteConnectionService';
import { HardwareWalletService } from './hardware/HardwareWalletService';
import { NetworkService } from './network';
import { NftService } from './nft/NftService';
import { SigningService } from './signing';
import { SigningHistoryService } from './signing/SigningHistoryService';
import { BrowserHistoryService } from './storage/BrowserHistoryService';
import { BrowserTabsService } from './storage/BrowserTabsService';
import { KeyValueStorageService } from './storage/KeyValueStorageService';
import { UiPreferencesService } from './storage/UiPreferencesService';
import { WalletMaintenanceService } from './storage/WalletMaintenanceService';
import { TransactionService } from './transaction';
import { VaultService } from './vault';

export { AddressValidationService } from './address/AddressValidationService';
export { ChainStatusService } from './chain/ChainStatusService';

export { HardwareWalletService } from './hardware/HardwareWalletService';

export function registerServices(target: Container): void {
  target.bind(ChainRegistry).toSelf().inSingletonScope();
  target.bind(EndpointManager).toSelf().inSingletonScope();
  target.bind(ChainStatusService).toSelf().inSingletonScope();
  target.bind(AddressValidationService).toSelf().inSingletonScope();
  target.bind(AddressService).toSelf().inSingletonScope();
  target.bind(AccountPermissionService).toSelf().inSingletonScope();
  target.bind(SiteConnectionService).toSelf().inSingletonScope();
  target.bind(VaultService).toSelf().inSingletonScope();
  target.bind(AccountGroupService).toSelf().inSingletonScope();
  target.bind(AccountService).toSelf().inSingletonScope();
  target.bind(AssetDiscoveryRegistry).toConstantValue(new AssetDiscoveryRegistry([new ESpaceAssetDiscoveryProvider()]));
  target.bind(AssetService).toSelf().inSingletonScope();
  target.bind(NftService).toSelf().inSingletonScope();
  target.bind(SigningService).toSelf().inSingletonScope();
  target.bind(SigningHistoryService).toSelf().inSingletonScope();
  target.bind(TransactionService).toSelf().inSingletonScope();
  target.bind(NetworkService).toSelf().inSingletonScope();
  target.bind(HardwareWalletService).toSelf().inSingletonScope();
  target.bind(HardwareWalletRegistry).toSelf().inSingletonScope();
  target.bind(KeyValueStorageService).toSelf().inSingletonScope();
  target.bind(BrowserHistoryService).toSelf().inSingletonScope();
  target.bind(BrowserTabsService).toSelf().inSingletonScope();
  target.bind(UiPreferencesService).toSelf().inSingletonScope();
  target.bind(WalletMaintenanceService).toSelf().inSingletonScope();
}
