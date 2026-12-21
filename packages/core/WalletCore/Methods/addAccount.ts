import { createChainProvider } from '@core/chains/createChainProvider';
import type { Hex } from '@core/types';
import { inject, injectable } from 'inversify';
import database from '../../database';
import { createModel } from '../../database/helper/modelHelper';
import type { Account } from '../../database/models/Account';
import type { AccountGroup } from '../../database/models/AccountGroup';
import type { Address } from '../../database/models/Address';
import { createAddress } from '../../database/models/Address/query';
import type { Network } from '../../database/models/Network';
import type { Vault } from '../../database/models/Vault';
import VaultType from '../../database/models/Vault/VaultType';
import TableName from '../../database/TableName';
import { Plugins } from '../Plugins';

export interface Params {
  accountGroup: AccountGroup;
  nickname?: string;
  hidden?: boolean;
  selected?: boolean;
  publicKey?: Hex;
  derivationPath?: string | null;
  caip2ChainId?: string;
  index?: number;
  vaultData?: string;
}

@injectable()
export class AddAccountMethod {
  @inject(Plugins) plugins!: Plugins;

  async addAccount(params: Params & { vault: Vault }, prepareCreate: true): Promise<(Account | Address)[]>;
  async addAccount(params: Params, prepareCreate: true): Promise<(Account | Address)[]>;
  async addAccount(params: Params): Promise<Account>;
  async addAccount(
    { accountGroup, nickname, hidden, selected, publicKey, derivationPath, caip2ChainId, index, vault, vaultData: _vaultData }: Params & { vault?: Vault },
    prepareCreate?: true,
  ) {
    if (!accountGroup) throw new Error('AccountGroup is required in createAccount.');
    const _vault = vault ?? (await (await accountGroup).vault);
    const [allNetworks, lastAccountIndex, vaultData] = await Promise.all([
      database.get<Network>(TableName.Network).query().fetch(),
      _vault.type === VaultType.HierarchicalDeterministic ? (index ?? accountGroup.getLastAccountIndex()) : -1,
      _vault.type === VaultType.PrivateKey || _vault.type === VaultType.HierarchicalDeterministic
        ? (_vaultData ?? this.plugins.CryptoTool.decrypt<string>(_vault.data!))
        : _vault.data,
    ]);
    const newAccountIndex = index ?? lastAccountIndex + 1;

    const networks = _vault.type === VaultType.PublicAddress ? allNetworks.filter((network) => network.caip2ChainId === caip2ChainId) : allNetworks;
    if (!networks.length) throw new Error('No configured chain is available for account creation.');
    const accountAddresses = await Promise.all(
      networks.map(async (network) => {
        const chain = createChainProvider(network);
        if (_vault.type === VaultType.BSIM) {
          if (!publicKey) throw new Error('BSIM public key is required.');
          return { address: chain.getAddressFromPublicKey(publicKey), derivationPath: null };
        }
        if (_vault.type === VaultType.Hardware) {
          if (!publicKey || !derivationPath) throw new Error('Hardware public key and derivation path are required.');
          return { address: chain.getAddressFromPublicKey(publicKey), derivationPath };
        }
        if (_vault.type === VaultType.PublicAddress) return { address: chain.parseAddress(vaultData!), derivationPath: null };
        if (_vault.type === VaultType.PrivateKey) return { address: chain.getAddressFromPrivateKey(vaultData!), derivationPath: null };
        return chain.deriveMnemonicAccount(vaultData!, newAccountIndex);
      }),
    );

    const newAccount = createModel({
      name: TableName.Account,
      params: {
        nickname: nickname || `Account - ${newAccountIndex + 1}`,
        index: newAccountIndex,
        hidden: hidden ?? false,
        selected: selected ?? false,
        accountGroup,
      },
      prepareCreate: true,
    }) as Account;
    const defaultAssetRules = await Promise.all(networks.map((network) => network.defaultAssetRule));
    const addresses = accountAddresses.map((address, index) =>
      createAddress({ ...address, caip2ChainId: networks[index].caip2ChainId, assetRule: defaultAssetRules[index], account: newAccount }, true),
    );

    if (prepareCreate) {
      return [newAccount, ...addresses];
    }

    return database.write(async () => {
      await database.batch(newAccount, ...addresses);
      return newAccount;
    });
  }
}
