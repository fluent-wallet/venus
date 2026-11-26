import { iface777 } from '@core/contracts';
import { DynamicHttpJsonRpcClient } from '@core/rpc/DynamicHttpJsonRpcClient';
import type {
  Address,
  ChainCallParams,
  ConfluxFeeEstimate,
  ConfluxUnsignedTransaction,
  ConfluxUnsignedTransactionPayload,
  FungibleAssetBalanceRequest,
  Hash,
  IChainProvider,
  IChainRpc,
  IHardwareSigner,
  ISigner,
  ISoftwareSigner,
  SignedTransaction,
  TransactionParams,
} from '@core/types';
import { computeAddress, toAccountAddress } from '@core/utils/account';
import { type Base32Address, convertBase32ToHex, convertHexToBase32, convertHexToBase32WithoutReplace, decode } from '@core/utils/address';
import { DEFAULT_CFX_HDPATH, NetworkType } from '@core/utils/consts';
import { derivePrivateKey, getNthAccountOfHDKey } from '@core/utils/hdkey';
import { SigningKey } from 'ethers';
import { Conflux, PersonalMessage, PrivateKeyAccount } from 'js-conflux-sdk';
import type { Hex } from 'ox/Hex';
import type { EndpointManager } from './EndpointManager';
import { buildTransactionPayload } from './utils/transactionBuilder';

export interface ConfluxChainProviderOptions {
  chainId: string;
  netId: number;

  networkId: string; // WatermelonDB Network.id
  endpointManager: EndpointManager;
}

type ConfluxRpcClient = {
  getBalance(address: string, epochNumber?: string | number): Promise<bigint>;
  getNextNonce(address: string, epochNumber?: string | number): Promise<bigint>;
  getEpochNumber(epochNumber?: string | number): Promise<number>;
  estimateGasAndCollateral(
    params: { from: string; to?: string; data?: string; value?: string },
    epochNumber?: string | number,
  ): Promise<{
    gasUsed: bigint;
    gasLimit: bigint;
    storageCollateralized: bigint;
  }>;
  getGasPrice(): Promise<bigint>;
};

const getConfluxCaip2ChainId = (netId: number): string => {
  if (netId === 1029) return 'conflux:cfx';
  if (netId === 1) return 'conflux:cfxtest';
  return `conflux:net${netId}`;
};

export class ConfluxChainProvider implements IChainProvider<ConfluxUnsignedTransaction, ConfluxFeeEstimate> {
  readonly chainId: string;
  readonly caip2ChainId: string;
  readonly networkType = NetworkType.Conflux;
  readonly networkId: string;
  readonly netId: number;

  private readonly endpointManager: EndpointManager;

  private cachedEndpoint: string | null = null;
  private cachedCfx: Conflux | null = null;
  private cachedSdkRpc: ConfluxRpcClient | null = null;

  readonly rpc: IChainRpc;

  constructor({ chainId, netId, networkId, endpointManager }: ConfluxChainProviderOptions) {
    this.chainId = chainId;
    this.caip2ChainId = getConfluxCaip2ChainId(netId);
    this.netId = netId;

    this.networkId = networkId;
    this.endpointManager = endpointManager;

    this.rpc = new DynamicHttpJsonRpcClient({ endpointManager, networkId });
  }

  private getConfluxClients(): { cfx: Conflux; sdkRpc: ConfluxRpcClient } {
    const endpoint = this.endpointManager.getEndpointOrThrow(this.networkId);

    if (this.cachedCfx && this.cachedSdkRpc && this.cachedEndpoint === endpoint) {
      return { cfx: this.cachedCfx, sdkRpc: this.cachedSdkRpc };
    }

    const cfx = new Conflux({ url: endpoint, networkId: this.netId });
    const sdkRpc = cfx.cfx as ConfluxRpcClient;

    this.cachedEndpoint = endpoint;
    this.cachedCfx = cfx;
    this.cachedSdkRpc = sdkRpc;

    return { cfx, sdkRpc };
  }

  getAddressFromPublicKey(publicKey: Hex): string {
    const accountHex = toAccountAddress(computeAddress(publicKey));
    return convertHexToBase32(accountHex, this.netId);
  }

  async deriveMnemonicAccount(mnemonic: string, index: number): Promise<{ address: string; derivationPath: string }> {
    const account = await getNthAccountOfHDKey({ mnemonic, hdPath: DEFAULT_CFX_HDPATH, nth: index });
    return { address: this.getAddressFromPrivateKey(account.privateKey), derivationPath: account.derivationPath };
  }

  derivePrivateKey(mnemonic: string, derivationPath: string): string {
    return derivePrivateKey(mnemonic, derivationPath);
  }

  getAddressFromPrivateKey(privateKey: string): string {
    const publicKey = SigningKey.computePublicKey(privateKey.startsWith('0x') ? privateKey : `0x${privateKey}`) as Hex;
    return this.getAddressFromPublicKey(publicKey);
  }

  parseAddress(address: Address): Address {
    const { hexAddress, netId } = decode(address);
    if (netId !== this.netId) throw new Error(`Address netId ${netId} does not match provider netId ${this.netId}.`);
    return convertHexToBase32WithoutReplace(`0x${hexAddress.toString('hex')}`, this.netId);
  }

  getAddressForChain(source: { caip2ChainId: string; address: Address }): Address | null {
    if (!source.caip2ChainId.startsWith('conflux:')) return null;
    const { hexAddress, netId } = decode(source.address);
    if (getConfluxCaip2ChainId(netId) !== source.caip2ChainId) throw new Error('Source address does not belong to the provided chain.');
    return convertHexToBase32WithoutReplace(`0x${hexAddress.toString('hex')}`, this.netId);
  }

  getAddressComparisonKey(address: Address): string {
    // Historical hex addresses are interpreted only in this provider's chain context.
    const nativeAddress = address.startsWith('0x') ? convertHexToBase32WithoutReplace(address, this.netId) : this.parseAddress(address);
    return `${this.caip2ChainId}:${convertBase32ToHex(nativeAddress as Base32Address).toLowerCase()}`;
  }

  validateAddress(address: Address): boolean {
    try {
      this.parseAddress(address);
      return true;
    } catch {
      return false;
    }
  }

  async prepareUnsignedTransaction(tx: ConfluxUnsignedTransaction): Promise<ConfluxUnsignedTransaction> {
    return this.finalizePreparedTransaction(tx);
  }

  async buildTransaction(params: TransactionParams): Promise<ConfluxUnsignedTransaction> {
    const basePayload = buildTransactionPayload({
      from: params.from,
      to: params.to,
      amount: params.amount,
      assetType: params.assetType,
      assetDecimals: params.assetDecimals,
      chainId: params.chainId,
      contractAddress: params.contractAddress,
      nftTokenId: params.nftTokenId,
    });

    const payload: ConfluxUnsignedTransactionPayload = {
      ...basePayload,
      gasLimit: params.gasLimit,
      gasPrice: params.gasPrice,
      storageLimit: params.storageLimit,
      nonce: await this.resolveNonce(params.from, params.nonce),
      epochHeight: await this.resolveEpochHeight(params.epochHeight),
    };

    return this.toUnsignedTransaction(payload);
  }

  async estimateFee(tx: ConfluxUnsignedTransaction): Promise<ConfluxFeeEstimate> {
    const { payload } = tx;
    const { sdkRpc } = this.getConfluxClients();

    const { gasUsed, storageCollateralized } = await sdkRpc.estimateGasAndCollateral({
      from: payload.from,
      to: payload.to,
      data: payload.data,
      value: payload.value,
    });

    const gasPrice = payload.gasPrice ? BigInt(payload.gasPrice) : await sdkRpc.getGasPrice();

    return this.toFeeEstimate(payload, this.toBigInt(gasUsed), this.toBigInt(storageCollateralized), this.toBigInt(gasPrice));
  }
  async signTransaction(tx: ConfluxUnsignedTransaction, signer: ISigner): Promise<SignedTransaction<NetworkType.Conflux>> {
    if (signer.type === 'software') {
      return this.signWithSoftware(tx, signer);
    } else {
      return this.signWithHardware(tx, signer);
    }
  }

  private async signWithSoftware(tx: ConfluxUnsignedTransaction, signer: ISoftwareSigner): Promise<SignedTransaction<NetworkType.Conflux>> {
    const privateKey = signer.getPrivateKey();
    const account = new PrivateKeyAccount(privateKey, this.netId);
    const signed = await account.signTransaction({
      ...tx.payload,
      gas: tx.payload.gasLimit,
    });

    return {
      chainType: tx.chainType,
      rawTransaction: signed.serialize(),
      hash: signed.hash ?? '',
    };
  }

  private async signWithHardware(tx: ConfluxUnsignedTransaction, signer: IHardwareSigner): Promise<SignedTransaction<NetworkType.Conflux>> {
    await signer.signWithHardware({
      derivationPath: signer.getDerivationPath(),
      chainType: signer.getChainType(),
      payload: {
        payloadKind: 'transaction',
        chainType: tx.chainType,
        unsignedTx: tx.payload,
      },
    });

    throw new Error('Hardware signing for Conflux transactions is not supported yet.');
  }

  async broadcastTransaction(signedTx: SignedTransaction): Promise<Hash> {
    const { cfx } = this.getConfluxClients();
    return cfx.sendRawTransaction(signedTx.rawTransaction);
  }
  async getBalance(address: Address): Promise<Hex> {
    const { sdkRpc } = this.getConfluxClients();
    const raw = await sdkRpc.getBalance(address, 'latest_state');
    return this.formatHex(raw);
  }
  async getNonce(address: Address): Promise<number> {
    const { sdkRpc } = this.getConfluxClients();
    const result = await sdkRpc.getNextNonce(address, 'latest_state');
    return this.toNumber(result);
  }

  async call(params: ChainCallParams): Promise<Hex> {
    const { cfx } = this.getConfluxClients();
    const { to, data } = params;
    const result = await cfx.call({ to, data });
    return this.formatHex(result);
  }

  async batchCall(params: readonly ChainCallParams[]): Promise<Hex[]> {
    if (params.length === 0) {
      return [];
    }

    return this.rpc.batch<Hex>(
      params.map(({ to, data }) => ({
        method: 'cfx_call',
        params: [{ to, data }, 'latest_state'],
      })),
    );
  }

  async readFungibleAssetBalances(address: Address, requests: readonly FungibleAssetBalanceRequest[]): Promise<ReadonlyArray<Hex | null>> {
    if (requests.length === 0) {
      return [];
    }

    const results: Array<Hex | null> = new Array(requests.length).fill(null);
    const nativeIndexes: number[] = [];
    const rpcRequests: Array<{ method: string; params: unknown[] }> = [];
    const responseBindings: Array<{ kind: 'native'; indexes: number[] } | { kind: 'erc20'; index: number }> = [];
    const ownerHex = this.resolveErc20BalanceAddress(address);

    requests.forEach((request, index) => {
      if (request.assetType === 'Native') {
        nativeIndexes.push(index);
        return;
      }

      rpcRequests.push({
        method: 'cfx_call',
        params: [
          {
            to: request.contractAddress,
            data: iface777.encodeFunctionData('balanceOf', [ownerHex]) as Hex,
          },
          'latest_state',
        ],
      });
      responseBindings.push({ kind: 'erc20', index });
    });

    if (nativeIndexes.length > 0) {
      rpcRequests.unshift({ method: 'cfx_getBalance', params: [address, 'latest_state'] });
      responseBindings.unshift({ kind: 'native', indexes: nativeIndexes });
    }

    try {
      const raws = await this.rpc.batch<Hex>(rpcRequests);
      responseBindings.forEach((binding, index) => {
        const raw = raws[index] ?? null;
        if (binding.kind === 'native') {
          binding.indexes.forEach((nativeIndex) => {
            results[nativeIndex] = raw;
          });
          return;
        }

        results[binding.index] = raw;
      });

      return results;
    } catch {
      return Promise.all(
        requests.map(async (request) => {
          try {
            if (request.assetType === 'Native') {
              return await this.getBalance(address);
            }

            return await this.call({
              to: request.contractAddress,
              data: iface777.encodeFunctionData('balanceOf', [ownerHex]) as Hex,
            });
          } catch {
            return null;
          }
        }),
      );
    }
  }

  async signMessage(message: string, signer: ISigner): Promise<string> {
    if (signer.type === 'software') {
      const privateKey = signer.getPrivateKey();
      return PersonalMessage.sign(privateKey, message);
    } else {
      await signer.signWithHardware({
        derivationPath: signer.getDerivationPath(),
        chainType: this.networkType,
        payload: {
          payloadKind: 'message',
          messageKind: 'personal',
          chainType: this.networkType,
          message,
        },
      });

      throw new Error('Hardware signing for Conflux messages is not supported yet.');
    }
  }

  verifyMessage(message: string, signature: string, address: Address): boolean {
    try {
      const decoded = decode(address);
      if (decoded.netId !== this.netId) return false;
      const recoveredPubKey = PersonalMessage.recover(signature, message);
      const recoveredHex = toAccountAddress(computeAddress(recoveredPubKey));
      const expectedHex = toAccountAddress(convertBase32ToHex(address as Base32Address));

      return recoveredHex.toLowerCase() === expectedHex.toLowerCase();
    } catch {
      return false;
    }
  }

  private async resolveNonce(address: Address, override?: number): Promise<number> {
    if (typeof override === 'number') return override;
    return this.getNonce(address);
  }

  private async resolveEpochHeight(override?: number): Promise<number> {
    if (typeof override === 'number') return override;
    const { sdkRpc } = this.getConfluxClients();
    const epoch = await sdkRpc.getEpochNumber('latest_state');
    return this.toNumber(epoch);
  }

  private resolveErc20BalanceAddress(address: Address): string {
    if (address.startsWith('cfx') || address.startsWith('net')) {
      return convertBase32ToHex(address as Base32Address);
    }
    return address;
  }

  private async finalizePreparedTransaction(tx: ConfluxUnsignedTransaction): Promise<ConfluxUnsignedTransaction> {
    const estimate = await this.estimateFee(tx);
    const nonce = await this.resolveNonce(tx.payload.from, tx.payload.nonce);
    const epochHeight = await this.resolveEpochHeight(tx.payload.epochHeight);

    return {
      ...tx,
      payload: {
        ...tx.payload,
        gasLimit: tx.payload.gasLimit ?? estimate.gasLimit,
        gasPrice: tx.payload.gasPrice ?? estimate.gasPrice,
        nonce,
        epochHeight,
        storageLimit: tx.payload.storageLimit ?? estimate.storageLimit,
      },
    };
  }

  private toUnsignedTransaction(payload: ConfluxUnsignedTransactionPayload): ConfluxUnsignedTransaction {
    return {
      chainType: this.networkType,
      payload,
    };
  }

  private toFeeEstimate(payload: ConfluxUnsignedTransactionPayload, gasUsed: bigint, storageCollateralized: bigint, gasPrice: bigint): ConfluxFeeEstimate {
    const gasLimit = payload.gasLimit ? BigInt(payload.gasLimit) : gasUsed;
    const storageLimit = payload.storageLimit ? BigInt(payload.storageLimit) : storageCollateralized;
    const estimatedTotal = gasLimit * gasPrice + storageLimit;

    return {
      chainType: this.networkType,
      gasLimit: `0x${gasLimit.toString(16)}`,
      gasPrice: `0x${gasPrice.toString(16)}`,
      storageLimit: `0x${storageLimit.toString(16)}`,
      estimatedTotal: `0x${estimatedTotal.toString(16)}`,
    };
  }

  /**
   * conflux sdk returns bigint is JSBI not native bigint so we need to format it
   * @param value
   * @returns
   */
  private formatHex(value: unknown): Hex {
    const normalized = this.toBigInt(value);
    return `0x${normalized.toString(16)}` as Hex;
  }

  private toBigInt(value: unknown): bigint {
    if (typeof value === 'bigint') return value;
    if (typeof value === 'number') return BigInt(value);
    if (typeof value === 'string') return BigInt(value);
    if (value && typeof (value as { toString(): string }).toString === 'function') {
      return BigInt((value as { toString(): string }).toString());
    }
    throw new Error(`Unable to convert value '${String(value)}' to bigint`);
  }

  private toNumber(value: unknown): number {
    if (typeof value === 'number') return value;
    if (typeof value === 'bigint') return Number(value);
    if (typeof value === 'string') {
      return value.startsWith('0x') ? Number(BigInt(value)) : Number(value);
    }
    if (value && typeof (value as { toString(): string }).toString === 'function') {
      return this.toNumber((value as { toString(): string }).toString());
    }
    throw new Error(`Unable to convert value '${String(value)}' to number`);
  }
}
