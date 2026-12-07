import 'reflect-metadata';
import { ChainRegistry } from '@core/chains';
import { createChainProvider } from '@core/chains/createChainProvider';
import type { Database } from '@core/database';
import { VaultType } from '@core/database/models/Vault/VaultType';
import { CORE_IDENTIFIERS } from '@core/di';
import { TX_SIGN_ADDRESS_MISMATCH } from '@core/errors';
import { HARDWARE_WALLET_TYPES } from '@core/hardware/bsim/constants';
import { HardwareWalletRegistry } from '@core/hardware/HardwareWalletRegistry';
import type { AuthService } from '@core/modules/auth';
import { AUTH_REASON } from '@core/modules/auth/reasons';
import { type CoreEventMap, InMemoryEventBus } from '@core/modules/eventBus';
import { VaultService } from '@core/services/vault';
import { SoftwareSigner } from '@core/signers';
import { createTestAccount, seedNetwork } from '@core/testUtils/fixtures';
import { createMockHardwareWallet, MOCK_HARDWARE_PUBLIC_KEY, mockDatabase } from '@core/testUtils/mocks';
import { verifyMessage, verifyTypedData, Wallet } from 'ethers';
import { Container } from 'inversify';
import { SigningService } from './SigningService';

type VaultServiceMock = Pick<VaultService, 'getPrivateKey'>;
type AuthServiceMock = Pick<AuthService, 'getPassword'>;

describe('SigningService', () => {
  let container: Container;
  let database: Database;
  let vaultServiceMock: jest.Mocked<VaultServiceMock>;
  let hardwareRegistry: HardwareWalletRegistry;
  let eventBus: InMemoryEventBus<CoreEventMap>;
  let service: SigningService;

  const TEST_PASSWORD = 'test-password';
  const authMock: jest.Mocked<AuthServiceMock> = {
    getPassword: jest.fn(async () => TEST_PASSWORD),
  };

  beforeEach(() => {
    container = new Container({ defaultScope: 'Transient' });
    database = mockDatabase();
    vaultServiceMock = { getPrivateKey: jest.fn() };
    hardwareRegistry = new HardwareWalletRegistry();
    eventBus = new InMemoryEventBus<CoreEventMap>();
    container.bind<Database>(CORE_IDENTIFIERS.DB).toConstantValue(database);
    container.bind(VaultService).toConstantValue(vaultServiceMock as unknown as VaultService);
    container.bind(ChainRegistry).toSelf().inSingletonScope();
    container.bind(HardwareWalletRegistry).toConstantValue(hardwareRegistry);
    container.bind(CORE_IDENTIFIERS.AUTH).toConstantValue(authMock as unknown as AuthService);
    container.bind(CORE_IDENTIFIERS.EVENT_BUS).toConstantValue(eventBus);
    container.bind(SigningService).toSelf();
    service = container.get(SigningService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    container.unbindAll();
  });

  it('gets software keys for HD and private-key vaults', async () => {
    vaultServiceMock.getPrivateKey.mockResolvedValue('0xdeadbeef');

    for (const vaultType of [VaultType.HierarchicalDeterministic, VaultType.PrivateKey]) {
      const { account, address, vault } = await createTestAccount(database, { vaultType });
      const signer = await service.getSigner(account.id, address.id);

      expect(signer).toBeInstanceOf(SoftwareSigner);
      expect(vaultServiceMock.getPrivateKey).toHaveBeenLastCalledWith(vault.id, address.id, TEST_PASSWORD);
    }

    expect(authMock.getPassword).toHaveBeenCalledWith({ reason: AUTH_REASON.SIGN_TX });
  });

  it('uses a supplied signer for both message methods without authenticating again', async () => {
    const privateKey = `0x${'11'.repeat(32)}`;
    const wallet = new Wallet(privateKey);
    const { network, assetRule } = await seedNetwork(database, { definitionKey: 'Ethereum Sepolia', selected: true });
    const { account, address } = await createTestAccount(database, { network, assetRule, address: wallet.address });
    vaultServiceMock.getPrivateKey.mockResolvedValue(privateKey);
    const signer = await service.getSigner(account.id, address.id);
    const personal = await service.signPersonalMessage({
      accountId: account.id,
      addressId: address.id,
      signer,
      request: { from: wallet.address, message: 'hello' },
    });
    expect(verifyMessage('hello', personal)).toBe(wallet.address);
    const typedData = {
      domain: { name: 'Venus', chainId: Number(network.chainId) },
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'chainId', type: 'uint256' },
        ],
        Mail: [{ name: 'contents', type: 'string' }],
        Group: [{ name: 'name', type: 'string' }],
      },
      primaryType: 'Mail',
      message: { contents: 'hello' },
    };
    const typed = await service.signTypedDataV4({ accountId: account.id, addressId: address.id, signer, request: { from: wallet.address, typedData } });
    expect(verifyTypedData(typedData.domain, { Mail: typedData.types.Mail }, typedData.message, typed)).toBe(wallet.address);
    expect(authMock.getPassword).toHaveBeenCalledTimes(1);
    expect(vaultServiceMock.getPrivateKey).toHaveBeenCalledTimes(1);
  });

  it('rejects missing signing records before requesting a password', async () => {
    const { account, address } = await createTestAccount(database);

    await expect(service.getSigner('missing-account', address.id)).rejects.toThrow('Account missing-account not found.');
    await expect(service.getSigner(account.id, 'missing-address')).rejects.toThrow('Address missing-address not found.');
    expect(authMock.getPassword).not.toHaveBeenCalled();
  });

  it('throws when address does not belong to account', async () => {
    const { account: first } = await createTestAccount(database, { nickname: 'Owner A', selected: true });
    const { address: otherAddress } = await createTestAccount(database, { nickname: 'Owner B', selected: false });

    await expect(service.getSigner(first.id, otherAddress.id)).rejects.toThrow('Address does not belong to the provided account.');
  });

  it('throws for unsupported vault types', async () => {
    const { account, address } = await createTestAccount(database, { vaultType: VaultType.PublicAddress });

    await expect(service.getSigner(account.id, address.id)).rejects.toThrow('Vault type public_address does not support signing via SigningService.');
    expect(vaultServiceMock.getPrivateKey).not.toHaveBeenCalled();
  });

  it('propagates VaultService errors', async () => {
    const { account, address, vault } = await createTestAccount(database);
    vaultServiceMock.getPrivateKey.mockRejectedValue(new Error('decrypt failed'));

    await expect(service.getSigner(account.id, address.id)).rejects.toThrow('decrypt failed');
    expect(vaultServiceMock.getPrivateKey).toHaveBeenCalledWith(vault.id, address.id, TEST_PASSWORD);
  });

  it('emits hardware-sign start and failure for personal_sign hardware errors', async () => {
    const { network, assetRule } = await seedNetwork(database, { definitionKey: 'Ethereum Sepolia', selected: true });
    const chain = createChainProvider(network);
    container.get(ChainRegistry).register(chain);
    const savedPath = "m/44'/60'/0'/0/7";
    const { account, address } = await createTestAccount(database, {
      vaultType: VaultType.BSIM,
      address: chain.getAddressFromPublicKey(MOCK_HARDWARE_PUBLIC_KEY),
      derivationPath: savedPath,
      network,
      assetRule,
    });

    const started: CoreEventMap['hardware-sign/started'][] = [];
    const failed: CoreEventMap['hardware-sign/failed'][] = [];
    eventBus.on('hardware-sign/started', (payload) => started.push(payload));
    eventBus.on('hardware-sign/failed', (payload) => failed.push(payload));

    const adapter = createMockHardwareWallet();
    adapter.sign.mockRejectedValue({ code: 'HARDWARE_FAIL', message: 'Hardware failed.' });
    hardwareRegistry.register(HARDWARE_WALLET_TYPES.BSIM, undefined, adapter);

    await expect(
      service.signPersonalMessage({
        accountId: account.id,
        addressId: address.id,
        request: {
          from: address.address.toLowerCase(),
          message: 'hello venus',
        },
      }),
    ).rejects.toMatchObject({ code: 'HARDWARE_FAIL', message: 'Hardware failed.' });
    expect(adapter.deriveAddress).toHaveBeenCalledWith(savedPath, network.networkType);
    expect(adapter.deriveAccount).not.toHaveBeenCalled();
    expect(adapter.sign).toHaveBeenCalledWith(expect.objectContaining({ derivationPath: savedPath }));

    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({
      accountId: account.id,
      addressId: address.id,
      networkId: network.id,
    });

    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({
      accountId: account.id,
      addressId: address.id,
      networkId: network.id,
      error: {
        code: 'HARDWARE_FAIL',
        message: 'Hardware failed.',
      },
    });

    adapter.deriveAddress.mockResolvedValue('0x0000000000000000000000000000000000000001');
    await expect(service.getSigner(account.id, address.id)).rejects.toMatchObject({ code: TX_SIGN_ADDRESS_MISMATCH });
    expect(adapter.sign).toHaveBeenCalledTimes(1);
  });
});
