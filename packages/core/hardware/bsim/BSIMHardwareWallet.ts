import type {
  Address,
  ChainType,
  HardwareAccount,
  HardwareConnectOptions,
  HardwareOperationOptions,
  HardwareWalletCapabilities,
  Hex,
  IBSIMWallet,
  IHardwareSigner,
} from '@core/types';
import { NetworkType } from '@core/utils/consts';
import { Platform } from 'react-native';
import { createAsyncQueue, createWallet, type DeriveKeyParams, type PubkeyRecord, type Wallet, type WalletOptions } from 'react-native-bsim';
import { BSIM_ACCOUNT_LIMIT, BSIM_ERROR_CANCEL, EVM_CHAIN_ERROR } from './constants';
import { assertAbortable, BSIMHardwareError, createAbortError, normalizeError as normalizeErrorUtil } from './errors';
import * as ethereum from './ethereum';
import type { BSIMAdapterOptions, RetryOptions } from './types';
import { type BSIMPublicKey, parsePublicKey } from './utils';

function getChain(chainType: ChainType) {
  if (chainType === NetworkType.Ethereum) return ethereum;
  throw new BSIMHardwareError('CHAIN_UNSUPPORTED', EVM_CHAIN_ERROR, { chainType });
}

/**
 * Returns default retry timeout based on platform
 * iOS Bluetooth connection is slower and needs more time
 */
const getDefaultRetryTimeout = (): number => {
  return Platform.OS === 'ios' ? 60000 : 30000;
};

/**
 * BSIM Hardware Wallet Adapter
 * Implements IHardwareWallet and IBSIMWallet interfaces for BSIM card integration
 */
export class BSIMHardwareWallet implements IBSIMWallet {
  readonly id: string;
  readonly type = 'bsim' as const;

  private wallet: Wallet | null = null;
  private connected = false;
  private capabilities: HardwareWalletCapabilities = { type: 'bsim' };
  private readonly factory: (options: WalletOptions) => Wallet;
  private readonly baseOptions: Pick<WalletOptions, 'idleTimeoutMs' | 'logger'>;
  private readonly queue = createAsyncQueue();

  private lastTransport: 'apdu' | 'ble' | undefined;
  private lastDeviceIdentifier: string | undefined;

  constructor(options: BSIMAdapterOptions = {}) {
    this.id = options.id ?? 'bsim-adapter';
    this.factory = options.walletFactory ?? createWallet;
    this.baseOptions = options.walletOptions ?? {};
  }

  async connect(options?: HardwareConnectOptions): Promise<void> {
    const transport = this.resolveConnectTransport(options);

    const deviceIdentifier = this.normalizeDeviceIdentifier(options);

    const normalizedOptions: HardwareConnectOptions = {
      ...options,
      transport,
      deviceIdentifier,
    };

    const canReuse = this.connected && this.wallet && this.lastTransport === transport && this.lastDeviceIdentifier === deviceIdentifier;

    if (canReuse) {
      try {
        await this.runWithAbort(normalizedOptions.signal, async () => this.ensureHardwareReady(normalizedOptions.signal));
        return;
      } catch {
        this.resetConnection();
      }
    } else if (this.connected || this.wallet) {
      this.resetConnection();
    }

    this.wallet = this.factory({ ...this.baseOptions, ...this.buildTransportOptions(normalizedOptions) });
    this.lastTransport = transport;
    this.lastDeviceIdentifier = deviceIdentifier;

    try {
      await this.runWithAbort(normalizedOptions.signal, async () => {
        const wallet = this.wallet;
        if (!wallet) {
          throw new BSIMHardwareError('NOT_CONNECTED', 'BSIM wallet has not been connected.');
        }
        await wallet.getVersion();
        this.connected = true;
      });
    } catch (error) {
      this.handleOperationError(error);
    }
  }

  async disconnect(): Promise<void> {
    this.resetConnection();
  }

  async isConnected(): Promise<boolean> {
    return this.connected;
  }

  getCapabilities(): HardwareWalletCapabilities {
    return this.capabilities;
  }

  private async listPublicKeys(coinType: number): Promise<BSIMPublicKey[]> {
    const records = await this.runSdkCall((wallet) => wallet.exportPubkeys());

    // Slot zero is reserved. Other coins can occupy slots between accounts.
    return records
      .filter((record) => record.index > 0 && record.coinType === coinType)
      .sort((a, b) => a.index - b.index)
      .map(parsePublicKey);
  }

  async listAccounts(chainType: ChainType): Promise<HardwareAccount[]> {
    const chain = getChain(chainType);
    await this.ensureHardwareReady();
    const keys = await this.listPublicKeys(chain.keyParams.coinType);
    return keys.map(chain.toAccount);
  }

  async deriveAccount(targetIndex: number, chainType: ChainType): Promise<HardwareAccount> {
    const chain = getChain(chainType);
    if (targetIndex >= BSIM_ACCOUNT_LIMIT) {
      throw new BSIMHardwareError('ACCOUNT_LIMIT', `BSIM only supports ${BSIM_ACCOUNT_LIMIT} accounts.`);
    }

    await this.ensureHardwareReady();
    let keys = await this.listPublicKeys(chain.keyParams.coinType);
    if (targetIndex >= keys.length) {
      for (let index = keys.length; index <= targetIndex; index++) {
        await this.runSdkCall((wallet) => wallet.deriveKey(chain.keyParams));
      }
      keys = await this.listPublicKeys(chain.keyParams.coinType);
    }

    const key = keys[targetIndex];
    if (!key) {
      throw new BSIMHardwareError('ACCOUNT_NOT_FOUND', `Unable to locate BSIM account at index ${targetIndex}.`);
    }
    return chain.toAccount(key, targetIndex);
  }

  async getSigner(address: Address, chainType: ChainType): Promise<IHardwareSigner | null> {
    const chain = getChain(chainType);
    const wallet = this.requireWallet();
    const keys = await this.listPublicKeys(chain.keyParams.coinType);

    return chain.createSigner(address, keys, (key, digest, signal) => this.signDigest(wallet, key, digest, signal));
  }

  private async signDigest(wallet: Wallet, { coinType, index }: BSIMPublicKey, digest: Hex, signal?: AbortSignal) {
    // A card slot belongs to the device that exported the key.
    if (wallet !== this.requireWallet()) throw createAbortError();
    await this.verifyBpinGracefully(signal);

    return this.retryWithTimeout(
      () =>
        this.runSdkCall((current) => {
          if (current !== wallet) throw createAbortError();
          return current.signMessage({ hash: digest, coinType, index });
        }, signal),
      { signal },
    );
  }

  private runExclusive<T>(operation: () => Promise<T>): Promise<T> {
    return this.queue.enqueue(operation);
  }

  private delay(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      assertAbortable(signal);

      const timeout = setTimeout(() => {
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
        resolve();
      }, ms);

      const onAbort = () => {
        clearTimeout(timeout);
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
        reject(createAbortError());
      };

      if (signal) {
        signal.addEventListener('abort', onAbort);
      }
    });
  }

  /**
   * Retries an operation with a fixed delay until success or timeout.
   * Each retry is separated by delayMs. If the operation is aborted via signal,
   * throws immediately without further retries.
   *
   * Default timeout: Android 30s, iOS 60s (Bluetooth connection is slower on iOS)
   */
  private async retryWithTimeout<T>(operation: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
    const { maxAttempts = Number.POSITIVE_INFINITY, delayMs = 1000, timeoutMs = getDefaultRetryTimeout(), signal } = options;

    const deadline = Date.now() + timeoutMs;
    let lastError: unknown;
    let attempt = 0;

    while (Date.now() < deadline && attempt < maxAttempts) {
      assertAbortable(signal);
      attempt++;

      try {
        return await operation();
      } catch (error) {
        if (error instanceof BSIMHardwareError && error.code === BSIM_ERROR_CANCEL) {
          throw error;
        }
        lastError = error;

        // If there's time left and haven't reached max attempts, delay before retry
        if (Date.now() + delayMs < deadline && attempt < maxAttempts) {
          await this.delay(delayMs, signal);
        }
      }
    }

    // Timeout reached, throw the last error with timeout context
    const code = typeof (lastError as any)?.code === 'string' ? (lastError as any).code : 'TIMEOUT';
    const originalMessage = (lastError as Error)?.message ?? 'Unknown error';
    throw new BSIMHardwareError(code, `Operation timed out after ${timeoutMs}ms: ${originalMessage}`);
  }

  async verifyBpin(options?: HardwareOperationOptions): Promise<void> {
    const wallet = await this.ensureHardwareReady(options?.signal);
    if (wallet !== this.wallet) throw createAbortError();
    await this.runSdkCall((current) => current.verifyBpin(), options?.signal);
  }

  async updateBpin(options?: HardwareOperationOptions): Promise<'ok'> {
    await this.ensureHardwareReady(options?.signal);
    return this.runSdkCall((wallet) => wallet.updateBpin(), options?.signal);
  }

  async getIccid(options?: HardwareOperationOptions): Promise<string> {
    await this.ensureHardwareReady(options?.signal);
    return this.runSdkCall((wallet) => wallet.getIccid(), options?.signal);
  }

  async getVersion(options?: HardwareOperationOptions): Promise<string> {
    await this.ensureHardwareReady(options?.signal);
    return this.runSdkCall((wallet) => wallet.getVersion(), options?.signal);
  }

  /**
   * Backs up the seed from BSIM card with automatic retry on failure.
   * Retries every 1 second until timeout (Android: 30s, iOS: 60s).
   */
  async backupSeed(params: Parameters<Wallet['backupSeed']>[0], options?: HardwareOperationOptions): Promise<string> {
    await this.verifyBpinGracefully(options?.signal);
    return this.retryWithTimeout(() => this.runSdkCall((wallet) => wallet.backupSeed(params), options?.signal), {
      delayMs: 1000,
      signal: options?.signal,
    });
  }

  async restoreSeed(params: Parameters<Wallet['restoreSeed']>[0], options?: HardwareOperationOptions): Promise<'ok'> {
    await this.verifyBpinGracefully(options?.signal);
    return this.runSdkCall((wallet) => wallet.restoreSeed(params), options?.signal);
  }

  async exportPubkeys(options?: HardwareOperationOptions): Promise<PubkeyRecord[]> {
    await this.ensureHardwareReady(options?.signal);
    return this.runSdkCall((wallet) => wallet.exportPubkeys(), options?.signal);
  }

  async deriveKey(params: DeriveKeyParams, options?: HardwareOperationOptions): Promise<void> {
    await this.ensureHardwareReady(options?.signal);
    await this.runSdkCall((wallet) => wallet.deriveKey(params), options?.signal);
  }

  private requireWallet(): Wallet {
    if (!this.connected || !this.wallet) {
      throw new BSIMHardwareError('NOT_CONNECTED', 'BSIM wallet has not been connected.');
    }
    return this.wallet;
  }

  private async verifyBpinGracefully(signal?: AbortSignal): Promise<void> {
    try {
      await this.verifyBpin({ signal });
    } catch (error) {
      if (!(error instanceof BSIMHardwareError) || error.code !== 'A000') {
        throw error;
      }
    }
  }

  private async ensureHardwareReady(signal?: AbortSignal): Promise<Wallet> {
    const wallet = this.requireWallet();
    assertAbortable(signal);
    try {
      await this.runExclusive(() => wallet.getVersion());
      return wallet;
    } catch (error) {
      this.handleOperationError(error);
    }
  }

  private resolveConnectTransport(options?: HardwareConnectOptions): 'apdu' | 'ble' {
    if (options?.transport === 'apdu' || options?.transport === 'ble') {
      return options.transport;
    }
    return Platform.OS === 'ios' ? 'ble' : 'apdu';
  }

  private normalizeDeviceIdentifier(options?: HardwareConnectOptions): string | undefined {
    const value = options?.deviceIdentifier?.trim();
    return value ? value : undefined;
  }

  private buildTransportOptions(options?: HardwareConnectOptions): WalletOptions {
    const transport = this.resolveConnectTransport(options);
    const deviceIdentifier = this.normalizeDeviceIdentifier(options);

    if (transport === 'ble') {
      return { transports: [{ kind: 'ble', options: { deviceId: deviceIdentifier } }] };
    }

    return { transports: [{ kind: 'apdu' }] };
  }

  /**
   * Runs a task with AbortSignal support for cancellation.
   */
  private async runWithAbort<T>(signal: AbortSignal | undefined, task: () => Promise<T>): Promise<T> {
    assertAbortable(signal);
    if (!signal) return task();
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        signal.removeEventListener('abort', onAbort);
        reject(createAbortError());
      };
      signal.addEventListener('abort', onAbort);
      task()
        .then((result) => {
          signal.removeEventListener('abort', onAbort);
          resolve(result);
        })
        .catch((error) => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        });
    });
  }

  private async runSdkCall<T>(operation: (wallet: Wallet) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const wallet = this.requireWallet();
    return this.runWithAbort(signal, async () => {
      try {
        return await this.runExclusive(() => operation(wallet));
      } catch (error) {
        this.handleOperationError(error);
      }
    });
  }

  private normalizeError(error: unknown): BSIMHardwareError {
    return normalizeErrorUtil(error);
  }

  private handleOperationError(error: unknown): never {
    const normalized = this.normalizeError(error);
    throw normalized;
  }

  private resetConnection(): void {
    this.wallet = null;
    this.connected = false;
    this.lastTransport = undefined;
    this.lastDeviceIdentifier = undefined;
  }
}
