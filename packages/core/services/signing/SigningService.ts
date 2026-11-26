import { ChainRegistry } from '@core/chains';
import type { Database } from '@core/database';
import type { Account } from '@core/database/models/Account';
import type { Address } from '@core/database/models/Address';
import { findNetworkByCaip2ChainId } from '@core/database/models/Network/find';
import { VaultType } from '@core/database/models/Vault/VaultType';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import { CoreError, TX_SIGN_ADDRESS_MISMATCH, TX_SIGN_MESSAGE_FAILED, TX_SIGN_TYPED_DATA_FAILED, TX_SIGN_UNSUPPORTED_NETWORK } from '@core/errors';
import { HARDWARE_WALLET_TYPES } from '@core/hardware/bsim/constants';
import { HardwareWalletRegistry } from '@core/hardware/HardwareWalletRegistry';
import type { AuthService } from '@core/modules/auth';
import { AUTH_REASON, type AuthReason } from '@core/modules/auth/reasons';
import type { CoreEventMap, EventBus } from '@core/modules/eventBus';
import type { EvmSignMessageParameters, EvmSignTypedDataParameters } from '@core/services/transaction/dappTypes';
import { VaultService } from '@core/services/vault';
import { HardwareSigner, SoftwareSigner } from '@core/signers';
import type { HardwareOperationError, ISigner } from '@core/types';
import { NetworkType } from '@core/utils/consts';
import { getBytes, hexlify, Signature, toUtf8Bytes, Wallet } from 'ethers';
import { inject, injectable, optional } from 'inversify';

const isHardwareErrorWithCode = (error: unknown): error is { code: string } => {
  return Boolean(error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string');
};

@injectable()
export class SigningService {
  @inject(CORE_IDENTIFIERS.DB)
  private readonly database!: Database;

  @inject(VaultService)
  private readonly vaultService!: VaultService;

  @inject(HardwareWalletRegistry)
  private readonly hardwareRegistry!: HardwareWalletRegistry;

  @inject(ChainRegistry)
  private readonly chainRegistry!: ChainRegistry;

  @inject(CORE_IDENTIFIERS.AUTH)
  private readonly auth!: AuthService;

  @inject(CORE_IDENTIFIERS.EVENT_BUS)
  @optional()
  private readonly eventBus?: EventBus<CoreEventMap>;

  async getSigner(accountId: string, addressId: string, options: { reason?: AuthReason; signal?: AbortSignal } = {}): Promise<ISigner> {
    const account = await this.findAccount(accountId);
    const address = await this.findAddress(addressId);
    this.assertOwnership(account, address);

    const accountGroup = await account.accountGroup.fetch();
    const vault = await accountGroup.vault.fetch();

    if (vault.type === VaultType.BSIM) {
      return this.resolveHardwareSigner(address, vault.hardwareDeviceId ?? undefined, options.signal);
    }
    if (vault.type === VaultType.HierarchicalDeterministic || vault.type === VaultType.PrivateKey) {
      const password = await this.auth.getPassword({ reason: options.reason ?? AUTH_REASON.SIGN_TX });
      const privateKey = await this.vaultService.getPrivateKey(vault.id, address.id, password);
      return new SoftwareSigner(privateKey);
    }

    throw new Error(`Vault type ${vault.type} does not support signing via SigningService.`);
  }

  async signPersonalMessage(params: { accountId: string; addressId: string; request: EvmSignMessageParameters; signal?: AbortSignal }): Promise<string> {
    const address = await this.findAddress(params.addressId);
    const network = await findNetworkByCaip2ChainId(this.database, address.caip2ChainId);

    if (!network) {
      throw new Error(`Chain ${address.caip2ChainId} is not configured.`);
    }

    if (network.networkType !== NetworkType.Ethereum) {
      throw new CoreError({
        code: TX_SIGN_UNSUPPORTED_NETWORK,
        message: 'SigningService.signPersonalMessage is only supported for Ethereum networks.',
        context: { networkType: network.networkType },
      });
    }

    const expectedFrom = address.address.toLowerCase();
    if (params.request.from.toLowerCase() !== expectedFrom) {
      throw new CoreError({
        code: TX_SIGN_ADDRESS_MISMATCH,
        message: 'SigningService.signPersonalMessage address mismatch.',
        context: { expectedFrom, from: params.request.from },
      });
    }

    const signer = await this.getSigner(params.accountId, params.addressId, { reason: AUTH_REASON.SIGN_PERSONAL_MESSAGE, signal: params.signal });

    const input = typeof params.request.message === 'string' ? params.request.message : params.request.message.raw;
    const isHexBytes = input.length % 2 === 0 && /^0x[0-9a-fA-F]*$/.test(input);

    const messageBytes = isHexBytes ? getBytes(input) : toUtf8Bytes(input);
    const messageHex = hexlify(messageBytes);

    if (signer.type === 'software') {
      const wallet = new Wallet(signer.getPrivateKey());
      return wallet.signMessage(messageBytes);
    }

    const requestId = this.createRequestId();

    try {
      this.eventBus?.emit('hardware-sign/started', {
        requestId,
        accountId: params.accountId,
        addressId: params.addressId,
        networkId: network.id,
      });

      const result = await signer.signWithHardware({
        derivationPath: signer.getDerivationPath(),
        chainType: signer.getChainType(),
        payload: {
          payloadKind: 'message',
          messageKind: 'personal',
          chainType: signer.getChainType(),
          message: messageHex,
        },
        signal: params.signal,
      });

      if (result.resultType === 'typedSignature') {
        return result.signature;
      }
      if (result.resultType === 'signature') {
        return Signature.from({ r: result.r, s: result.s, v: result.v ?? 27 }).serialized;
      }

      throw new Error(`Unsupported hardware resultType: ${String(result.resultType)}`);
    } catch (error) {
      if (params.signal?.aborted) {
        this.eventBus?.emit('hardware-sign/aborted', {
          requestId,
          accountId: params.accountId,
          addressId: params.addressId,
          networkId: network.id,
        });
      } else {
        this.eventBus?.emit('hardware-sign/failed', {
          requestId,
          accountId: params.accountId,
          addressId: params.addressId,
          networkId: network.id,
          error: this.toHardwareOperationError(error),
        });
      }

      if (isHardwareErrorWithCode(error)) {
        throw error;
      }
      if (error instanceof CoreError) throw error;
      throw new CoreError({
        code: TX_SIGN_MESSAGE_FAILED,
        message: 'Failed to sign personal message.',
        cause: error,
        context: { signerType: signer.type },
      });
    }
  }

  async signTypedDataV4(params: { accountId: string; addressId: string; request: EvmSignTypedDataParameters; signal?: AbortSignal }): Promise<string> {
    const address = await this.findAddress(params.addressId);
    const network = await findNetworkByCaip2ChainId(this.database, address.caip2ChainId);

    if (!network) {
      throw new Error(`Chain ${address.caip2ChainId} is not configured.`);
    }

    if (network.networkType !== NetworkType.Ethereum) {
      throw new CoreError({
        code: TX_SIGN_UNSUPPORTED_NETWORK,
        message: 'SigningService.signTypedDataV4 is only supported for Ethereum networks.',
        context: { networkType: network.networkType },
      });
    }

    const expectedFrom = address.address.toLowerCase();
    if (params.request.from.toLowerCase() !== expectedFrom) {
      throw new CoreError({
        code: TX_SIGN_ADDRESS_MISMATCH,
        message: 'SigningService.signTypedDataV4 address mismatch.',
        context: { expectedFrom, from: params.request.from },
      });
    }

    const signer = await this.getSigner(params.accountId, params.addressId, { reason: AUTH_REASON.SIGN_TYPED_DATA_V4, signal: params.signal });
    // ethers signTypedData expects "types" WITHOUT EIP712Domain (it is derived from domain internally).
    const { EIP712Domain: _ignored, ...types } = params.request.typedData.types;

    if (signer.type === 'software') {
      const wallet = new Wallet(signer.getPrivateKey());
      return wallet.signTypedData(params.request.typedData.domain, types, params.request.typedData.message);
    }

    const requestId = this.createRequestId();

    try {
      this.eventBus?.emit('hardware-sign/started', {
        requestId,
        accountId: params.accountId,
        addressId: params.addressId,
        networkId: network.id,
      });

      const result = await signer.signWithHardware({
        derivationPath: signer.getDerivationPath(),
        chainType: signer.getChainType(),
        payload: {
          payloadKind: 'message',
          messageKind: 'typedData',
          chainType: signer.getChainType(),
          domain: params.request.typedData.domain,
          types,
          message: params.request.typedData.message,
        },
        signal: params.signal,
      });

      if (result.resultType === 'typedSignature') {
        return result.signature;
      }
      if (result.resultType === 'signature') {
        return Signature.from({ r: result.r, s: result.s, v: result.v ?? 27 }).serialized;
      }

      throw new Error(`Unsupported hardware resultType: ${String(result.resultType)}`);
    } catch (error) {
      if (params.signal?.aborted) {
        this.eventBus?.emit('hardware-sign/aborted', {
          requestId,
          accountId: params.accountId,
          addressId: params.addressId,
          networkId: network.id,
        });
      } else {
        this.eventBus?.emit('hardware-sign/failed', {
          requestId,
          accountId: params.accountId,
          addressId: params.addressId,
          networkId: network.id,
          error: this.toHardwareOperationError(error),
        });
      }

      // Preserve legacy BSIM UX: bubble up hardware errors (with error code) so UI can route/handle them (e.g. hardware unavailable / cancel).
      if (isHardwareErrorWithCode(error)) {
        throw error;
      }
      if (error instanceof CoreError) throw error;
      throw new CoreError({
        code: TX_SIGN_TYPED_DATA_FAILED,
        message: 'Failed to sign typed data (v4).',
        cause: error,
        context: { signerType: signer.type },
      });
    }
  }
  private async findAccount(accountId: string): Promise<Account> {
    try {
      return await this.database.get<Account>(TableName.Account).find(accountId);
    } catch {
      throw new Error(`Account ${accountId} not found.`);
    }
  }

  private async findAddress(addressId: string): Promise<Address> {
    try {
      return await this.database.get<Address>(TableName.Address).find(addressId);
    } catch {
      throw new Error(`Address ${addressId} not found.`);
    }
  }

  private assertOwnership(account: Account, address: Address): void {
    if (address.account.id !== account.id) {
      throw new Error('Address does not belong to the provided account.');
    }
  }

  private async resolveHardwareSigner(address: Address, hardwareId: string | undefined, signal?: AbortSignal): Promise<HardwareSigner> {
    const adapter = this.hardwareRegistry.get(HARDWARE_WALLET_TYPES.BSIM, hardwareId) ?? this.hardwareRegistry.get(HARDWARE_WALLET_TYPES.BSIM);
    if (!adapter) {
      throw new Error('No BSIM hardware wallet adapter is registered.');
    }

    const chain = this.chainRegistry.getByCaip2ChainId(address.caip2ChainId);
    if (!chain) throw new Error(`Chain ${address.caip2ChainId} is not registered.`);
    const derivationPath = address.derivationPath;
    if (!derivationPath) {
      throw new Error('Hardware account derivation path is missing.');
    }

    await adapter.connect({ deviceIdentifier: hardwareId, signal });
    const hardwareAddress = await adapter.deriveAddress(derivationPath, chain.networkType);
    if (chain.getAddressComparisonKey(hardwareAddress) !== chain.getAddressComparisonKey(address.address)) {
      throw new CoreError({
        code: TX_SIGN_ADDRESS_MISMATCH,
        message: 'Hardware key does not control the selected address.',
        context: { addressId: address.id, caip2ChainId: address.caip2ChainId },
      });
    }

    return new HardwareSigner({
      wallet: adapter,
      derivationPath,
      chainType: chain.networkType,
    });
  }

  private createRequestId(): string {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  private toHardwareOperationError(error: unknown): HardwareOperationError {
    const messageCandidate = error instanceof Error ? error.message : (error as { message?: unknown } | null)?.message;
    const message = typeof messageCandidate === 'string' && messageCandidate.trim() !== '' ? messageCandidate : String(error);

    const codeCandidate = (error as { code?: unknown } | null)?.code;
    const code = typeof codeCandidate === 'string' && codeCandidate.trim() !== '' ? codeCandidate : 'UNKNOWN';

    const detailsCandidate = (error as { details?: unknown } | null)?.details;
    const details =
      detailsCandidate && typeof detailsCandidate === 'object' && !Array.isArray(detailsCandidate) ? (detailsCandidate as Record<string, unknown>) : undefined;

    const reasonCandidate = details?.reason;
    const reason = typeof reasonCandidate === 'string' ? reasonCandidate : undefined;

    return { code, message, reason, details };
  }
}
