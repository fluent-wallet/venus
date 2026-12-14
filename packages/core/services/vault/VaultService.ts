import { ChainRegistry } from '@core/chains';
import type { Database } from '@core/database';
import type { Account } from '@core/database/models/Account';
import type { AccountGroup } from '@core/database/models/AccountGroup';
import type { Address } from '@core/database/models/Address';
import type { AddressBook } from '@core/database/models/AddressBook';
import type { Network } from '@core/database/models/Network';
import { findNetworkByCaip2ChainId } from '@core/database/models/Network/find';
import type { Signature } from '@core/database/models/Signature';
import type { Tx } from '@core/database/models/Tx';
import type { TxExtra } from '@core/database/models/TxExtra';
import type { TxPayload } from '@core/database/models/TxPayload';
import type { Vault } from '@core/database/models/Vault';
import VaultSourceType from '@core/database/models/Vault/VaultSourceType';
import { VaultType } from '@core/database/models/Vault/VaultType';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import { HARDWARE_WALLET_TYPES } from '@core/hardware/bsim/constants';
import type { CoreEventMap, EventBus } from '@core/modules/eventBus';
import type { CryptoTool } from '@core/types/crypto';
import { addHexPrefix, stripHexPrefix } from '@core/utils/base';
import { generateMnemonic } from '@core/utils/hdkey';
import { type Model, Q } from '@nozbe/watermelondb';
import { Mnemonic } from 'ethers';
import { inject, injectable, optional } from 'inversify';
import { getGroupedAccountNickname } from '../account/naming';
import { AddressService } from '../address/AddressService';
import { AccountPermissionService } from '../connection/AccountPermissionService';
import { SiteConnectionService } from '../connection/SiteConnectionService';
import { HardwareWalletService } from '../hardware/HardwareWalletService';
import { VAULT_ACCOUNT_PREFIX, VAULT_DEFAULTS, VAULT_GROUP_LABEL } from './constants';
import type { CreateBSIMVaultInput, CreateHDVaultInput, CreatePrivateKeyVaultInput, CreatePublicAddressVaultInput, DeleteVaultPlan, IVault } from './types';
import { verifyVaultPassword } from './verifyVaultPassword';

@injectable()
export class VaultService {
  @inject(CORE_IDENTIFIERS.DB)
  private readonly database!: Database;

  @inject(CORE_IDENTIFIERS.CRYPTO_TOOL)
  private readonly cryptoTool!: CryptoTool;

  @inject(HardwareWalletService)
  private readonly hardwareWalletService!: HardwareWalletService;

  @inject(AddressService)
  private readonly addressService!: AddressService;

  @inject(ChainRegistry)
  private readonly chainRegistry!: ChainRegistry;

  @inject(SiteConnectionService) private readonly siteConnections!: SiteConnectionService;
  @inject(AccountPermissionService) private readonly accountPermissions!: AccountPermissionService;
  @inject(CORE_IDENTIFIERS.EVENT_BUS) @optional() private readonly eventBus?: EventBus<CoreEventMap>;

  private async toInterface(vault: Vault, accountGroupId?: string): Promise<IVault> {
    const group = accountGroupId ? await this.database.get<AccountGroup>(TableName.AccountGroup).find(accountGroupId) : await vault.getAccountGroup();

    return {
      id: vault.id,
      type: vault.type,
      device: vault.device,
      hardwareDeviceId: vault.hardwareDeviceId ?? null,
      isBackup: vault.isBackup,
      source: vault.source,
      isGroup: vault.isGroup,
      accountGroupId: group.id,
    };
  }

  private async isFirstVault(): Promise<boolean> {
    const count = await this.database.get<Vault>(TableName.Vault).query().fetchCount();
    return count === 0;
  }

  private async countVaultsOfType(type: VaultType): Promise<number> {
    return this.database.get<Vault>(TableName.Vault).query(Q.where('type', type)).fetchCount();
  }

  private async fetchNetworks(): Promise<Network[]> {
    const networks = await this.database.get<Network>(TableName.Network).query().fetch();
    if (!networks.length) {
      throw new Error('No networks configured for vault creation.');
    }
    return networks;
  }

  private createAccountGroupRecord(vaultRecord: Vault, type: VaultType, index: number) {
    return this.database.get<AccountGroup>(TableName.AccountGroup).prepareCreate((record) => {
      record.nickname = `${VAULT_GROUP_LABEL[type]} - ${index + 1}`;
      record.hidden = false;
      record.vault.set(vaultRecord);
    });
  }

  private createAccountRecord(accountGroup: AccountGroup, nickname: string, params: { index: number; hidden?: boolean; selected?: boolean }) {
    const { index, hidden = false, selected = false } = params;
    return this.database.get<Account>(TableName.Account).prepareCreate((record) => {
      record.nickname = nickname;
      record.index = index;
      record.hidden = hidden;
      record.selected = selected;
      record.accountGroup.set(accountGroup);
    });
  }

  // Future direction:
  // consider storing a secret fingerprint on Vault so duplicate checks
  // can avoid decrypting existing secrets and keep auth timing unchanged.
  async hasExistingSecretImport(params: { mnemonic?: string; privateKey?: string; password: string }): Promise<boolean> {
    const mnemonic = params.mnemonic?.trim();
    const privateKey = params.privateKey?.trim();
    const password = params.password;

    if (privateKey) {
      const inputPrivateKeyHex = addHexPrefix(stripHexPrefix(privateKey).toLowerCase());
      const privateKeyVaults = await this.database.get<Vault>(TableName.Vault).query(Q.where('type', VaultType.PrivateKey)).fetch();

      for (const vault of privateKeyVaults) {
        if (!vault.data) continue;

        try {
          const storedPrivateKey = await this.cryptoTool.decrypt<string>(vault.data, password);
          const storedPrivateKeyHex = addHexPrefix(stripHexPrefix(storedPrivateKey.trim()).toLowerCase());
          if (storedPrivateKeyHex === inputPrivateKeyHex) {
            return true;
          }
        } catch {
          // Skip unreadable records. Duplicate detection should not fail the whole import flow.
        }
      }

      return false;
    }

    if (mnemonic) {
      const inputMnemonicPhrase = Mnemonic.fromPhrase(mnemonic).phrase;
      const hdVaults = await this.database.get<Vault>(TableName.Vault).query(Q.where('type', VaultType.HierarchicalDeterministic)).fetch();

      for (const vault of hdVaults) {
        if (!vault.data) continue;

        try {
          const storedMnemonic = await this.cryptoTool.decrypt<string>(vault.data, password);
          const storedMnemonicPhrase = Mnemonic.fromPhrase(storedMnemonic).phrase;
          if (storedMnemonicPhrase === inputMnemonicPhrase) {
            return true;
          }
        } catch {
          // Skip unreadable records. Duplicate detection should not fail the whole import flow.
        }
      }

      return false;
    }

    return false;
  }

  async verifyPassword(password: string): Promise<boolean> {
    return verifyVaultPassword({ database: this.database, cryptoTool: this.cryptoTool, password });
  }

  /**
   * Create or import an HD wallet.
   */
  async createHDVault(input: CreateHDVaultInput): Promise<IVault> {
    const networks = await this.fetchNetworks();

    const mnemonic = input.mnemonic ?? generateMnemonic();
    const isImport = Boolean(input.mnemonic);

    const [encryptedMnemonic, addressEntries] = await Promise.all([
      this.cryptoTool.encrypt(mnemonic, input.password),
      Promise.all(
        networks.map(async (network) => {
          const chain = this.chainRegistry.getByCaip2ChainId(network.caip2ChainId);
          if (!chain) throw new Error(`Chain ${network.caip2ChainId} is not registered.`);
          return [network.caip2ChainId, await chain.deriveMnemonicAccount(mnemonic, 0)] as const;
        }),
      ),
    ]);
    const addressesByChain = new Map(addressEntries);

    const { vaultRecord, accountGroup } = await this.database.write(async () => {
      const [isFirstVault, sameTypeCount] = await Promise.all([this.isFirstVault(), this.countVaultsOfType(VaultType.HierarchicalDeterministic)]);

      const vaultRecord = this.database.get<Vault>(TableName.Vault).prepareCreate((record) => {
        record.type = VaultType.HierarchicalDeterministic;
        record.device = VAULT_DEFAULTS.DEVICE;
        record.hardwareDeviceId = null;
        record.data = encryptedMnemonic;
        record.cfxOnly = false;
        record.isBackup = isImport;
        record.source = isImport ? VaultSourceType.IMPORT_BY_USER : VaultSourceType.CREATE_BY_WALLET;
      });

      const accountGroup = this.createAccountGroupRecord(vaultRecord, VaultType.HierarchicalDeterministic, sameTypeCount);

      const defaultNickname = getGroupedAccountNickname(0);
      const account = this.createAccountRecord(accountGroup, input.accountNickname ?? defaultNickname, {
        index: 0,
        selected: isFirstVault,
      });

      const addresses = await this.addressService.prepareAddresses(account, networks, async (chain) => addressesByChain.get(chain.caip2ChainId)!);

      await this.database.batch(vaultRecord, accountGroup, account, ...addresses);

      return { vaultRecord, accountGroup };
    });

    return this.toInterface(vaultRecord, accountGroup.id);
  }

  /**
   * import a private key vault.
   */
  async createPrivateKeyVault(input: CreatePrivateKeyVaultInput): Promise<IVault> {
    const networks = await this.fetchNetworks();

    const encryptedKey = await this.cryptoTool.encrypt(input.privateKey, input.password);

    const { vaultRecord, accountGroup } = await this.database.write(async () => {
      const [isFirstVault, sameTypeCount] = await Promise.all([this.isFirstVault(), this.countVaultsOfType(VaultType.PrivateKey)]);

      const vaultRecord = this.database.get<Vault>(TableName.Vault).prepareCreate((record) => {
        record.type = VaultType.PrivateKey;
        record.device = VAULT_DEFAULTS.DEVICE;
        record.data = encryptedKey;
        record.cfxOnly = false;
        record.isBackup = true;
        record.source = VaultSourceType.IMPORT_BY_USER;
      });

      const accountGroup = this.createAccountGroupRecord(vaultRecord, VaultType.PrivateKey, sameTypeCount);

      const defaultNickname = `${VAULT_ACCOUNT_PREFIX[VaultType.PrivateKey]} - ${sameTypeCount + 1}`;
      const account = this.createAccountRecord(accountGroup, input.accountNickname ?? defaultNickname, {
        index: 0,
        selected: isFirstVault,
      });

      const addresses = await this.addressService.prepareAddresses(account, networks, async (chain) => ({
        address: chain.getAddressFromPrivateKey(input.privateKey),
        derivationPath: null,
      }));

      await this.database.batch(vaultRecord, accountGroup, account, ...addresses);

      return { vaultRecord, accountGroup };
    });

    return this.toInterface(vaultRecord, accountGroup.id);
  }

  /**
   * Import a BSIM wallet
   */
  async createBSIMVault(input: CreateBSIMVaultInput): Promise<IVault> {
    let resolvedAccounts = input.accounts;
    let resolvedHardwareDeviceId = input.hardwareDeviceId;

    if (!resolvedAccounts) {
      const result = await this.hardwareWalletService.connectAndList(HARDWARE_WALLET_TYPES.BSIM, input.connectOptions);
      resolvedAccounts = [...result.accounts].sort((a, b) => a.index - b.index).slice(0, 1);
      resolvedHardwareDeviceId = resolvedHardwareDeviceId ?? result.deviceId;
    }

    if (!resolvedAccounts.length) {
      throw new Error('BSIM vault requires at least one account.');
    }

    const networks = await this.fetchNetworks();
    let bsimMarker = 'BSIM Wallet';
    if (typeof input.password === 'string' && input.password.length > 0) {
      bsimMarker = await this.cryptoTool.encrypt('BSIM Wallet', input.password);
    }

    const accountsToImport = resolvedAccounts;

    const { vaultRecord, accountGroup } = await this.database.write(async () => {
      const [isFirstVault, sameTypeCount] = await Promise.all([this.isFirstVault(), this.countVaultsOfType(VaultType.BSIM)]);

      const vaultRecord = this.database.get<Vault>(TableName.Vault).prepareCreate((record) => {
        record.type = VaultType.BSIM;
        record.device = VAULT_DEFAULTS.DEVICE;
        record.hardwareDeviceId = resolvedHardwareDeviceId ?? null;
        record.data = bsimMarker;
        record.cfxOnly = false;
        record.isBackup = false;
        record.source = VaultSourceType.CREATE_BY_WALLET;
      });

      const accountGroup = this.createAccountGroupRecord(vaultRecord, VaultType.BSIM, sameTypeCount);

      const accountRecords: Account[] = [];
      const addressRecords: Address[] = [];

      for (let idx = 0; idx < accountsToImport.length; idx += 1) {
        const { index, publicKey, derivationPath } = accountsToImport[idx];

        const nickname = getGroupedAccountNickname(index);
        const account = this.createAccountRecord(accountGroup, nickname, {
          index,
          selected: isFirstVault && idx === 0,
        });
        const addresses = await this.addressService.prepareAddresses(account, networks, async (chain) => ({
          address: chain.getAddressFromPublicKey(publicKey),
          derivationPath,
        }));

        accountRecords.push(account);
        addressRecords.push(...addresses);
      }

      await this.database.batch(vaultRecord, accountGroup, ...accountRecords, ...addressRecords);

      return { vaultRecord, accountGroup };
    });

    return this.toInterface(vaultRecord, accountGroup.id);
  }

  /**
   * Import a public address
   */
  async createPublicAddressVault(input: CreatePublicAddressVaultInput): Promise<IVault> {
    const network = await findNetworkByCaip2ChainId(this.database, input.caip2ChainId);
    if (!network) throw new Error(`Chain ${input.caip2ChainId} is not configured.`);

    const { vaultRecord, accountGroup } = await this.database.write(async () => {
      const [isFirstVault, sameTypeCount] = await Promise.all([this.isFirstVault(), this.countVaultsOfType(VaultType.PublicAddress)]);

      const vaultRecord = this.database.get<Vault>(TableName.Vault).prepareCreate((record) => {
        record.type = VaultType.PublicAddress;
        record.device = VAULT_DEFAULTS.DEVICE;
        record.hardwareDeviceId = null;
        record.data = input.address;
        record.cfxOnly = false;
        record.isBackup = false;
        record.source = VaultSourceType.IMPORT_BY_USER;
      });

      const accountGroup = this.createAccountGroupRecord(vaultRecord, VaultType.PublicAddress, sameTypeCount);

      const defaultNickname = `${VAULT_ACCOUNT_PREFIX[VaultType.PublicAddress]} - ${sameTypeCount + 1}`;
      const account = this.createAccountRecord(accountGroup, input.accountNickname ?? defaultNickname, {
        index: 0,
        selected: isFirstVault,
      });

      const addresses = await this.addressService.prepareAddresses(account, [network], async (chain) => ({
        address: chain.parseAddress(input.address),
        derivationPath: null,
      }));

      await this.database.batch(vaultRecord, accountGroup, account, ...addresses);

      return { vaultRecord, accountGroup };
    });

    return this.toInterface(vaultRecord, accountGroup.id);
  }

  /**
   * Get the mnemonic phrase for an HD vault.
   * @throws {Error} If vault is not HD type or data is missing
   */
  async getMnemonic(vaultId: string, password: string): Promise<string> {
    const vault = await this.database.get<Vault>(TableName.Vault).find(vaultId);
    return this.getDecryptedMnemonic(vault, password);
  }

  /**
   * Get the private key for a specific address.
   * Works with HD vaults (derives key) and PrivateKey vaults (decrypts stored key).
   * @throws {Error} If vault type doesn't support private key export (e.g. BSIM)
   */
  async getPrivateKey(vaultId: string, addressId: string, password: string): Promise<string> {
    const [vault, address] = await Promise.all([
      this.database.get<Vault>(TableName.Vault).find(vaultId),
      this.database.get<Address>(TableName.Address).find(addressId),
    ]);

    const account = await address.account.fetch();
    const accountGroup = await account.accountGroup.fetch();
    if (accountGroup.vault.id !== vault.id) {
      throw new Error('Address does not belong to the provided vault.');
    }

    if (vault.type === VaultType.PrivateKey) {
      if (!vault.data) throw new Error('Vault data is missing.');
      return this.cryptoTool.decrypt<string>(vault.data, password);
    }

    if (vault.type === VaultType.HierarchicalDeterministic) {
      const derivationPath = address.derivationPath;
      if (!derivationPath) throw new Error('Mnemonic address derivation path is missing.');
      const mnemonic = await this.getDecryptedMnemonic(vault, password);
      const chain = this.chainRegistry.getByCaip2ChainId(address.caip2ChainId);
      if (!chain) throw new Error(`Chain ${address.caip2ChainId} is not registered.`);
      return chain.derivePrivateKey(mnemonic, derivationPath);
    }

    throw new Error(`Vault type ${vault.type} does not expose a private key.`);
  }

  private async getDecryptedMnemonic(vault: Vault, password: string): Promise<string> {
    if (vault.type !== VaultType.HierarchicalDeterministic) {
      throw new Error('Mnemonic is only available for HD vaults.');
    }
    if (!vault.data) {
      throw new Error('Vault data is missing.');
    }
    return this.cryptoTool.decrypt<string>(vault.data, password);
  }

  async listVaults(): Promise<IVault[]> {
    const vaults = await this.database.get<Vault>(TableName.Vault).query().fetch();
    return Promise.all(vaults.map((vault) => this.toInterface(vault)));
  }

  async hasAnyVault(): Promise<boolean> {
    const count = await this.database.get<Vault>(TableName.Vault).query().fetchCount();
    return count > 0;
  }

  private getUniqueIds(ids: Array<string | null | undefined>): string[] {
    return Array.from(new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0)));
  }

  private async queryByIds<TRecord extends Model>(tableName: TableName, columnName: string, ids: Array<string | null | undefined>): Promise<TRecord[]> {
    const uniqueIds = this.getUniqueIds(ids);
    if (!uniqueIds.length) {
      return [];
    }

    return this.database
      .get<TRecord>(tableName)
      .query(Q.where(columnName, Q.oneOf(uniqueIds)))
      .fetch();
  }

  private async findAccountGroupByVaultIdOrThrow(vaultId: string): Promise<AccountGroup> {
    const groups = await this.database.get<AccountGroup>(TableName.AccountGroup).query(Q.where('vault_id', vaultId)).fetch();
    const group = groups[0];
    if (!group) {
      throw new Error(`AccountGroup for vault ${vaultId} not found.`);
    }
    return group;
  }

  private async buildVaultDeletionPlan(vault: Vault): Promise<DeleteVaultPlan> {
    const accountGroup = await this.findAccountGroupByVaultIdOrThrow(vault.id);
    const accounts = await this.queryByIds<Account>(TableName.Account, 'account_group_id', [accountGroup.id]);
    const accountIds = accounts.map((account) => account.id);

    const addresses = await this.queryByIds<Address>(TableName.Address, 'account_id', accountIds);
    const addressIds = addresses.map((address) => address.id);

    const [signatures, addressBooks, txs] = await Promise.all([
      this.queryByIds<Signature>(TableName.Signature, 'address_id', addressIds),
      this.queryByIds<AddressBook>(TableName.AddressBook, 'address_id', addressIds),
      this.queryByIds<Tx>(TableName.Tx, 'address_id', addressIds),
    ]);

    const [txPayloads, txExtras] = await Promise.all([
      this.queryByIds<TxPayload>(
        TableName.TxPayload,
        'id',
        txs.map((tx) => tx.txPayload.id),
      ),
      this.queryByIds<TxExtra>(
        TableName.TxExtra,
        'id',
        txs.map((tx) => tx.txExtra.id),
      ),
    ]);

    return {
      vault,
      accountGroup,
      accounts,
      addresses,
      signatures,
      addressBooks,
      txs,
      txPayloads,
      txExtras,
    };
  }

  private toVaultDeletionOperations(plan: DeleteVaultPlan) {
    return [
      ...plan.signatures.map((signature) => signature.prepareDestroyPermanently()),
      ...plan.addressBooks.map((addressBook) => addressBook.prepareDestroyPermanently()),
      ...plan.txs.map((tx) => tx.prepareDestroyPermanently()),
      ...plan.txPayloads.map((txPayload) => txPayload.prepareDestroyPermanently()),
      ...plan.txExtras.map((txExtra) => txExtra.prepareDestroyPermanently()),
      ...plan.addresses.map((address) => address.prepareDestroyPermanently()),
      ...plan.accounts.map((account) => account.prepareDestroyPermanently()),
      plan.accountGroup.prepareDestroyPermanently(),
      plan.vault.prepareDestroyPermanently(),
    ];
  }

  async deleteVault(vaultId: string): Promise<void> {
    const removed = await this.database.write(async () => {
      const vault = await this.database.get<Vault>(TableName.Vault).find(vaultId);
      const plan = await this.buildVaultDeletionPlan(vault);
      const accountIds = plan.accounts.map((account) => account.id);
      const permissions = await this.accountPermissions.prepareAccountRemoval(accountIds);
      const removal = await this.siteConnections.prepareAccountRemoval(accountIds, permissions.fullyRevokedKeys);
      await this.database.batch(...this.toVaultDeletionOperations(plan), ...permissions.operations, ...removal.prepareUpdates());
      return { origins: removal.origins, accountIds, connectionKeys: permissions.connectionKeys };
    });
    for (const origin of removed.origins) this.eventBus?.emit('site-connection/changed', { origin, disconnected: true });
    this.eventBus?.emit('account/removed', { accountIds: removed.accountIds, connectionKeys: removed.connectionKeys });
  }

  async finishBackup(vaultId: string): Promise<void> {
    const vault = await this.database.get<Vault>(TableName.Vault).find(vaultId);
    await vault.finishBackup();
  }
}
