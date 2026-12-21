import VaultSourceType from '@core/database/models/Vault/VaultSourceType';
import type { HardwareAccount } from '@core/types';
import { inject, injectable } from 'inversify';
import database from '../../database';
import type { Account } from '../../database/models/Account';
import { createAccountGroup } from '../../database/models/AccountGroup/query';
import type { Address } from '../../database/models/Address';
import type { Vault } from '../../database/models/Vault';
import { checkIsFirstVault, createVault, getVaultTypeCount } from '../../database/models/Vault/query';
import VaultType from '../../database/models/Vault/VaultType';
import { generateMnemonic } from '../../utils/hdkey';
import { Plugins } from '../Plugins';
import { AddAccountMethod } from './addAccount';

const defaultGroupNameMap = {
  [VaultType.HierarchicalDeterministic]: 'Seed Phrase',
  [VaultType.PrivateKey]: 'Private Key',
  [VaultType.BSIM]: 'BSIM',
  [VaultType.Hardware]: 'Hardware',
  [VaultType.PublicAddress]: 'Public Address',
} as const;

@injectable()
export class CreateVaultMethod {
  @inject(Plugins) plugins!: Plugins;

  @inject(AddAccountMethod) private AddAccountMethod!: AddAccountMethod;

  private async createVaultOfType(params: {
    type: typeof VaultType.HierarchicalDeterministic;
    mnemonic: string;
    password?: string;
    isImportByUser?: boolean;
  }): Promise<void>;
  private async createVaultOfType(params: {
    type: typeof VaultType.PrivateKey;
    privateKey: string;
    password?: string;
    isImportByUser?: boolean;
  }): Promise<void>;
  private async createVaultOfType(params: {
    type: typeof VaultType.BSIM;
    accounts: Array<Pick<HardwareAccount, 'index' | 'publicKey' | 'derivationPath'>>;
    password?: string;
  }): Promise<void>;
  private async createVaultOfType(params: {
    type: typeof VaultType.Hardware;
    accounts: Array<Pick<HardwareAccount, 'index' | 'publicKey' | 'derivationPath'>>;
  }): Promise<void>;
  private async createVaultOfType(params: { type: typeof VaultType.PublicAddress; caip2ChainId: string; address: string }): Promise<void>;
  private async createVaultOfType({
    type,
    mnemonic,
    privateKey,
    accounts,
    address,
    caip2ChainId,
    password,
    isImportByUser = false,
  }: {
    type: Vault['type'];
    mnemonic?: string;
    privateKey?: string;
    accounts?: Array<Pick<HardwareAccount, 'index' | 'publicKey' | 'derivationPath'>>;
    address?: string;
    caip2ChainId?: string;
    password?: string;
    isImportByUser?: boolean;
  }) {
    try {
      const data =
        type === VaultType.HierarchicalDeterministic
          ? await this.plugins.CryptoTool.encrypt(mnemonic!, password)
          : type === VaultType.PrivateKey
            ? await this.plugins.CryptoTool.encrypt(privateKey!, password)
            : type === VaultType.PublicAddress
              ? address!
              : type === VaultType.BSIM
                ? await this.plugins.CryptoTool.encrypt('BSIM Wallet', password)
                : null;

      if ((type === VaultType.HierarchicalDeterministic || type === VaultType.PrivateKey || type === VaultType.PublicAddress) && !data) {
        throw new Error(`Create vault Error: vault type-${type} data can't be empty`);
      }
      const isFirstVault = await checkIsFirstVault();
      const count = await getVaultTypeCount(type);
      const vault = createVault(
        {
          type,
          device: 'ePayWallet',
          ...(type === VaultType.BSIM ? { hardwareDeviceId: this.plugins.BSIM?.getBleDeviceId?.() ?? null } : null),
          ...(data ? { data } : null),
          source: isImportByUser ? VaultSourceType.IMPORT_BY_USER : VaultSourceType.CREATE_BY_WALLET,
          isBackup: isImportByUser,
        },
        true,
      );
      const accountGroup = createAccountGroup({ nickname: `${defaultGroupNameMap[type]} - ${count + 1}`, hidden: false, vault }, true);

      let batches: Array<Array<Account | Address>>;
      if (type === 'BSIM' || type === 'hardware') {
        if (!Array.isArray(accounts)) throw new Error(`Create vault Error: vault type-${type} accounts is not an array`);
        batches = await Promise.all(
          accounts.map(({ index, publicKey, derivationPath }, i) =>
            this.AddAccountMethod.addAccount(
              {
                vault,
                accountGroup,
                selected: isFirstVault && i === 0,
                hidden: false,
                publicKey,
                derivationPath,
                index,
              },
              true,
            ),
          ),
        );
      } else {
        batches = [
          await this.AddAccountMethod.addAccount(
            {
              vault,
              accountGroup,
              nickname: type === VaultType.HierarchicalDeterministic ? undefined : `${convertToCamelCase(type)} Account - ${count + 1}`,
              hidden: false,
              selected: isFirstVault,
              ...(caip2ChainId ? { caip2ChainId } : null),
              ...(type === VaultType.HierarchicalDeterministic || type === VaultType.PrivateKey
                ? { vaultData: type === VaultType.HierarchicalDeterministic ? mnemonic : privateKey }
                : null),
            },
            true,
          ),
        ];
      }
      await database.write(async () => {
        await database.batch(vault, accountGroup, ...batches.flat().flat());
      });
    } catch (error) {
      console.log('Create vault error: ', error);
      throw error;
    }
  }

  createHDVault = async (importMnemonic?: string, password?: string) => {
    const start = performance.now();
    console.log('create hd vault start');
    const mnemonic = importMnemonic ?? (await generateMnemonic());
    await this.createVaultOfType({ type: VaultType.HierarchicalDeterministic, mnemonic, password, isImportByUser: !!importMnemonic });
    const end = performance.now();
    console.log(`create hd vault took ${end - start} ms.`);
  };

  createBSIMVault = async (accounts: Array<Pick<HardwareAccount, 'index' | 'publicKey' | 'derivationPath'>>, password?: string) => {
    const start = performance.now();
    console.log('create BSIM vault start');
    await this.createVaultOfType({ type: VaultType.BSIM, accounts, password });
    const end = performance.now();
    console.log(`create BSIM vault a Wallet took ${end - start} ms.`);
  };

  createPrivateKeyVault = async (privateKey: string, password?: string) => {
    const start = performance.now();
    console.log('create privateKey vault start');
    await this.createVaultOfType({ type: VaultType.PrivateKey, privateKey, password, isImportByUser: true });
    const end = performance.now();
    console.log(`create privateKey vault a Wallet took ${end - start} ms.`);
  };

  createPublicAddressVault = async ({ caip2ChainId, address }: { caip2ChainId: string; address: string }) => {
    const start = performance.now();
    console.log('create publicAddress vault start');
    await this.createVaultOfType({ type: VaultType.PublicAddress, caip2ChainId, address });
    const end = performance.now();
    console.log(`create publicAddress vault a Wallet took ${end - start} ms.`);
  };
}

function convertToCamelCase(str: string) {
  return str.replace(/_([a-zA-Z])/g, (_, letter) => letter.toUpperCase());
}
