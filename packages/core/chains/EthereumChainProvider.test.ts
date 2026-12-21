import 'reflect-metadata';
import { iface777 } from '@core/contracts';
import ESpaceWalletABI from '@core/contracts/ABI/ESpaceWallet';
import { SoftwareSigner } from '@core/signers';
import { createMockEthersProvider, DEFAULT_HEX_ADDRESS, DEFAULT_PRIVATE_KEY } from '@core/testUtils/mocks';
import { AssetType, type EvmUnsignedTransaction, type Hex, NetworkType } from '@core/types';
import { Interface, JsonRpcProvider, SigningKey, Transaction, toUtf8Bytes, Wallet } from 'ethers';
import { EndpointManager } from './EndpointManager';
import { EthereumChainProvider, type EthereumChainProviderOptions } from './EthereumChainProvider';
import { decodeTokenTransfer } from './ethereum/tokenTransfer';

jest.mock('ethers', () => {
  const actual = jest.requireActual('ethers');

  return {
    ...actual,
    JsonRpcProvider: jest.fn(),
    Wallet: jest.fn(),
  };
});

const MockedJsonRpcProvider = JsonRpcProvider as unknown as jest.Mock;
const MockedWallet = Wallet as unknown as jest.Mock;

const SAMPLE_ENDPOINT = 'https://rpc.example/ethereum';
const SAMPLE_NETWORK_ID = 'net_eth_1';
const SAMPLE_CHAIN_ID = '1';
const SAMPLE_ACCOUNT = DEFAULT_HEX_ADDRESS;

const SAMPLE_PUBLIC_KEY =
  '0x040a25e77cb5b4922947ccc3bc4b6b410a9ea48c9af3fb81cfeb388c55f05c40d41e53259a6224c2cd41db70370601d59d16ab0f580d68807adcc484f3c18caff1';
const SAMPLE_PRIVATE_KEY = DEFAULT_PRIVATE_KEY;
const EXPECTED_ADDRESS = '0x6DF223015040A93Ce17c591837aa308BCFc6A10c';
const eSpaceWalletIface = new Interface(ESpaceWalletABI);
let mockProvider: ReturnType<typeof createMockEthersProvider>['provider'];
const createWalletStub = () => ({
  signTransaction: jest.fn(),
  signMessage: jest.fn(),
});
let walletStub: ReturnType<typeof createWalletStub>;

const createProvider = (overrides: Partial<EthereumChainProviderOptions> = {}) => {
  const endpointManager = overrides.endpointManager ?? new EndpointManager();
  const networkId = overrides.networkId ?? SAMPLE_NETWORK_ID;

  endpointManager.setEndpoint(networkId, SAMPLE_ENDPOINT);

  return new EthereumChainProvider({
    chainId: overrides.chainId ?? SAMPLE_CHAIN_ID,
    networkId,
    endpointManager,
  });
};
const BSIM_RAW_TX =
  '0x02f87447738504a817c8008504a817c800825208943300f555ca374debb8cf1f8ae6ed36075d0d0ff8880de0b6b3a764000080c080a051a89497de4746a06f18c9e12f3e3bac16084e75372c1a754a6fe7645c5235a3a013ab25c2d98a6385d639c1c91a869d0360fd5f30a6d2e69b6eaa30c82fb73ef9';
const BSIM_TX_HASH = '0x61e672123925c197c8462a12be03416a82eac81a0c3665e474ae0d4b60dd6e5c';
const BSIM_SIGNATURE = {
  r: '0x51a89497de4746a06f18c9e12f3e3bac16084e75372c1a754a6fe7645c5235a3',
  s: '0x13ab25c2d98a6385d639c1c91a869d0360fd5f30a6d2e69b6eaa30c82fb73ef9',
  v: 27,
};
describe('EthereumChainProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    ({ provider: mockProvider } = createMockEthersProvider());
    walletStub = createWalletStub();

    mockProvider.getBalance.mockResolvedValue(16n);
    mockProvider.getTransactionCount.mockResolvedValue(7);
    mockProvider.estimateGas.mockResolvedValue(21_000n);
    mockProvider.getFeeData.mockResolvedValue({
      gasPrice: 1n,
      maxFeePerGas: 2n,
      maxPriorityFeePerGas: 1n,
    });
    mockProvider.broadcastTransaction.mockResolvedValue({ hash: '0xhash' });
    mockProvider.call.mockResolvedValue('0x1234');

    walletStub.signTransaction.mockReset().mockResolvedValue('0xdeadbeef');
    walletStub.signMessage.mockReset().mockResolvedValue('0xsigned');

    MockedJsonRpcProvider.mockImplementation(() => mockProvider);
    MockedWallet.mockImplementation(() => walletStub);
  });

  it('rejects invalid chainId formats', () => {
    expect(() => createProvider({ chainId: '-1' })).toThrow('Invalid chainId');
    expect(() => createProvider({ chainId: 'abc' })).toThrow('Invalid chainId');
    expect(() => createProvider({ chainId: '0' })).toThrow('Invalid chainId');
  });
  it('derives and validates checksum addresses', () => {
    const provider = createProvider();

    expect(provider.getAddressFromPublicKey(SAMPLE_PUBLIC_KEY)).toBe(EXPECTED_ADDRESS);
    expect(provider.getAddressFromPrivateKey(SAMPLE_PRIVATE_KEY)).toBe(
      provider.getAddressFromPublicKey(SigningKey.computePublicKey(SAMPLE_PRIVATE_KEY) as Hex),
    );
    expect(provider.getAddressForChain({ caip2ChainId: 'eip155:1030', address: EXPECTED_ADDRESS })).toBe(EXPECTED_ADDRESS);
    expect(provider.getAddressForChain({ caip2ChainId: 'conflux:cfx', address: EXPECTED_ADDRESS })).toBeNull();
    expect(provider.getAddressComparisonKey(EXPECTED_ADDRESS.toLowerCase())).toBe(provider.getAddressComparisonKey(EXPECTED_ADDRESS));
    expect(provider.validateAddress(EXPECTED_ADDRESS)).toBe(true);
    expect(provider.validateAddress('0x123')).toBe(false);
  });

  it('builds native transfer with auto nonce', async () => {
    const provider = createProvider();

    const tx = await provider.buildTransaction({
      from: SAMPLE_ACCOUNT,
      to: SAMPLE_ACCOUNT,
      chainId: SAMPLE_CHAIN_ID,
      amount: '1',
      assetType: AssetType.Native,
      assetDecimals: 18,
    });

    expect(mockProvider.getTransactionCount).toHaveBeenCalledWith(SAMPLE_ACCOUNT, 'pending');
    expect(tx.payload.value).toBe('0xde0b6b3a7640000');
    expect(tx.payload.nonce).toBe(7);
    expect(tx.payload.type).toBeUndefined();
  });

  it('builds ERC20 transfer payload with contract address', async () => {
    const provider = createProvider();
    const contract = '0x2222222222222222222222222222222222222222';

    const tx = await provider.buildTransaction({
      from: SAMPLE_ACCOUNT,
      to: '0x3333333333333333333333333333333333333333',
      chainId: SAMPLE_CHAIN_ID,
      amount: '5',
      assetType: AssetType.ERC20,
      assetDecimals: 18,
      contractAddress: contract,
    });

    expect(tx.payload.to).toBe(contract);
    expect(tx.payload.value).toBe('0x0');
    expect(tx.payload.data.startsWith('0xa9059cbb')).toBe(true);
  });

  it('gets balance and nonce through provider', async () => {
    const provider = createProvider();

    const balance = await provider.getBalance(SAMPLE_ACCOUNT);
    const nonce = await provider.getNonce(SAMPLE_ACCOUNT);

    expect(balance).toBe('0x10');
    expect(nonce).toBe(7);
    expect(mockProvider.getBalance).toHaveBeenCalledWith(SAMPLE_ACCOUNT);
    expect(mockProvider.getTransactionCount).toHaveBeenCalledWith(SAMPLE_ACCOUNT, 'pending');
  });

  it('performs generic call and returns hex response', async () => {
    const provider = createProvider();
    const result = await provider.call({ to: '0x2222222222222222222222222222222222222222', data: '0xdeadbeef' });
    expect(result).toBe('0x1234');
    expect(mockProvider.call).toHaveBeenCalledWith({ to: '0x2222222222222222222222222222222222222222', data: '0xdeadbeef' });
  });

  it('performs batch call through rpc client with latest tag', async () => {
    const provider = createProvider();
    const batchSpy = jest.spyOn(provider.rpc, 'batch').mockResolvedValueOnce(['0x1234', '0xabcd']);

    const result = await provider.batchCall([
      { to: '0x2222222222222222222222222222222222222222', data: '0xdeadbeef' },
      { to: '0x3333333333333333333333333333333333333333', data: '0x12345678' },
    ]);

    expect(result).toEqual(['0x1234', '0xabcd']);
    expect(batchSpy).toHaveBeenCalledWith([
      {
        method: 'eth_call',
        params: [{ to: '0x2222222222222222222222222222222222222222', data: '0xdeadbeef' }, 'latest'],
      },
      {
        method: 'eth_call',
        params: [{ to: '0x3333333333333333333333333333333333333333', data: '0x12345678' }, 'latest'],
      },
    ]);
  });

  it('reads fungible balances through generic EVM batch requests', async () => {
    const provider = createProvider({ chainId: '0x1' });
    const batchSpy = jest.spyOn(provider.rpc, 'batch').mockResolvedValueOnce(['0x10', '0x20']);
    const tokenContract = '0x2222222222222222222222222222222222222222';

    const result = await provider.readFungibleAssetBalances(SAMPLE_ACCOUNT, [
      { assetType: AssetType.Native },
      { assetType: AssetType.ERC20, contractAddress: tokenContract },
    ]);

    expect(result).toEqual(['0x10', '0x20']);
    expect(batchSpy).toHaveBeenCalledWith([
      {
        method: 'eth_getBalance',
        params: [SAMPLE_ACCOUNT, 'latest'],
      },
      {
        method: 'eth_call',
        params: [
          {
            to: tokenContract,
            data: iface777.encodeFunctionData('balanceOf', [SAMPLE_ACCOUNT]) as Hex,
          },
          'latest',
        ],
      },
    ]);
  });

  it('reads fungible balances through the eSpace wallet fast path', async () => {
    const provider = createProvider({ chainId: '0x47' });
    const requestSpy = jest
      .spyOn(provider.rpc, 'request')
      .mockResolvedValueOnce(eSpaceWalletIface.encodeFunctionResult('getBalances(address,address[])', [[16n, 1n, 2n]]) as Hex);
    const tokenA = '0x2222222222222222222222222222222222222222';
    const tokenB = '0x3333333333333333333333333333333333333333';

    const result = await provider.readFungibleAssetBalances(SAMPLE_ACCOUNT, [
      { assetType: AssetType.Native },
      { assetType: AssetType.ERC20, contractAddress: tokenA },
      { assetType: AssetType.ERC20, contractAddress: tokenB },
    ]);

    expect(result).toEqual(['0x10', '0x1', '0x2']);
    expect(requestSpy).toHaveBeenCalledWith('eth_call', [
      {
        to: '0xce2104aa7233b27b0ba2e98ede59b6f78c06ae05',
        data: eSpaceWalletIface.encodeFunctionData('getBalances(address,address[])', [
          SAMPLE_ACCOUNT,
          ['0x0000000000000000000000000000000000000000', tokenA, tokenB],
        ]) as Hex,
      },
      'latest',
    ]);
  });

  it('estimates fee with EIP-1559 fields when available', async () => {
    const provider = createProvider();

    const unsigned = await provider.buildTransaction({
      from: SAMPLE_ACCOUNT,
      to: SAMPLE_ACCOUNT,
      chainId: SAMPLE_CHAIN_ID,
      amount: '1',
      assetType: AssetType.Native,
      assetDecimals: 18,
      maxFeePerGas: '0x2',
      maxPriorityFeePerGas: '0x1',
    });
    unsigned.payload.accessList = [{ address: SAMPLE_ACCOUNT, storageKeys: [`0x${'00'.repeat(32)}`] }];

    const estimate = await provider.estimateFee(unsigned);

    expect(mockProvider.estimateGas).toHaveBeenCalledWith(expect.objectContaining({ accessList: unsigned.payload.accessList }));
    expect(estimate.gasLimit).toBe('0x5208');
    expect(estimate.maxFeePerGas).toBe('0x2');
    expect(estimate.maxPriorityFeePerGas).toBe('0x1');
    expect(estimate.gasPrice).toBeUndefined();
  });

  it('does not call estimateGas when gasLimit is provided', async () => {
    const provider = createProvider();

    const unsigned: EvmUnsignedTransaction = {
      chainType: NetworkType.Ethereum,
      payload: {
        from: SAMPLE_ACCOUNT,
        to: SAMPLE_ACCOUNT,
        chainId: SAMPLE_CHAIN_ID,
        value: '0x0',
        data: '0x',
        gasLimit: '0x5208',
        nonce: 1,
      },
    };

    await provider.estimateFee(unsigned);

    expect(mockProvider.estimateGas).not.toHaveBeenCalled();
  });

  it('signs transaction using provided private key', async () => {
    const provider = createProvider();
    const unsigned = await provider.buildTransaction({
      from: SAMPLE_ACCOUNT,
      to: SAMPLE_ACCOUNT,
      chainId: SAMPLE_CHAIN_ID,
      amount: '1',
      assetType: AssetType.Native,
      assetDecimals: 18,
    });

    walletStub.signTransaction.mockImplementationOnce(async (tx) => {
      delete (tx as { from?: string }).from;
      return '0xdeadbeef';
    });

    const signer = new SoftwareSigner(SAMPLE_PRIVATE_KEY);
    const signed = await provider.signTransaction(unsigned, signer);

    expect(MockedWallet).toHaveBeenCalledWith(SAMPLE_PRIVATE_KEY, mockProvider);
    expect(walletStub.signTransaction).toHaveBeenCalledTimes(1);
    expect(walletStub.signTransaction.mock.calls[0]?.[0]).not.toBe(unsigned.payload);
    expect(unsigned.payload.from).toBe(SAMPLE_ACCOUNT);
    expect(signed.rawTransaction).toBe('0xdeadbeef');
    expect(signed.hash).toMatch(/^0x[0-9a-f]{64}$/i);
  });

  it('broadcasts signed transaction through provider', async () => {
    const provider = createProvider();
    const hash = await provider.broadcastTransaction({
      chainType: NetworkType.Ethereum,
      rawTransaction: '0xraw',
      hash: '0xhash',
    });

    expect(mockProvider.broadcastTransaction).toHaveBeenCalledWith('0xraw');
    expect(hash).toBe('0xhash');
  });

  it('signs messages with wallet private key', async () => {
    const provider = createProvider();
    const signer = new SoftwareSigner(SAMPLE_PRIVATE_KEY);
    const signature = await provider.signMessage('hello', signer);

    expect(MockedWallet).toHaveBeenCalledWith(SAMPLE_PRIVATE_KEY, mockProvider);
    expect(walletStub.signMessage).toHaveBeenCalledTimes(1);
    expect(walletStub.signMessage.mock.calls[0]?.[0]).toEqual(toUtf8Bytes('hello'));
    expect(signature).toBe('0xsigned');
  });

  it('returns typed signature from hardware signer when provided', async () => {
    const provider = createProvider();
    const hardwareSigner = {
      type: 'hardware' as const,
      getDerivationPath: () => "m/44'/60'/0'/0/0",
      getChainType: () => NetworkType.Ethereum,
      signWithHardware: jest.fn().mockResolvedValue({
        resultType: 'typedSignature',
        chainType: NetworkType.Ethereum,
        signature: '0xtyped',
      }),
    };

    const signature = await provider.signMessage('hello', hardwareSigner);

    expect(signature).toBe('0xtyped');
    expect(hardwareSigner.signWithHardware).toHaveBeenCalledTimes(1);

    const ctx = (hardwareSigner.signWithHardware as jest.Mock).mock.calls[0]?.[0];
    expect(ctx.payload).toEqual(
      expect.objectContaining({
        payloadKind: 'message',
        messageKind: 'personal',
        message: '0x68656c6c6f',
      }),
    );
  });

  it('matches real BSIM signature sample', async () => {
    const provider = createProvider({ chainId: '0x47' });
    const parsed = Transaction.from(BSIM_RAW_TX);

    const unsigned: EvmUnsignedTransaction = {
      chainType: NetworkType.Ethereum,
      payload: {
        from: parsed.from ?? SAMPLE_ACCOUNT,
        to: parsed.to ?? SAMPLE_ACCOUNT,
        value: (parsed.value ?? 0n).toString(16).startsWith('-') ? '0x0' : (`0x${(parsed.value ?? 0n).toString(16)}` as Hex),
        data: (parsed.data ?? '0x') as Hex,
        gasLimit: `0x${(parsed.gasLimit ?? 0n).toString(16)}`,
        maxFeePerGas: parsed.maxFeePerGas ? `0x${parsed.maxFeePerGas.toString(16)}` : undefined,
        maxPriorityFeePerGas: parsed.maxPriorityFeePerGas ? `0x${parsed.maxPriorityFeePerGas.toString(16)}` : undefined,
        nonce: Number(parsed.nonce ?? 0),
        chainId: parsed.chainId ? `0x${parsed.chainId.toString(16)}` : SAMPLE_CHAIN_ID,
        type: parsed.type as number,
      },
    };

    const signer = {
      type: 'hardware' as const,
      getDerivationPath: () => "m/44'/60'/0'/0/0",
      getChainType: () => NetworkType.Ethereum,
      signWithHardware: jest.fn().mockResolvedValue({
        resultType: 'signature',
        chainType: NetworkType.Ethereum,
        ...BSIM_SIGNATURE,
      }),
    };

    const signed = await provider.signTransaction(unsigned, signer);

    expect(signed.rawTransaction).toBe(BSIM_RAW_TX);
    expect(signed.hash).toBe(BSIM_TX_HASH);
  });

  it('verifies signed messages', async () => {
    const provider = createProvider();
    const actual = jest.requireActual('ethers');
    const actualWallet = new actual.Wallet(SAMPLE_PRIVATE_KEY);

    const signature = await actualWallet.signMessage('venus');

    await expect(provider.verifyMessage('venus', signature, actualWallet.address)).resolves.toBe(true);
    await expect(provider.verifyMessage('venus', signature, '0x0000000000000000000000000000000000000000')).resolves.toBe(false);
  });

  it('recovers the ERC721 recipient and token ID from a zero-value transfer', async () => {
    const provider = createProvider();
    const contract = '0x4444444444444444444444444444444444444444';
    const recipient = '0x5555555555555555555555555555555555555555';

    const tx = await provider.buildTransaction({
      from: SAMPLE_ACCOUNT,
      to: recipient,
      chainId: SAMPLE_CHAIN_ID,
      amount: '1',
      assetType: AssetType.ERC721,
      assetDecimals: 0,
      contractAddress: contract,
      nftTokenId: '123',
    });

    expect(tx.payload.to).toBe(contract);
    expect(tx.payload.value).toBe('0x0');
    const transfer = decodeTokenTransfer('transferFrom', tx.payload.data);
    expect(transfer).toMatchObject({ to: recipient, tokenId: '123', value: '1' });
  });

  it('builds ERC1155 transfers with token id and amount', async () => {
    const provider = createProvider();
    const contract = '0x6666666666666666666666666666666666666666';

    const tx = await provider.buildTransaction({
      from: SAMPLE_ACCOUNT,
      to: '0x7777777777777777777777777777777777777777',
      chainId: SAMPLE_CHAIN_ID,
      amount: '10',
      assetType: AssetType.ERC1155,
      assetDecimals: 0,
      contractAddress: contract,
      nftTokenId: '456',
    });

    expect(tx.payload.to).toBe(contract);
    expect(tx.payload.data.startsWith('0xf242432a')).toBe(true);
  });

  it('falls back to legacy gas when no 1559 fields provided', async () => {
    const provider = createProvider();

    mockProvider.getFeeData.mockResolvedValueOnce({
      gasPrice: 3n,
      maxFeePerGas: null,
      maxPriorityFeePerGas: null,
    });

    const unsigned = await provider.buildTransaction({
      from: SAMPLE_ACCOUNT,
      to: SAMPLE_ACCOUNT,
      chainId: SAMPLE_CHAIN_ID,
      amount: '1',
      assetType: AssetType.Native,
      assetDecimals: 18,
      gasPrice: '0x3',
    });

    const estimate = await provider.estimateFee(unsigned);

    expect(estimate.gasPrice).toBe('0x3');
    expect(estimate.maxFeePerGas).toBeUndefined();
    expect(estimate.maxPriorityFeePerGas).toBeUndefined();
  });

  it('respects explicit legacy fee mode on 1559-capable networks', async () => {
    const provider = createProvider();

    const unsigned: EvmUnsignedTransaction = {
      chainType: NetworkType.Ethereum,
      payload: {
        from: SAMPLE_ACCOUNT,
        to: SAMPLE_ACCOUNT,
        chainId: SAMPLE_CHAIN_ID,
        value: '0x0',
        data: '0x',
        gasPrice: '0x3',
        nonce: 1,
        type: 0,
      },
    };

    const estimate = await provider.estimateFee(unsigned);

    expect(estimate.gasPrice).toBe('0x3');
    expect(estimate.maxFeePerGas).toBeUndefined();
    expect(estimate.maxPriorityFeePerGas).toBeUndefined();
  });

  it('throws when signing without private key', () => {
    expect(() => new SoftwareSigner('')).toThrow('SoftwareSigner requires a private key');
  });

  it('prepares 1559 fee mode when both gasPrice and maxFeePerGas are provided', async () => {
    const provider = createProvider();
    const prepared = await provider.prepareUnsignedTransaction({
      chainType: NetworkType.Ethereum,
      payload: {
        from: EXPECTED_ADDRESS,
        to: EXPECTED_ADDRESS,
        chainId: SAMPLE_CHAIN_ID,
        value: '0x0',
        data: '0x',
        gasPrice: '0x3',
        maxFeePerGas: '0x4',
      },
    });

    expect(prepared.payload.nonce).toBe(7);
    expect(prepared.payload.gasLimit).toBe('0x5208');
    expect(prepared.payload.type).toBe(2);
    expect(prepared.payload.gasPrice).toBeUndefined();
    expect(prepared.payload.maxFeePerGas).toBe('0x4');
    expect(prepared.payload.maxPriorityFeePerGas).toBe('0x1');
  });

  it('prepares explicit legacy drafts without 1559 fee fields', async () => {
    const provider = createProvider();
    const prepared = await provider.prepareUnsignedTransaction({
      chainType: NetworkType.Ethereum,
      payload: {
        from: EXPECTED_ADDRESS,
        to: EXPECTED_ADDRESS,
        chainId: SAMPLE_CHAIN_ID,
        value: '0x0',
        data: '0x',
        gasPrice: '0x3',
        type: 0,
      },
    });

    expect(prepared.payload.nonce).toBe(7);
    expect(prepared.payload.gasLimit).toBe('0x5208');
    expect(prepared.payload.type).toBe(0);
    expect(prepared.payload.gasPrice).toBe('0x3');
    expect(prepared.payload.maxFeePerGas).toBeUndefined();
    expect(prepared.payload.maxPriorityFeePerGas).toBeUndefined();
  });

  it('builds wallet transaction drafts with preferred fee mode hints', async () => {
    const provider = createProvider();
    const tx = await provider.buildTransaction({
      from: EXPECTED_ADDRESS,
      to: EXPECTED_ADDRESS,
      chainId: SAMPLE_CHAIN_ID,
      amount: '1',
      assetType: AssetType.Native,
      assetDecimals: 18,
      gasPrice: '0x3',
      maxFeePerGas: '0x4',
    });

    expect(tx.payload.type).toBe(2);
    expect(tx.payload.gasPrice).toBeUndefined();
    expect(tx.payload.maxFeePerGas).toBe('0x4');
  });

  it('assembles hardware rawTransaction results directly', async () => {
    const provider = createProvider();
    const unsigned = await provider.buildTransaction({
      from: SAMPLE_ACCOUNT,
      to: SAMPLE_ACCOUNT,
      chainId: SAMPLE_CHAIN_ID,
      amount: '1',
      assetType: AssetType.Native,
      assetDecimals: 18,
    });

    const signer = {
      type: 'hardware' as const,
      getDerivationPath: () => "m/44'/60'/0'/0/0",
      getChainType: () => NetworkType.Ethereum,
      signWithHardware: jest.fn().mockResolvedValue({
        resultType: 'rawTransaction',
        chainType: NetworkType.Ethereum,
        rawTransaction: '0xabc',
        hash: '0xhash',
      }),
    };

    const signed = await provider.signTransaction(unsigned, signer);
    expect(signed.rawTransaction).toBe('0xabc');
    expect(signed.hash).toBe('0xhash');
  });

  it('assembles hardware r/s/v signature into raw transaction', async () => {
    const provider = createProvider();
    const unsigned = await provider.buildTransaction({
      from: SAMPLE_ACCOUNT,
      to: SAMPLE_ACCOUNT,
      chainId: SAMPLE_CHAIN_ID,
      amount: '1',
      assetType: AssetType.Native,
      assetDecimals: 18,
    });

    const signer = {
      type: 'hardware' as const,
      getDerivationPath: () => "m/44'/60'/0'/0/0",
      getChainType: () => NetworkType.Ethereum,
      signWithHardware: jest.fn().mockResolvedValue({
        resultType: 'signature',
        chainType: NetworkType.Ethereum,
        r: '0x1',
        s: '0x2',
        v: 27,
      }),
    };

    const signed = await provider.signTransaction(unsigned, signer);
    expect(signed.rawTransaction).toMatch(/^0x/);
    expect(signed.hash).toMatch(/^0x[0-9a-f]{64}$/i);
  });
});
