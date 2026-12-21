import type {
  HardwareConnectOptions,
  HardwareSignResult,
  HardwareWalletCapabilities,
  Hex,
  IHardwareSigner,
  IHardwareWallet,
  SigningContext,
} from '@core/types';
import { NetworkType } from '@core/utils/consts';
import { SigningKey } from 'ethers';

export const MOCK_HARDWARE_PUBLIC_KEY = SigningKey.computePublicKey('0xbb598b87b7799d0042d76978adf1594311a3c4dd257da94194d963c4bdfddc54') as Hex;

export const createMockHardwareSigner = (): jest.Mocked<IHardwareSigner> => ({
  type: 'hardware',
  signWithHardware: jest.fn(
    async (_context: SigningContext): Promise<HardwareSignResult> => ({
      resultType: 'signature',
      chainType: NetworkType.Ethereum,
      r: '0x1',
      s: '0x2',
      v: 27,
    }),
  ),
});

export const createMockHardwareWallet = (signer = createMockHardwareSigner()): jest.Mocked<IHardwareWallet> => ({
  id: 'mock-hw',
  type: 'bsim',
  connect: jest.fn(async (_options?: HardwareConnectOptions) => undefined),
  disconnect: jest.fn(async () => undefined),
  isConnected: jest.fn(async () => true),
  listAccounts: jest.fn(async (_chainType: NetworkType) => []),
  deriveAccount: jest.fn(async (index: number, _chainType: NetworkType) => ({
    index,
    chainType: NetworkType.Ethereum,
    address: '0x146B39d7d12d34DDB93640bA8487C1Cc143bb37d',
    publicKey: MOCK_HARDWARE_PUBLIC_KEY,
    derivationPath: null,
  })),
  getSigner: jest.fn(async (_address: string, _chainType: NetworkType) => signer),
  getCapabilities: jest.fn(() => ({ type: 'bsim' }) as HardwareWalletCapabilities),
});
