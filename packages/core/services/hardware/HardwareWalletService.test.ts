import 'reflect-metadata';

import type { Vault } from '@core/database/models/Vault';
import { VaultType } from '@core/database/models/Vault/VaultType';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import { HARDWARE_WALLET_TYPES } from '@core/hardware/bsim/constants';
import { HardwareWalletRegistry } from '@core/hardware/HardwareWalletRegistry';
import { createMockHardwareWallet, DEFAULT_HEX_ADDRESS, MOCK_HARDWARE_PUBLIC_KEY, mockDatabase } from '@core/testUtils/mocks';
import type { HardwareAccount, HardwareOperationOptions, IBSIMWallet } from '@core/types';
import { NetworkType, VaultSourceType } from '@core/types';
import type { Database } from '@nozbe/watermelondb';
import { Container } from 'inversify';
import { Platform } from 'react-native';
import type { BackupSeedParams, DeriveKeyParams, RestoreSeedParams } from 'react-native-bsim';
import { startBleDeviceScan } from 'react-native-bsim';
import { HardwareWalletService } from './HardwareWalletService';

const createBSIMWalletAdapter = (params: { id: string }): jest.Mocked<IBSIMWallet> => ({
  ...createMockHardwareWallet(),
  id: params.id,
  verifyBpin: jest.fn(async () => undefined),
  updateBpin: jest.fn(async () => 'ok' as const),
  getIccid: jest.fn(async () => 'icc-ignored'),
  getVersion: jest.fn(async () => '1.0.0'),
  backupSeed: jest.fn(async (_params: BackupSeedParams, _options?: HardwareOperationOptions) => '0xbackup'),
  restoreSeed: jest.fn(async (_params: RestoreSeedParams, _options?: HardwareOperationOptions) => 'ok' as const),
  exportPubkeys: jest.fn(async () => []),
  deriveKey: jest.fn(async (_params: DeriveKeyParams, _options?: HardwareOperationOptions) => undefined),
});

jest.mock('react-native-bsim', () => {
  const actual = jest.requireActual('react-native-bsim');
  return { ...actual, startBleDeviceScan: jest.fn() };
});

describe('HardwareWalletService', () => {
  let container: Container;
  let registry: HardwareWalletRegistry;
  let service: HardwareWalletService;

  const createBsimVault = (hardwareDeviceId: string | null) => {
    const database = container.get<Database>(CORE_IDENTIFIERS.DB);
    return database.write(() =>
      database.get<Vault>(TableName.Vault).create((record) => {
        record.type = VaultType.BSIM;
        record.device = 'ePayWallet';
        record.hardwareDeviceId = hardwareDeviceId;
        record.data = 'BSIM Wallet';
        record.cfxOnly = false;
        record.isBackup = false;
        record.source = VaultSourceType.CREATE_BY_WALLET;
      }),
    );
  };

  beforeEach(() => {
    container = new Container({ defaultScope: 'Singleton' });
    const database = mockDatabase();
    container.bind<Database>(CORE_IDENTIFIERS.DB).toConstantValue(database);

    container.bind(HardwareWalletRegistry).toSelf().inSingletonScope();
    container.bind(HardwareWalletService).toSelf().inSingletonScope();

    registry = container.get(HardwareWalletRegistry);
    service = container.get(HardwareWalletService);
  });

  afterEach(() => {
    container.unbindAll();
  });

  it('lists an empty card and creates its first account only through explicit initialization', async () => {
    const adapter = createBSIMWalletAdapter({ id: 'adapter' });
    const firstAccount: HardwareAccount = {
      index: 0,
      address: DEFAULT_HEX_ADDRESS,
      chainType: NetworkType.Ethereum,
      publicKey: MOCK_HARDWARE_PUBLIC_KEY,
      derivationPath: "m/44'/60'/0'/0/2",
    };

    adapter.listAccounts.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([firstAccount]);
    adapter.deriveAccount.mockResolvedValueOnce(firstAccount);

    registry.register(HARDWARE_WALLET_TYPES.BSIM, undefined, adapter);

    const result = await service.connectAndList(HARDWARE_WALLET_TYPES.BSIM, { deviceIdentifier: 'ble-001' });

    expect(adapter.connect).toHaveBeenCalledWith({
      transport: Platform.OS === 'ios' ? 'ble' : 'apdu',
      deviceIdentifier: 'ble-001',
      signal: undefined,
    });
    expect(adapter.listAccounts).toHaveBeenCalledTimes(1);
    expect(adapter.listAccounts).toHaveBeenCalledWith(NetworkType.Ethereum);
    expect(adapter.deriveAccount).not.toHaveBeenCalled();
    expect(adapter.deriveKey).not.toHaveBeenCalled();

    expect(result.deviceId).toBe('ble-001');
    expect(result.accounts).toEqual([]);

    const initialized = await service.initializeBsimWallet({ deviceIdentifier: 'ble-001' });

    expect(initialized).toEqual(firstAccount);
    expect(adapter.deriveAccount).toHaveBeenCalledTimes(1);
    expect(adapter.deriveAccount).toHaveBeenCalledWith(0, NetworkType.Ethereum);

    const existing = await service.initializeBsimWallet({ deviceIdentifier: 'ble-001' });

    expect(existing).toEqual(firstAccount);
    expect(adapter.deriveAccount).toHaveBeenCalledTimes(1);
  });

  it('listBsimAccounts reads the vault device without generating keys', async () => {
    const adapter = createBSIMWalletAdapter({ id: 'adapter' });
    const controller = new AbortController();

    registry.register(HARDWARE_WALLET_TYPES.BSIM, 'ble-001', adapter);

    const vault = await createBsimVault('ble-001');

    const result = await service.listBsimAccounts(vault.id, { signal: controller.signal });

    expect(adapter.connect).toHaveBeenCalledWith({
      transport: Platform.OS === 'ios' ? 'ble' : 'apdu',
      deviceIdentifier: 'ble-001',
      signal: controller.signal,
    });
    expect(adapter.listAccounts).toHaveBeenCalledWith(NetworkType.Ethereum);
    expect(adapter.deriveAccount).not.toHaveBeenCalled();
    expect(adapter.deriveKey).not.toHaveBeenCalled();
    expect(result).toEqual([]);
  });

  it('starts BSIM BLE scan with CT prefix and forwards callbacks', async () => {
    const mockedStart = startBleDeviceScan as unknown as jest.Mock;

    const stop = jest.fn();
    mockedStart.mockImplementation((_options: unknown, onDevice: (d: any) => void) => {
      onDevice({ deviceId: 'ble-001', name: 'CT-TEST' });
      return { stop };
    });

    const onDevice = jest.fn();
    const handle = service.startBSIMBleScan(onDevice);

    expect(mockedStart).toHaveBeenCalledWith({ namePrefix: 'CT', serviceUuids: undefined }, expect.any(Function), undefined);
    expect(onDevice).toHaveBeenCalledWith({ deviceId: 'ble-001', name: 'CT-TEST' });

    handle.stop();
    expect(stop).toHaveBeenCalled();
  });
  it('rejects on recovery mode error code 6A88 and does not derive accounts', async () => {
    const adapter = createBSIMWalletAdapter({ id: 'adapter' });
    const err = Object.assign(new Error('Wrong BPIN, unable to complete authentication. Error code: 6A88'), { code: '6A88' });
    adapter.listAccounts.mockRejectedValueOnce(err);

    registry.register(HARDWARE_WALLET_TYPES.BSIM, undefined, adapter);

    await expect(service.initializeBsimWallet()).rejects.toMatchObject({ code: '6A88' });
    expect(adapter.deriveAccount).not.toHaveBeenCalled();
  });

  it('prefers adapter registered with matching deviceIdentifier', async () => {
    const fallback = createBSIMWalletAdapter({ id: 'fallback' });
    const preferred = createBSIMWalletAdapter({ id: 'preferred' });

    preferred.listAccounts.mockResolvedValueOnce([
      {
        index: 0,
        address: DEFAULT_HEX_ADDRESS,
        chainType: NetworkType.Ethereum,
        publicKey: MOCK_HARDWARE_PUBLIC_KEY,
        derivationPath: "m/44'/60'/0'/0/0",
      },
    ]);

    registry.register(HARDWARE_WALLET_TYPES.BSIM, undefined, fallback);
    registry.register(HARDWARE_WALLET_TYPES.BSIM, 'ble-777', preferred);

    await service.connectAndList(HARDWARE_WALLET_TYPES.BSIM, { deviceIdentifier: 'ble-777' });

    expect(preferred.connect).toHaveBeenCalled();
    expect(fallback.connect).not.toHaveBeenCalled();
  });

  it('throws when no adapter is registered', async () => {
    await expect(service.connectAndList(HARDWARE_WALLET_TYPES.BSIM)).rejects.toThrow('No adapter is registered for type');
  });

  it('runs update pin via BSIM adapter and connects using vault hardwareDeviceId', async () => {
    const adapter = createBSIMWalletAdapter({ id: 'bsim' });
    registry.register(HARDWARE_WALLET_TYPES.BSIM, 'ble-001', adapter);

    const vault = await createBsimVault('ble-001');

    await expect(service.runUpdatePin(vault.id)).resolves.toBe('ok');
    await service.connectAndList(HARDWARE_WALLET_TYPES.BSIM, { deviceIdentifier: 'ble-001' });
    const expectedConnectArgs = {
      transport: Platform.OS === 'ios' ? 'ble' : 'apdu',
      deviceIdentifier: 'ble-001',
      signal: undefined,
    };

    expect(adapter.connect).toHaveBeenNthCalledWith(1, expectedConnectArgs);
    expect(adapter.connect).toHaveBeenNthCalledWith(2, expectedConnectArgs);
  });

  it('shares connection and operation signals during onboarding and recovery', async () => {
    const adapter = createBSIMWalletAdapter({ id: 'bsim' });
    registry.register(HARDWARE_WALLET_TYPES.BSIM, 'ble-003', adapter);
    const connectController = new AbortController();
    const operationController = new AbortController();
    const connectOptions = { deviceIdentifier: 'ble-003', signal: connectController.signal };
    const restoreParams: RestoreSeedParams = { key2: 'k2', cipherHex: '0xabc' };
    const deriveParams: DeriveKeyParams = { coinType: 60 };

    await expect(service.runUpdatePinWithConnect(HARDWARE_WALLET_TYPES.BSIM, connectOptions)).resolves.toBe('ok');
    expect(adapter.connect).toHaveBeenLastCalledWith({
      transport: Platform.OS === 'ios' ? 'ble' : 'apdu',
      ...connectOptions,
    });
    expect(adapter.updateBpin).toHaveBeenCalledWith({ signal: connectController.signal });

    const options = { signal: operationController.signal };
    await expect(service.runRestoreSeedWithConnect(HARDWARE_WALLET_TYPES.BSIM, connectOptions, restoreParams, options)).resolves.toBe('ok');
    expect(adapter.connect).toHaveBeenLastCalledWith({
      transport: Platform.OS === 'ios' ? 'ble' : 'apdu',
      deviceIdentifier: 'ble-003',
      signal: operationController.signal,
    });
    expect(adapter.restoreSeed).toHaveBeenCalledWith(restoreParams, options);

    await service.runDeriveKeyWithConnect(HARDWARE_WALLET_TYPES.BSIM, connectOptions, deriveParams);
    expect(adapter.deriveKey).toHaveBeenCalledWith(deriveParams, { signal: connectController.signal });
  });

  it('does not require hardwareDeviceId for BSIM operations', async () => {
    const adapter = createBSIMWalletAdapter({ id: 'bsim' });
    registry.register(HARDWARE_WALLET_TYPES.BSIM, undefined, adapter);

    const vault = await createBsimVault(null);

    await expect(service.runUpdatePin(vault.id)).resolves.toBe('ok');
    expect(adapter.connect).toHaveBeenCalledWith({
      transport: Platform.OS === 'ios' ? 'ble' : 'apdu',
      deviceIdentifier: undefined,
      signal: undefined,
    });
  });

  it('runs backup and restore seed via BSIM adapter', async () => {
    const adapter = createBSIMWalletAdapter({ id: 'bsim' });
    registry.register(HARDWARE_WALLET_TYPES.BSIM, 'ble-002', adapter);

    const vault = await createBsimVault('ble-002');

    const backupParams: BackupSeedParams = { key2: 'k2' };
    const restoreParams: RestoreSeedParams = { key2: 'k2', cipherHex: '0xabc' };

    await expect(service.runBackupSeed(vault.id, backupParams)).resolves.toBe('0xbackup');
    await expect(service.runRestoreSeed(vault.id, restoreParams)).resolves.toBe('ok');

    const expectedConnectArgs = {
      transport: Platform.OS === 'ios' ? 'ble' : 'apdu',
      deviceIdentifier: 'ble-002',
      signal: undefined,
    };

    expect(adapter.connect).toHaveBeenNthCalledWith(1, expectedConnectArgs);
    expect(adapter.connect).toHaveBeenNthCalledWith(2, expectedConnectArgs);
  });
});
