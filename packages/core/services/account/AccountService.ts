import { ChainRegistry } from '@core/chains';
import type { Database } from '@core/database';
import type { Account } from '@core/database/models/Account';
import type { AccountGroup } from '@core/database/models/AccountGroup';
import type { Address } from '@core/database/models/Address';
import type { Network } from '@core/database/models/Network';
import { VaultType } from '@core/database/models/Vault/VaultType';
import TableName from '@core/database/TableName';
import { CORE_IDENTIFIERS } from '@core/di';
import type { AuthService } from '@core/modules/auth';
import type { CoreEventMap, EventBus } from '@core/modules/eventBus';
import type { CryptoTool } from '@core/types/crypto';
import { Q } from '@nozbe/watermelondb';
import { inject, injectable, optional } from 'inversify';
import { AddressService } from '../address/AddressService';
import { HardwareWalletService } from '../hardware/HardwareWalletService';
import { getGroupedAccountNickname } from './naming';
import type { AccountPreview, IAccount } from './types';

@injectable()
export class AccountService {
  @inject(CORE_IDENTIFIERS.DB)
  private readonly database!: Database;

  @inject(CORE_IDENTIFIERS.AUTH)
  private readonly authService!: AuthService;

  @inject(CORE_IDENTIFIERS.CRYPTO_TOOL)
  private readonly cryptoTool!: CryptoTool;

  @inject(HardwareWalletService)
  private readonly hardwareWalletService!: HardwareWalletService;

  @inject(AddressService)
  private readonly addressService!: AddressService;

  @inject(ChainRegistry)
  private readonly chainRegistry!: ChainRegistry;

  @inject(CORE_IDENTIFIERS.EVENT_BUS)
  @optional()
  private readonly eventBus?: EventBus<CoreEventMap>;

  async getCurrentAccount(): Promise<IAccount | null> {
    const account = await this.getCurrentAccountModel();
    if (!account) {
      return null;
    }
    return this.toInterface(account);
  }

  async switchAccount(accountId: string): Promise<void> {
    const account = await this.database.write(async () => {
      const targetAccount = await this.database.get<Account>(TableName.Account).find(accountId);
      if (targetAccount.selected) return null;

      const currentlySelected = await this.database.get<Account>(TableName.Account).query(Q.where('selected', true)).fetch();

      const operations = [
        ...currentlySelected.map((account) =>
          account.prepareUpdate((record) => {
            record.selected = false;
          }),
        ),
        targetAccount.prepareUpdate((record) => {
          record.selected = true;
        }),
      ];

      await this.database.batch(...operations);
      return this.readAccount(targetAccount);
    });

    if (account) {
      this.eventBus?.emit('account/current-changed', { account });
    }
  }

  async getAccountById(accountId: string): Promise<IAccount | null> {
    try {
      const account = await this.database.get<Account>(TableName.Account).find(accountId);
      return this.toInterface(account);
    } catch {
      return null;
    }
  }

  async listAccounts(options: { includeHidden?: boolean } = {}): Promise<IAccount[]> {
    return this.database.read(async () => {
      const conditions = options.includeHidden ? [] : [Q.where('hidden', false)];
      const accounts = await this.database
        .get<Account>(TableName.Account)
        .query(...conditions)
        .fetch();

      return Promise.all(accounts.map((account) => this.readAccount(account)));
    });
  }

  async getAccountsByGroup(accountGroupId: string, options: { includeHidden?: boolean } = {}): Promise<IAccount[]> {
    return this.database.read(async () => {
      const conditions = [Q.where('account_group_id', accountGroupId)];
      if (!options.includeHidden) {
        conditions.push(Q.where('hidden', false));
      }
      const accounts = await this.database
        .get<Account>(TableName.Account)
        .query(...conditions, Q.sortBy('index', Q.asc))
        .fetch();
      return Promise.all(accounts.map((account) => this.readAccount(account)));
    });
  }

  async updateAccountNickName(accountId: string, nickname: string): Promise<IAccount> {
    const trimmed = nickname.trim();
    if (trimmed === '') {
      throw new Error('Nickname cannot be empty.');
    }
    const account = await this.findAccountOrThrow(accountId);
    await account.updateName(trimmed);

    return this.toInterface(account);
  }

  async setAccountHidden(accountId: string, hidden: boolean): Promise<IAccount> {
    const [account] = await this.batchSetVisibility([{ accountId, hidden }]);
    return account;
  }

  async createNextGroupAccount(accountGroupId: string): Promise<IAccount> {
    const accountGroup = await this.database.get<AccountGroup>(TableName.AccountGroup).find(accountGroupId);
    const vault = await accountGroup.vault.fetch();

    const lastIndex = await this.database
      .get<Account>(TableName.Account)
      .query(Q.where('account_group_id', accountGroupId), Q.sortBy('index', Q.desc))
      .fetch()
      .then((accounts) => accounts[0]?.index ?? -1);

    const nextIndex = lastIndex + 1;

    if (vault.type === VaultType.HierarchicalDeterministic) {
      if (!vault.data) throw new Error('Vault data is missing.');

      const password = await this.authService.getPassword();
      const mnemonic = await this.cryptoTool.decrypt<string>(vault.data, password);
      const created = await this.createHdAccountsByIndexes({ accountGroupId, mnemonic, indexes: [nextIndex] });
      const last = created.at(-1);
      if (!last) throw new Error('Failed to create account.');
      return last;
    }

    if (vault.type === VaultType.BSIM) {
      const imported = await this.importBsimAccounts({ accountGroupId, indexes: [nextIndex] });
      const last = imported.at(-1);
      if (!last) throw new Error('Failed to import BSIM account.');
      return last;
    }

    throw new Error('Only grouped vaults (HD/BSIM) support adding accounts.');
  }

  private async findAccountOrThrow(accountId: string): Promise<Account> {
    try {
      return await this.database.get<Account>(TableName.Account).find(accountId);
    } catch {
      throw new Error(`Account ${accountId} not found.`);
    }
  }

  async batchSetVisibility(changes: Array<{ accountId: string; hidden: boolean }>): Promise<IAccount[]> {
    if (!changes.length) {
      return [];
    }

    const accounts = await this.database.write(async () => {
      const accounts = await Promise.all(changes.map(({ accountId }) => this.findAccountOrThrow(accountId)));
      const operations: Array<{ account: Account; hidden: boolean }> = [];
      const groupStats = new Map<string, { initial: number; delta: number }>();

      for (let i = 0; i < accounts.length; i += 1) {
        const account = accounts[i];
        const nextHidden = changes[i].hidden;

        if (account.hidden === nextHidden) {
          continue;
        }

        const accountGroup = await account.accountGroup.fetch();
        const vault = await accountGroup.vault.fetch();

        if (nextHidden && vault.type !== VaultType.HierarchicalDeterministic && vault.type !== VaultType.BSIM) {
          throw new Error('Accounts that are not part of a Group cannot be hidden.');
        }

        let stats = groupStats.get(accountGroup.id);
        if (!stats) {
          stats = { initial: await accountGroup.visibleAccounts.count, delta: 0 };
          groupStats.set(accountGroup.id, stats);
        }

        stats.delta += nextHidden ? -1 : 1;
        operations.push({ account, hidden: nextHidden });
      }

      for (const { initial, delta } of groupStats.values()) {
        if (initial + delta <= 0) {
          throw new Error('Keep at least one account.');
        }
      }

      if (!operations.length) {
        return accounts;
      }

      const writes = operations.map(({ account, hidden }) => account.prepareChangeHidden(hidden));
      await this.database.batch(...writes);
      return accounts;
    });

    return Promise.all(accounts.map((account) => this.toInterface(account)));
  }

  async previewHdAccounts(params: { accountGroupId: string; caip2ChainId: string; indexes: number[]; mnemonic: string }): Promise<AccountPreview[]> {
    const { accountGroupId, caip2ChainId, indexes, mnemonic } = params;
    const savedPreviews = await this.getSavedAccountPreviews(accountGroupId, caip2ChainId, indexes);
    const chain = this.chainRegistry.getByCaip2ChainId(caip2ChainId);

    if (!chain) {
      throw new Error(`Chain ${caip2ChainId} is not registered.`);
    }

    const previews: AccountPreview[] = [];

    for (const index of indexes) {
      const saved = savedPreviews.get(index);

      if (saved) {
        previews.push(saved);
        continue;
      }

      const derived = await chain.deriveMnemonicAccount(mnemonic, index);
      previews.push({ index, ...derived });
    }

    return previews;
  }

  async listBsimAccounts(params: { accountGroupId: string; caip2ChainId: string; signal?: AbortSignal }): Promise<AccountPreview[]> {
    const { accountGroupId, caip2ChainId, signal } = params;
    const accountGroup = await this.database.get<AccountGroup>(TableName.AccountGroup).find(accountGroupId);
    const chain = this.chainRegistry.getByCaip2ChainId(caip2ChainId);

    if (!chain) {
      throw new Error(`Chain ${caip2ChainId} is not registered.`);
    }

    const hardwareAccounts = await this.hardwareWalletService.listBsimAccounts(accountGroup.vault.id, { signal });

    return hardwareAccounts.map((account) => ({
      index: account.index,
      address: chain.getAddressFromPublicKey(account.publicKey),
      derivationPath: account.derivationPath,
    }));
  }

  async createHdAccountsByIndexes(params: { accountGroupId: string; mnemonic: string; indexes: number[] }): Promise<IAccount[]> {
    const { accountGroupId, mnemonic } = params;
    const indexes = [...params.indexes].sort((a, b) => a - b);

    if (!indexes.length) {
      return [];
    }

    const accountGroup = await this.database.get<AccountGroup>(TableName.AccountGroup).find(accountGroupId);
    const vault = await accountGroup.vault.fetch();

    if (vault.type !== VaultType.HierarchicalDeterministic) {
      throw new Error('createHdAccountsByIndexes only supports HD vault groups.');
    }

    const existingAccounts = await accountGroup.accounts.extend(Q.sortBy('index', Q.asc)).fetch();
    const existingIndexSet = new Set(existingAccounts.map((account) => account.index));
    const toCreate = indexes.filter((idx) => !existingIndexSet.has(idx));

    if (!toCreate.length) {
      return Promise.all(existingAccounts.filter((a) => indexes.includes(a.index)).map((a) => this.toInterface(a)));
    }

    const preparedAccounts = await this.prepareHdAccounts(accountGroup, toCreate, mnemonic);
    await this.saveNewAccounts(accountGroup, preparedAccounts);

    const finalAccounts = await accountGroup.accounts.extend(Q.where('index', Q.oneOf(indexes)), Q.sortBy('index', Q.asc)).fetch();
    return Promise.all(finalAccounts.map((a) => this.toInterface(a)));
  }

  async importBsimAccounts(params: { accountGroupId: string; indexes: number[] }): Promise<IAccount[]> {
    const indexes = [...params.indexes].sort((a, b) => a - b);

    if (!indexes.length) {
      return [];
    }

    const accountGroup = await this.database.get<AccountGroup>(TableName.AccountGroup).find(params.accountGroupId);
    const vault = await accountGroup.vault.fetch();

    if (vault.type !== VaultType.BSIM) {
      throw new Error('importBsimAccounts only supports BSIM vault groups.');
    }

    const existingAccounts = await accountGroup.accounts.extend(Q.sortBy('index', Q.asc)).fetch();
    const existingIndexSet = new Set(existingAccounts.map((account) => account.index));
    const toImport = indexes.filter((idx) => !existingIndexSet.has(idx));

    if (!toImport.length) {
      return Promise.all(existingAccounts.filter((account) => indexes.includes(account.index)).map((account) => this.toInterface(account)));
    }

    const preparedAccounts = await this.prepareBsimAccounts(accountGroup, toImport);
    await this.saveNewAccounts(accountGroup, preparedAccounts);

    const finalAccounts = await accountGroup.accounts.extend(Q.where('index', Q.oneOf(indexes)), Q.sortBy('index', Q.asc)).fetch();
    return Promise.all(finalAccounts.map((a) => this.toInterface(a)));
  }

  async applyGroupVisibleIndexes(params: { accountGroupId: string; visibleIndexes: number[]; mnemonic?: string }): Promise<IAccount[]> {
    const accountGroup = await this.database.get<AccountGroup>(TableName.AccountGroup).find(params.accountGroupId);
    const vault = await accountGroup.vault.fetch();

    if (!vault.isGroup) {
      throw new Error('applyGroupVisibleIndexes only supports grouped vaults.');
    }

    const visibleIndexes = [...params.visibleIndexes].sort((a, b) => a - b);

    if (!visibleIndexes.length) {
      throw new Error('Keep at least one account.');
    }

    const existingAccounts = await accountGroup.accounts.extend(Q.sortBy('index', Q.asc)).fetch();
    const existingIndexes = new Set(existingAccounts.map((account) => account.index));
    const toCreate = visibleIndexes.filter((index) => !existingIndexes.has(index));
    let preparedAccounts: Array<{ account: Account; addresses: Address[] }> = [];

    if (toCreate.length) {
      if (vault.type === VaultType.HierarchicalDeterministic) {
        if (!params.mnemonic) {
          throw new Error('Mnemonic is required to create HD accounts.');
        }

        preparedAccounts = await this.prepareHdAccounts(accountGroup, toCreate, params.mnemonic);
      } else {
        preparedAccounts = await this.prepareBsimAccounts(accountGroup, toCreate);
      }
    }

    await this.database.write(async () => {
      const currentGroup = await this.database.get<AccountGroup>(TableName.AccountGroup).find(accountGroup.id);
      const currentAccounts = await currentGroup.accounts.fetch();
      const visibleIndexSet = new Set(visibleIndexes);
      const records = this.getNewAccountRecords(currentAccounts, preparedAccounts);

      for (const account of currentAccounts) {
        const hidden = !visibleIndexSet.has(account.index);

        if (account.hidden !== hidden) {
          records.push(account.prepareChangeHidden(hidden));
        }
      }

      if (records.length) {
        await this.database.batch(...records);
      }
    });

    const refreshed = await accountGroup.accounts.extend(Q.where('index', Q.oneOf(visibleIndexes)), Q.sortBy('index', Q.asc)).fetch();
    return Promise.all(refreshed.map((a) => this.toInterface(a)));
  }

  private prepareAccount(accountGroup: AccountGroup, index: number): Account {
    return this.database.get<Account>(TableName.Account).prepareCreate((record) => {
      record.nickname = getGroupedAccountNickname(index);
      record.index = index;
      record.hidden = false;
      record.selected = false;
      record.accountGroup.set(accountGroup);
    });
  }

  private async prepareHdAccounts(accountGroup: AccountGroup, indexes: number[], mnemonic: string): Promise<Array<{ account: Account; addresses: Address[] }>> {
    const networks = await this.database.get<Network>(TableName.Network).query().fetch();
    const preparedAccounts: Array<{ account: Account; addresses: Address[] }> = [];

    for (const index of indexes) {
      const account = this.prepareAccount(accountGroup, index);
      const addresses = await this.addressService.prepareAddresses(account, networks, (chain) => chain.deriveMnemonicAccount(mnemonic, index));
      preparedAccounts.push({ account, addresses });
    }

    return preparedAccounts;
  }

  private async prepareBsimAccounts(accountGroup: AccountGroup, indexes: number[]): Promise<Array<{ account: Account; addresses: Address[] }>> {
    const networks = await this.database.get<Network>(TableName.Network).query().fetch();
    const hardwareAccounts = await this.hardwareWalletService.listBsimAccounts(accountGroup.vault.id);
    const accountsByIndex = new Map(hardwareAccounts.map((account) => [account.index, account]));
    const selectedAccounts = indexes.map((index) => {
      const account = accountsByIndex.get(index);

      if (!account) {
        throw new Error(`BSIM account ${index} does not exist on the device.`);
      }

      return account;
    });

    const preparedAccounts: Array<{ account: Account; addresses: Address[] }> = [];

    for (const hardwareAccount of selectedAccounts) {
      const account = this.prepareAccount(accountGroup, hardwareAccount.index);
      const addresses = await this.addressService.prepareAddresses(account, networks, async (chain) => ({
        address: chain.getAddressFromPublicKey(hardwareAccount.publicKey),
        derivationPath: hardwareAccount.derivationPath,
      }));
      preparedAccounts.push({ account, addresses });
    }

    return preparedAccounts;
  }

  private async saveNewAccounts(accountGroup: AccountGroup, preparedAccounts: Array<{ account: Account; addresses: Address[] }>): Promise<void> {
    await this.database.write(async () => {
      const currentGroup = await this.database.get<AccountGroup>(TableName.AccountGroup).find(accountGroup.id);
      const currentAccounts = await currentGroup.accounts.fetch();
      const records = this.getNewAccountRecords(currentAccounts, preparedAccounts);

      if (records.length) {
        await this.database.batch(...records);
      }
    });
  }

  private getNewAccountRecords(currentAccounts: Account[], preparedAccounts: Array<{ account: Account; addresses: Address[] }>): Array<Account | Address> {
    const currentIndexes = new Set(currentAccounts.map((account) => account.index));
    const records: Array<Account | Address> = [];

    for (const { account, addresses } of preparedAccounts) {
      if (!currentIndexes.has(account.index)) {
        records.push(account, ...addresses);
      }
    }

    return records;
  }

  private async getSavedAccountPreviews(accountGroupId: string, caip2ChainId: string, indexes: number[]): Promise<Map<number, AccountPreview>> {
    const accounts = await this.database
      .get<Account>(TableName.Account)
      .query(Q.where('account_group_id', accountGroupId), Q.where('index', Q.oneOf(indexes)))
      .fetch();

    const accountIndexes = new Map(accounts.map((account) => [account.id, account.index]));
    const addresses = await this.database
      .get<Address>(TableName.Address)
      .query(Q.where('account_id', Q.oneOf(accounts.map((account) => account.id))), Q.where('caip2_chain_id', caip2ChainId))
      .fetch();

    const previewsByIndex = new Map<number, AccountPreview>();

    for (const address of addresses) {
      const index = accountIndexes.get(address.account.id)!;

      if (previewsByIndex.has(index)) {
        throw new Error(`An explicit address is required for account ${address.account.id} on ${caip2ChainId}.`);
      }

      previewsByIndex.set(index, {
        index,
        address: address.address,
        derivationPath: address.derivationPath,
      });
    }

    return previewsByIndex;
  }

  private async getCurrentAccountModel(): Promise<Account | null> {
    const accounts = await this.database.get<Account>(TableName.Account).query(Q.where('selected', true)).fetch();

    return accounts[0] ?? null;
  }

  private toInterface(account: Account): Promise<IAccount> {
    return this.database.read(() => this.readAccount(account));
  }

  private async readAccount(account: Account): Promise<IAccount> {
    const accountGroup = await account.accountGroup.fetch();
    const vault = await accountGroup.vault.fetch();

    return {
      id: account.id,
      nickname: account.nickname,
      balance: '0', // TODO: integrate AssetService to provide actual balances
      formattedBalance: '0.00', // TODO: integrate AssetService to provide actual balances
      isHardwareWallet: vault.type === VaultType.BSIM,
      vaultType: vault.type,
      accountGroupId: accountGroup.id,
      index: account.index,
      hidden: account.hidden,
      selected: account.selected,
    };
  }
}
