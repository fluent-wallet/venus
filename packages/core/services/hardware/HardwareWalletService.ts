import type { Database } from '@core/database';
import type { Vault } from '@core/database/models/Vault';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import { HARDWARE_WALLET_TYPES } from '@core/hardware/bsim/constants';
import { HardwareWalletRegistry } from '@core/hardware/HardwareWalletRegistry';
import type { HardwareAccount, HardwareConnectOptions, HardwareOperationOptions, IBSIMWallet, IHardwareWallet } from '@core/types';
import { NetworkType } from '@core/types';
import { inject, injectable } from 'inversify';
import { Platform } from 'react-native';
import { type BackupSeedParams, type DeriveKeyParams, type RestoreSeedParams, startBleDeviceScan, type TransportError } from 'react-native-bsim';

export type ConnectAndListResult = {
  accounts: HardwareAccount[];
  deviceId?: string;
};

export type BSIMBleScanResult = { deviceId: string; name: string };
export type BSIMBleScanHandle = { stop(): void };
export type BSIMBleScanOptions = { serviceUuids?: string[] };

@injectable()
export class HardwareWalletService {
  @inject(HardwareWalletRegistry)
  private readonly hardwareRegistry!: HardwareWalletRegistry;

  @inject(CORE_IDENTIFIERS.DB)
  private readonly database!: Database;

  async connectAndList(type: string, options?: HardwareConnectOptions): Promise<ConnectAndListResult> {
    const adapter = await this.connectBsimAdapter(type, options);
    const accounts = await adapter.listAccounts(NetworkType.Ethereum);
    return { accounts, deviceId: options?.deviceIdentifier };
  }

  async initializeBsimWallet(options?: HardwareConnectOptions): Promise<HardwareAccount> {
    const adapter = await this.connectBsimAdapter(HARDWARE_WALLET_TYPES.BSIM, options);
    const [firstAccount] = await adapter.listAccounts(NetworkType.Ethereum);

    if (firstAccount) return firstAccount;

    return adapter.deriveAccount(0, NetworkType.Ethereum);
  }

  startBSIMBleScan(onDevice: (device: BSIMBleScanResult) => void, onError?: (error: TransportError) => void, options?: BSIMBleScanOptions): BSIMBleScanHandle {
    return startBleDeviceScan(
      { namePrefix: 'CT', serviceUuids: options?.serviceUuids },
      (device) => onDevice({ deviceId: device.deviceId, name: device.name }),
      onError,
    );
  }

  async runUpdatePinWithConnect(type: string, connectOptions?: HardwareConnectOptions, options?: HardwareOperationOptions): Promise<'ok'> {
    const operationOptions = { signal: options?.signal ?? connectOptions?.signal };
    const adapter = await this.connectBsimAdapter(type, { ...connectOptions, ...operationOptions });
    return adapter.updateBpin(operationOptions);
  }

  async runRestoreSeedWithConnect(
    type: string,
    connectOptions: HardwareConnectOptions | undefined,
    params: RestoreSeedParams,
    options?: HardwareOperationOptions,
  ): Promise<'ok'> {
    const operationOptions = { signal: options?.signal ?? connectOptions?.signal };
    const adapter = await this.connectBsimAdapter(type, { ...connectOptions, ...operationOptions });
    return adapter.restoreSeed(params, operationOptions);
  }

  async runDeriveKeyWithConnect(
    type: string,
    connectOptions: HardwareConnectOptions | undefined,
    params: DeriveKeyParams,
    options?: HardwareOperationOptions,
  ): Promise<void> {
    const operationOptions = { signal: options?.signal ?? connectOptions?.signal };
    const adapter = await this.connectBsimAdapter(type, { ...connectOptions, ...operationOptions });
    await adapter.deriveKey(params, operationOptions);
  }

  async runUpdatePin(vaultId: string, options?: HardwareOperationOptions): Promise<'ok'> {
    const adapter = await this.connectBsimVault(vaultId, options);
    return adapter.updateBpin(options);
  }

  async runVerifyBpin(vaultId: string, options?: HardwareOperationOptions): Promise<void> {
    const adapter = await this.connectBsimVault(vaultId, options);
    await adapter.verifyBpin(options);
  }

  async runGetIccid(vaultId: string, options?: HardwareOperationOptions): Promise<string> {
    const adapter = await this.connectBsimVault(vaultId, options);
    return adapter.getIccid(options);
  }

  async runGetVersion(vaultId: string, options?: HardwareOperationOptions): Promise<string> {
    const adapter = await this.connectBsimVault(vaultId, options);
    return adapter.getVersion(options);
  }

  async runBackupSeed(vaultId: string, params: BackupSeedParams, options?: HardwareOperationOptions): Promise<string> {
    const adapter = await this.connectBsimVault(vaultId, options);
    return adapter.backupSeed(params, options);
  }

  async runRestoreSeed(vaultId: string, params: RestoreSeedParams, options?: HardwareOperationOptions): Promise<'ok'> {
    const adapter = await this.connectBsimVault(vaultId, options);
    return adapter.restoreSeed(params, options);
  }

  async runExportPubkeys(vaultId: string, options?: HardwareOperationOptions) {
    const adapter = await this.connectBsimVault(vaultId, options);
    return adapter.exportPubkeys(options);
  }

  async runDeriveKey(vaultId: string, params: DeriveKeyParams, options?: HardwareOperationOptions): Promise<void> {
    const adapter = await this.connectBsimVault(vaultId, options);
    await adapter.deriveKey(params, options);
  }

  async listBsimAccounts(vaultId: string, options?: HardwareOperationOptions): Promise<HardwareAccount[]> {
    const adapter = await this.connectBsimVault(vaultId, options);
    return adapter.listAccounts(NetworkType.Ethereum);
  }

  private async connectBsimAdapter(type: string, options?: HardwareConnectOptions): Promise<IBSIMWallet> {
    if (type !== HARDWARE_WALLET_TYPES.BSIM) {
      throw new Error(`Unsupported hardware wallet type: ${type}`);
    }

    const adapter = this.resolveAdapter(type, options?.deviceIdentifier);
    if (adapter.getCapabilities().type !== 'bsim') {
      throw new Error('[HardwareWalletService] Adapter does not support BSIM capabilities.');
    }

    await adapter.connect({
      transport: options?.transport ?? (Platform.OS === 'ios' ? 'ble' : 'apdu'),
      deviceIdentifier: options?.deviceIdentifier,
      signal: options?.signal,
    });

    return adapter as IBSIMWallet;
  }

  private async connectBsimVault(vaultId: string, options?: HardwareOperationOptions): Promise<IBSIMWallet> {
    const vault = await this.findVault(vaultId);
    if (vault.type !== HARDWARE_WALLET_TYPES.BSIM) {
      throw new Error('[HardwareWalletService] Only BSIM vaults support this operation.');
    }

    return this.connectBsimAdapter(HARDWARE_WALLET_TYPES.BSIM, {
      deviceIdentifier: vault.hardwareDeviceId ?? undefined,
      signal: options?.signal,
    });
  }

  private resolveAdapter(type: string, hardwareId?: string): IHardwareWallet {
    const adapter = this.hardwareRegistry.get(type, hardwareId) ?? this.hardwareRegistry.get(type);
    if (!adapter) {
      throw new Error(`No adapter is registered for type ${type}`);
    }
    return adapter;
  }

  private async findVault(vaultId: string): Promise<Vault> {
    try {
      return await this.database.get<Vault>(TableName.Vault).find(vaultId);
    } catch {
      throw new Error(`Vault ${vaultId} not found.`);
    }
  }
}
