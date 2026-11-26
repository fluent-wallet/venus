import { inject, injectable } from 'inversify';
import database from '../../database';
import type { Address } from '../../database/models/Address';
import type { Vault } from '../../database/models/Vault';
import VaultType from '../../database/models/Vault/VaultType';
import TableName from '../../database/TableName';
import { derivePrivateKey } from '../../utils/hdkey';
import { Plugins } from '../Plugins';

@injectable()
export class GetDecryptedVaultDataMethod {
  @inject(Plugins) plugins!: Plugins;
  getMnemonicOfVault = async (targetVaultOrId: Vault | string) => {
    const targetVault = typeof targetVaultOrId === 'string' ? ((await database.get(TableName.Vault).find(targetVaultOrId)) as Vault) : targetVaultOrId;
    if (targetVault.type !== VaultType.HierarchicalDeterministic) {
      throw new Error('Cannot get mnemonic of non-HierarchicalDeterministic type vault');
    }
    return this.plugins.CryptoTool.decrypt(targetVault.data!) as Promise<string>;
  };

  getPrivateKeyOfVault = async (targetVaultOrId: Vault | string) => {
    const targetVault = typeof targetVaultOrId === 'string' ? ((await database.get(TableName.Vault).find(targetVaultOrId)) as Vault) : targetVaultOrId;
    if (targetVault.type !== VaultType.PrivateKey) {
      throw new Error('Cannot get private key of non-PrivateKey type vault');
    }
    return this.plugins.CryptoTool.decrypt(targetVault.data!) as Promise<string>;
  };

  getPrivateKeyOfAddress = async (targetAddressOrId: Address | string) => {
    const targetAddress =
      typeof targetAddressOrId === 'string' ? ((await database.get(TableName.Address).find(targetAddressOrId)) as Address) : targetAddressOrId;
    if (!targetAddress) throw new Error('Cannot get private key of empty address');
    const account = await targetAddress.account;
    const accountGroup = await account.accountGroup;
    const vault = await accountGroup.vault;
    if (vault.type === VaultType.PrivateKey) {
      return this.getPrivateKeyOfVault(vault);
    } else if (vault.type === VaultType.HierarchicalDeterministic) {
      const path = targetAddress.derivationPath;
      if (!path) throw new Error('Mnemonic address derivation path is missing.');
      const mnemonic = await this.getMnemonicOfVault(vault);
      return derivePrivateKey(mnemonic, path);
    }
    throw new Error(`Cannot get private key of ${vault.type} type vault's address`);
  };
}
