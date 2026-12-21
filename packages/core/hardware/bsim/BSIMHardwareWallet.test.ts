import 'reflect-metadata';
import { MOCK_HARDWARE_PUBLIC_KEY } from '@core/testUtils/mocks/hardware';
import type { HardwareSignResult, SigningPayload } from '@core/types';
import { NetworkType } from '@core/utils/consts';
import { Wallet as EthersWallet, hexlify, keccak256, Signature, SigningKey, Transaction, TypedDataEncoder, toUtf8Bytes } from 'ethers';
import type { Hex } from 'ox/Hex';
import type { Wallet as NativeWallet, PubkeyRecord } from 'react-native-bsim';
import { BSIM_ERROR_CANCEL } from './constants';
import { BSIMHardwareError } from './errors';
import { BSIMHardwareWallet } from './index';

const TEST_PRIVATE_KEY = '0x59c6995e998f97a5a0044976f7a5e7f9c409d57d5e1bf5dc8ab8c41c4b0dae31';
const TEST_SIGNING_KEY = new SigningKey(TEST_PRIVATE_KEY);
const TEST_PUBLIC_KEY = TEST_SIGNING_KEY.publicKey;
const TEST_ADDRESS = new EthersWallet(TEST_PRIVATE_KEY).address;
const EVM_COIN_TYPE = 60;

type MockWallet = jest.Mocked<NativeWallet>;

const buildPubkeyRecord = (index = 1): PubkeyRecord => ({
  coinType: EVM_COIN_TYPE,
  index,
  alg: 1,
  key: TEST_PUBLIC_KEY.slice(2),
});

const createStubWallet = (): MockWallet => {
  const wallet: Partial<MockWallet> = {
    verifyBpin: jest.fn().mockResolvedValue(undefined),
    exportPubkeys: jest.fn().mockResolvedValue([buildPubkeyRecord()]),
    signMessage: jest.fn().mockImplementation(async ({ hash }: { hash: Hex }) => {
      const signature = TEST_SIGNING_KEY.sign(hash);
      return {
        r: signature.r.slice(2).toUpperCase(),
        s: signature.s.slice(2).toUpperCase(),
      };
    }),
    deriveKey: jest.fn().mockResolvedValue(undefined),
    getVersion: jest.fn().mockResolvedValue('0001'),
  };
  return wallet as MockWallet;
};

const createAdapter = () => {
  const wallet = createStubWallet();
  const factory = jest.fn(() => wallet);
  const adapter = new BSIMHardwareWallet({ walletFactory: factory });
  return { adapter, wallet, factory };
};

const buildTransactionPayload = (): Extract<SigningPayload, { payloadKind: 'transaction' }> => ({
  payloadKind: 'transaction',
  chainType: NetworkType.Ethereum,
  unsignedTx: {
    from: TEST_ADDRESS,
    to: TEST_ADDRESS,
    chainId: '0x1',
    value: '0x0',
    data: '0x',
    gasLimit: '0x5208',
    gasPrice: '0x3b9aca00',
    nonce: 0,
  },
});

const connectSigner = async (adapter: BSIMHardwareWallet) => {
  await adapter.connect();
  const signer = await adapter.getSigner(TEST_ADDRESS.toLowerCase(), NetworkType.Ethereum);
  if (!signer) throw new Error('Missing test account');
  return signer;
};

const signWithAdapter = async (adapter: BSIMHardwareWallet, payload: SigningPayload): Promise<HardwareSignResult> => {
  const signer = await connectSigner(adapter);
  return signer.signWithHardware({ payload });
};

describe('BSIMHardwareWallet', () => {
  it('signs Ethereum transactions identical to software wallet', async () => {
    const { adapter } = createAdapter();
    const payload = buildTransactionPayload();
    payload.unsignedTx = {
      ...payload.unsignedTx,
      type: 1,
      gasLimit: '0x7530',
      accessList: [{ address: TEST_ADDRESS, storageKeys: [`0x${'00'.repeat(32)}`] }],
    };
    const hardwareResult = await signWithAdapter(adapter, payload);
    assertRawTransaction(hardwareResult);
    const unsignedTx = Transaction.from({ ...payload.unsignedTx, from: undefined });
    const softwareSignature = TEST_SIGNING_KEY.sign(unsignedTx.unsignedHash);
    unsignedTx.signature = Signature.from(softwareSignature);
    const expectedRaw = unsignedTx.serialized;
    const expectedHash = keccak256(expectedRaw);

    expect(hardwareResult.rawTransaction).toEqual(expectedRaw);
    expect(hardwareResult.hash).toEqual(expectedHash);
  });

  it('signs personal messages compatible with ethers signatures', async () => {
    const { adapter } = createAdapter();
    const message = 'Hello BSIM';
    const messageHex = hexlify(toUtf8Bytes(message));

    const result = await signWithAdapter(adapter, {
      payloadKind: 'message',
      messageKind: 'personal',
      chainType: NetworkType.Ethereum,
      message: messageHex,
    });

    assertBasicSignature(result);
    const serialized = Signature.from({ r: result.r, s: result.s, v: result.v }).serialized;
    const expected = await new EthersWallet(TEST_PRIVATE_KEY).signMessage(message);
    expect(serialized).toEqual(expected);
  });

  it('signs typed data using EIP-712 flow', async () => {
    const { adapter } = createAdapter();
    const domain = { name: 'Mail', version: '1', chainId: 1, verifyingContract: TEST_ADDRESS };
    const types = {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      Mail: [{ name: 'contents', type: 'string' }],
      Group: [{ name: 'name', type: 'string' }],
    };
    const message = { contents: 'Hello World' };
    const digest = TypedDataEncoder.hash(domain, { Mail: types.Mail }, message);
    const result = await signWithAdapter(adapter, {
      payloadKind: 'message',
      messageKind: 'typedData',
      chainType: NetworkType.Ethereum,
      primaryType: 'Mail',
      domain,
      types,
      message,
    });
    assertTypedSignature(result);
    const expected = Signature.from(TEST_SIGNING_KEY.sign(digest)).serialized;
    expect(result.signature).toEqual(expected);
  });

  it('signs with the card slot matching the address, independent of the account list index', async () => {
    const { adapter, wallet } = createAdapter();
    wallet.exportPubkeys.mockResolvedValue([
      buildPubkeyRecord(7),
      buildPubkeyRecord(0),
      { ...buildPubkeyRecord(3), coinType: 503 },
      { ...buildPubkeyRecord(2), key: MOCK_HARDWARE_PUBLIC_KEY.slice(2) },
    ]);
    const signer = await connectSigner(adapter);
    const accounts = await adapter.listAccounts(NetworkType.Ethereum);
    expect(accounts.map((account) => account.index)).toEqual([0, 1]);
    expect(accounts[1].address).toBe(TEST_ADDRESS);
    expect(await adapter.deriveAccount(1, NetworkType.Ethereum)).toEqual(accounts[1]);
    expect(wallet.deriveKey).not.toHaveBeenCalled();

    await signer.signWithHardware({ payload: buildTransactionPayload() });
    expect(wallet.signMessage).toHaveBeenCalledWith(expect.objectContaining({ coinType: EVM_COIN_TYPE, index: 7 }));
  });

  it('refuses missing or ambiguous keys without deriving a new account', async () => {
    const { adapter, wallet } = createAdapter();
    await adapter.connect();
    wallet.exportPubkeys.mockResolvedValueOnce([{ ...buildPubkeyRecord(1), key: MOCK_HARDWARE_PUBLIC_KEY.slice(2) }]);
    expect(await adapter.getSigner(TEST_ADDRESS, NetworkType.Ethereum)).toBeNull();

    wallet.exportPubkeys.mockResolvedValueOnce([buildPubkeyRecord(2), buildPubkeyRecord(7)]);
    expect(await adapter.getSigner(TEST_ADDRESS, NetworkType.Ethereum)).toBeNull();
    expect(wallet.deriveKey).not.toHaveBeenCalled();
    expect(wallet.verifyBpin).not.toHaveBeenCalled();
  });

  it('cancels signing before BPIN if the card changes during the readiness check', async () => {
    const { adapter, wallet, factory } = createAdapter();
    const signer = await connectSigner(adapter);
    const otherCard = createStubWallet();
    factory.mockReturnValueOnce(otherCard);
    wallet.getVersion.mockImplementationOnce(async () => {
      await adapter.connect({ transport: 'ble', deviceIdentifier: 'another-card' });
      return '0001';
    });

    await expect(signer.signWithHardware({ payload: buildTransactionPayload() })).rejects.toMatchObject({ code: BSIM_ERROR_CANCEL });
    expect(otherCard.verifyBpin).not.toHaveBeenCalled();
    expect(otherCard.signMessage).not.toHaveBeenCalled();
  });

  it('ignores a signature returned after cancellation', async () => {
    const { adapter, wallet } = createAdapter();
    const signer = await connectSigner(adapter);
    const controller = new AbortController();
    wallet.signMessage.mockImplementationOnce(async ({ hash }) => {
      controller.abort();
      return TEST_SIGNING_KEY.sign(hash);
    });

    await expect(signer.signWithHardware({ payload: buildTransactionPayload(), signal: controller.signal })).rejects.toMatchObject({ code: BSIM_ERROR_CANCEL });
  });

  it('propagates cancel errors without retrying signMessage', async () => {
    const { adapter, wallet } = createAdapter();
    wallet.signMessage.mockRejectedValue(new BSIMHardwareError(BSIM_ERROR_CANCEL, 'User cancelled'));
    await expect(signWithAdapter(adapter, buildTransactionPayload())).rejects.toMatchObject({ code: BSIM_ERROR_CANCEL });
    expect(wallet.signMessage).toHaveBeenCalledTimes(1);
  });
});

function assertRawTransaction(result: HardwareSignResult): asserts result is Extract<HardwareSignResult, { resultType: 'rawTransaction' }> {
  if (result.resultType !== 'rawTransaction') {
    throw new Error(`Expected rawTransaction result, received ${result.resultType}`);
  }
}

function assertBasicSignature(result: HardwareSignResult): asserts result is Extract<HardwareSignResult, { resultType: 'signature' }> {
  if (result.resultType !== 'signature') {
    throw new Error(`Expected signature result, received ${result.resultType}`);
  }
}

function assertTypedSignature(result: HardwareSignResult): asserts result is Extract<HardwareSignResult, { resultType: 'typedSignature' }> {
  if (result.resultType !== 'typedSignature') {
    throw new Error(`Expected typedSignature result, received ${result.resultType}`);
  }
}
