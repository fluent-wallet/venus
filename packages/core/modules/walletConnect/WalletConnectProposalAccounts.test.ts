import 'reflect-metadata';
import { ChainRegistry } from '@core/chains';
import type { Address } from '@core/database/models/Address';
import TableName from '@core/database/TableName';
import { mockDatabase } from '@core/database/testUtils/mockDatabases';
import { CORE_IDENTIFIERS } from '@core/di';
import type { IAccount } from '@core/services/account/types';
import { AddressService } from '@core/services/address/AddressService';
import { createTestAccount, seedNetwork } from '@core/testUtils/fixtures';
import { Container } from 'inversify';
import { WalletConnectProposalAccounts } from './WalletConnectProposalAccounts';

it('rejects an ambiguous address on an approved chain instead of choosing the first match', async () => {
  const database = mockDatabase();
  const container = new Container();
  container.bind(CORE_IDENTIFIERS.DB).toConstantValue(database);
  container.bind(ChainRegistry).toSelf().inSingletonScope();
  container.bind(AddressService).toSelf();
  const chainRegistry = container.get(ChainRegistry);
  const main = await seedNetwork(database, { definitionKey: 'Conflux eSpace', chainRegistry });
  const test = await seedNetwork(database, { definitionKey: 'eSpace Testnet', chainRegistry });
  const source = await createTestAccount(database, { ...main, address: '0x0000000000000000000000000000000000000001' });
  await database.write(() =>
    database.batch(
      ...Array.from({ length: 2 }, () =>
        database.get<Address>(TableName.Address).prepareCreate((record) => {
          record.account.set(source.account);
          record.address = source.address.address;
          record.caip2ChainId = test.network.caip2ChainId;
          record.assetRule.set(test.assetRule);
        }),
      ),
    ),
  );
  const account: IAccount = {
    id: source.account.id,
    nickname: source.account.nickname,
    accountGroupId: source.accountGroup.id,
    index: source.account.index,
    vaultType: source.vault.type,
    isHardwareWallet: false,
    hidden: false,
    selected: true,
    balance: '0',
    formattedBalance: '0',
  };
  const proposals = new WalletConnectProposalAccounts({
    accounts: { getAccountById: async (id) => (id === account.id ? account : null), listAccounts: async () => [account] },
    addresses: container.get(AddressService),
  });
  const chains = [main.network.caip2ChainId, test.network.caip2ChainId];

  await expect(
    proposals.prepareAccounts(
      { accounts: [{ accountId: account.id, addressId: source.address.id }], chains },
      { chains, requiredChains: [main.network.caip2ChainId] },
    ),
  ).rejects.toThrow('An explicit address is required');
});
