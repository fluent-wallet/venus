import 'reflect-metadata';

import { createChainProvider } from '@core/chains/createChainProvider';
import {
  AssetType,
  type ChainCallParams,
  type ConfluxUnsignedTransaction,
  type ConfluxUnsignedTransactionPayload,
  type EvmUnsignedTransaction,
  type EvmUnsignedTransactionPayload,
  type FungibleAssetBalanceRequest,
  type Hex,
  type IChainProvider,
  type IChainRpc,
  type ISigner,
  type SignedTransaction,
  type TransactionParams,
  type UnsignedTransaction,
} from '@core/types';

import { NetworkType } from '@core/utils/consts';

import { checksum } from 'ox/Address';

export const DEFAULT_BASE32_ADDRESS = 'cfx:aamg0ss14e0xk1r3g3anzbeh2hgbjs7xtyx9ste4re';
export const DEFAULT_BASE32_ADDRESS_TEST = 'cfxtest:aamg0ss14e0xk1r3g3anzbeh2hgbjs7xty3y79cuks';
export const DEFAULT_HEX_ADDRESS = '0x146B39d7d12d34DDB93640bA8487C1Cc143bb37d';
export const DEFAULT_PRIVATE_KEY = '0xbb598b87b7799d0042d76978adf1594311a3c4dd257da94194d963c4bdfddc54';

export const DEFAULT_TEST_NET_20_TOKEN_CONTRACT = 'cfxtest:acepe88unk7fvs18436178up33hb4zkuf62a9dk1gv';
export const DEFAULT_TEST_NFT_721_CONTRACT = 'cfxtest:acepe88unk7fvs18436178up33hb4zkuf62a9dk1gv';
export const DEFAULT_TEST_NET_1155_CONTRACT = 'cfxtest:acc8mtwgyrv97rf2ycvg9tee93a7gxs3ea1vb05d31';
export const createMockConfluxRpc = () => {
  const responses: Record<string, unknown> = {
    cfx_getBalance: '0x0',
    cfx_getNextNonce: '0x0',
    cfx_epochNumber: '0x0',
    cfx_estimateGasAndCollateral: {
      gasUsed: '0x5208',
      gasLimit: '0x5208',
      storageCollateralized: '0x0',
    },
    cfx_gasPrice: '0x1',
    cfx_call: '0x',
    cfx_sendRawTransaction: '0xhash',
  };

  return {
    responses,
    request: jest.fn(async (method: string) => {
      if (!(method in responses)) throw new Error(`Unexpected Conflux RPC method: ${method}`);
      return responses[method];
    }),
  };
};

export const createMockConfluxUnsignedTx = (overrides: Partial<ConfluxUnsignedTransactionPayload> = {}) => ({
  chainType: NetworkType.Conflux,
  payload: {
    from: DEFAULT_BASE32_ADDRESS,
    value: '0x1',
    data: '0x',
    chainId: '0x1',
    ...overrides,
  },
});

export const createMockEthersProvider = () => {
  const provider = {
    getBalance: jest.fn().mockResolvedValue(0n),
    getTransactionCount: jest.fn().mockResolvedValue(0),
    estimateGas: jest.fn().mockResolvedValue(21_000n),
    getFeeData: jest.fn().mockResolvedValue({
      gasPrice: 1n,
      maxFeePerGas: 1n,
      maxPriorityFeePerGas: 1n,
    }),
    broadcastTransaction: jest.fn().mockResolvedValue({ hash: '0xhash' }),
    call: jest.fn(),
  };

  return { provider };
};

export const createMockEvmUnsignedTx = (overrides: Partial<EvmUnsignedTransactionPayload> = {}) => ({
  chainType: NetworkType.Ethereum,
  payload: {
    from: checksum(DEFAULT_HEX_ADDRESS),
    value: '0x1',
    data: '0x',
    chainId: '0x1',
    ...overrides,
  },
});

const createStubRpc = (networkType: NetworkType): IChainRpc => {
  return {
    request: async <T>(method: string) => {
      if (networkType === NetworkType.Conflux && method === 'cfx_epochNumber') return '0x0' as T;
      throw new Error('StubChainProvider.rpc.request not implemented');
    },
    batch: async () => {
      throw new Error('StubChainProvider.rpc.batch not implemented');
    },
  };
};

export class StubChainProvider implements IChainProvider {
  readonly chainId: string;
  readonly caip2ChainId: string;
  readonly networkType: NetworkType;
  readonly networkId: string;
  readonly rpc: IChainRpc;

  private readonly accountChain: IChainProvider;

  private nativeBalances = new Map<string, Hex>();
  private tokenBalances = new Map<string, Hex>();
  private customCallResponses = new Map<string, Hex>();

  constructor(opts: {
    chainId: string;
    networkType: NetworkType;
    networkId?: string;
    netId?: number;
    rpc?: IChainRpc;
  }) {
    this.chainId = opts.chainId;
    this.networkType = opts.networkType;
    this.networkId = opts.networkId ?? 'test-network';
    this.rpc = opts.rpc ?? createStubRpc(opts.networkType);
    this.accountChain = createChainProvider({
      id: this.networkId,
      chainId: opts.chainId,
      netId: opts.netId ?? Number(BigInt(opts.chainId)),
      networkType: opts.networkType,
    });
    this.caip2ChainId = this.accountChain.caip2ChainId;
  }

  setNativeBalance(address: string, balanceHex: Hex) {
    this.nativeBalances.set(address.toLowerCase(), balanceHex);
  }

  setTokenBalance(contract: string, balanceHex: Hex) {
    this.tokenBalances.set(contract.toLowerCase(), balanceHex);
  }

  setCallResponse(contract: string, data: Hex, result: Hex) {
    this.customCallResponses.set(`${contract.toLowerCase()}:${data.toLowerCase()}`, result);
  }

  getAddressFromPublicKey(publicKey: Hex): string {
    return this.accountChain.getAddressFromPublicKey(publicKey);
  }

  deriveMnemonicAccount(mnemonic: string, index: number) {
    return this.accountChain.deriveMnemonicAccount(mnemonic, index);
  }

  derivePrivateKey(mnemonic: string, derivationPath: string) {
    return this.accountChain.derivePrivateKey(mnemonic, derivationPath);
  }

  getAddressFromPrivateKey(privateKey: string) {
    return this.accountChain.getAddressFromPrivateKey(privateKey);
  }

  parseAddress(address: string) {
    return this.accountChain.parseAddress(address);
  }

  getAddressForChain(source: { caip2ChainId: string; address: string }) {
    return this.accountChain.getAddressForChain(source);
  }

  getAddressComparisonKey(address: string) {
    return this.accountChain.getAddressComparisonKey(address);
  }

  validateAddress(): boolean {
    return true;
  }

  async buildTransaction(params: TransactionParams): Promise<UnsignedTransaction> {
    const payload: any = {
      from: params.from,
      to: params.to,
      value: '0x1',
      data: params.data ?? '0x',
      gasPrice: params.gasPrice,
      gasLimit: params.gasLimit,
      maxFeePerGas: params.maxFeePerGas,
      maxPriorityFeePerGas: params.maxPriorityFeePerGas,
      storageLimit: params.storageLimit,
      nonce: params.nonce ?? 0,
      chainId: params.chainId,
      epochHeight: params.epochHeight,
    };

    // For ERC20 we treat "to" as contract address and force value to 0
    if (params.assetType === AssetType.ERC20 && params.contractAddress) {
      payload.to = params.contractAddress;
      payload.value = '0x0';
    }

    return {
      chainType: this.networkType,
      payload,
    } as UnsignedTransaction;
  }

  async prepareUnsignedTransaction(tx: UnsignedTransaction): Promise<UnsignedTransaction> {
    const estimate = await this.estimateFee(tx);
    const payload: Record<string, unknown> = { ...tx.payload };

    payload.gasLimit = payload.gasLimit ?? estimate.gasLimit;

    if (tx.chainType === NetworkType.Ethereum) {
      const isExplicitLegacy = payload.type === 0 || payload.type === 1;
      const isExplicit1559 = payload.type === 2;
      const hasLegacyFee = payload.gasPrice !== undefined;
      const has1559Fee = payload.maxFeePerGas !== undefined || payload.maxPriorityFeePerGas !== undefined;
      const networkSupports1559 = 'maxFeePerGas' in estimate && estimate.maxFeePerGas !== undefined && estimate.maxPriorityFeePerGas !== undefined;
      const prefers1559 = isExplicit1559 || (!isExplicitLegacy && (has1559Fee || (!hasLegacyFee && networkSupports1559)));
      payload.nonce = payload.nonce ?? 0;

      if (prefers1559) {
        payload.type = payload.type ?? 2;
        payload.gasPrice = undefined;
        payload.maxFeePerGas = payload.maxFeePerGas ?? ('maxFeePerGas' in estimate ? estimate.maxFeePerGas : undefined);
        payload.maxPriorityFeePerGas = payload.maxPriorityFeePerGas ?? ('maxPriorityFeePerGas' in estimate ? estimate.maxPriorityFeePerGas : undefined);
      } else if (isExplicitLegacy || hasLegacyFee || ('gasPrice' in estimate && estimate.gasPrice)) {
        payload.type = payload.type ?? (payload.gasPrice !== undefined ? 0 : undefined);
        payload.gasPrice = payload.gasPrice ?? ('gasPrice' in estimate ? estimate.gasPrice : undefined);
        payload.maxFeePerGas = undefined;
        payload.maxPriorityFeePerGas = undefined;
      }
    }

    if (tx.chainType === NetworkType.Conflux) {
      payload.gasPrice = payload.gasPrice ?? ('gasPrice' in estimate ? estimate.gasPrice : undefined);
      payload.storageLimit = payload.storageLimit ?? ('storageLimit' in estimate ? estimate.storageLimit : undefined);
      payload.nonce = payload.nonce ?? 0;
      payload.epochHeight = payload.epochHeight ?? 0;
    }

    return {
      ...tx,
      payload,
    } as UnsignedTransaction;
  }

  async estimateFee(tx: UnsignedTransaction): Promise<any> {
    return {
      chainType: tx.chainType,
      estimatedTotal: '0x1',
      gasLimit: '0x5208',
    };
  }

  async signTransaction(tx: UnsignedTransaction, signer: ISigner): Promise<SignedTransaction> {
    if (signer.type === 'hardware') {
      const typedTx = tx as ConfluxUnsignedTransaction | EvmUnsignedTransaction;
      await signer.signWithHardware({
        derivationPath: signer.getDerivationPath(),
        chainType: this.networkType,
        payload: {
          payloadKind: 'transaction',
          chainType: this.networkType,
          unsignedTx: typedTx.payload,
        },
      });
    }

    return {
      chainType: tx.chainType,
      rawTransaction: '0xraw',
      hash: '0xhash',
    } as SignedTransaction;
  }
  async broadcastTransaction(signedTx: SignedTransaction): Promise<Hex> {
    return signedTx.hash;
  }

  async getBalance(address: string): Promise<Hex> {
    return this.nativeBalances.get(address.toLowerCase()) ?? '0x0';
  }

  async getNonce(): Promise<number> {
    return 0;
  }

  async call(params: ChainCallParams): Promise<Hex> {
    if (params.data.startsWith('0x70a08231')) {
      return this.tokenBalances.get(params.to.toLowerCase()) ?? '0x0';
    }
    const key = `${params.to.toLowerCase()}:${params.data.toLowerCase()}`;
    return this.customCallResponses.get(key) ?? '0x0';
  }

  async batchCall(params: readonly ChainCallParams[]): Promise<Hex[]> {
    return Promise.all(params.map((param) => this.call(param)));
  }

  async readFungibleAssetBalances(address: string, requests: readonly FungibleAssetBalanceRequest[]): Promise<ReadonlyArray<Hex | null>> {
    return requests.map((request) => {
      if (request.assetType === AssetType.Native) {
        return this.nativeBalances.get(address.toLowerCase()) ?? '0x0';
      }

      return this.tokenBalances.get(request.contractAddress.toLowerCase()) ?? '0x0';
    });
  }

  async signMessage(): Promise<string> {
    return '0x';
  }

  async verifyMessage(): Promise<boolean> {
    return true;
  }
}
