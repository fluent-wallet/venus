import 'reflect-metadata';
import { ChainRegistry } from '@core/chains';
import type { Address } from '@core/database/models/Address';
import TableName from '@core/database/TableName';
import { mockDatabase } from '@core/database/testUtils/mockDatabases';
import { CORE_IDENTIFIERS } from '@core/di';
import { DAPP_ACCOUNT_UNAUTHORIZED } from '@core/errors';
import { type CoreEventMap, InMemoryEventBus } from '@core/modules/eventBus';
import { createTestAccount, seedNetwork } from '@core/testUtils/fixtures';
import { Networks, NetworkType } from '@core/utils/consts';
import { Container } from 'inversify';
import { AddressService } from '../address/AddressService';
import { NetworkService } from '../network/NetworkService';
import { AccountPermissionService } from './AccountPermissionService';
import { SiteConnectionService } from './SiteConnectionService';

const origin = 'https://dapp.example';
const mainnet = Networks['Conflux eSpace'].caip2ChainId;
const testnet = Networks['eSpace Testnet'].caip2ChainId;

async function setup() {
  const database = mockDatabase();
  const container = new Container({ defaultScope: 'Singleton' });
  const eventBus = new InMemoryEventBus<CoreEventMap>();
  container.bind(CORE_IDENTIFIERS.DB).toConstantValue(database);
  container.bind(CORE_IDENTIFIERS.EVENT_BUS).toConstantValue(eventBus);
  container.bind(CORE_IDENTIFIERS.CONFIG).toConstantValue({ networks: { availableCaip2ChainIds: [mainnet, testnet] } });
  container.bind(ChainRegistry).toSelf();
  container.bind(AddressService).toSelf();
  container.bind(NetworkService).toSelf();
  container.bind(AccountPermissionService).toSelf();
  container.bind(SiteConnectionService).toSelf();
  const chainRegistry = container.get(ChainRegistry);
  const main = await seedNetwork(database, { definitionKey: 'Conflux eSpace', chainRegistry });
  const test = await seedNetwork(database, { definitionKey: 'eSpace Testnet', chainRegistry });
  const first = await createTestAccount(database, { ...main, address: '0x0000000000000000000000000000000000000001' });
  const second = await createTestAccount(database, { ...main, selected: false, address: '0x0000000000000000000000000000000000000002' });
  await database.write(() =>
    database.batch(
      ...[first, second].map(({ account, address }) =>
        database.get<Address>(TableName.Address).prepareCreate((record) => {
          record.account.set(account);
          record.address = address.address;
          record.caip2ChainId = testnet;
          record.assetRule.set(test.assetRule);
        }),
      ),
    ),
  );
  const accounts = [first, second].map(({ account, address }) => ({ accountId: account.id, addressId: address.id }));
  const input = {
    origin,
    networkType: NetworkType.Ethereum,
    accounts,
    caip2ChainIds: [mainnet, testnet],
    selectedAddressId: first.address.id,
    selectedCaip2ChainId: mainnet,
  };
  return { service: container.get(SiteConnectionService), permissions: container.get(AccountPermissionService), eventBus, input, first, second };
}

it('grants the selected accounts and chains while exposing only the current account', async () => {
  const { service, permissions, input, first, second, eventBus } = await setup();
  const changed = jest.fn();
  eventBus.on('site-connection/changed', changed);

  await service.approveConnection({ ...input, accounts: [input.accounts[0]], caip2ChainIds: [mainnet] });
  await expect(service.selectAccount({ origin, caip2ChainId: mainnet, ...input.accounts[1] })).resolves.toBe(false);
  await expect(service.getProviderConnection(origin, NetworkType.Ethereum)).resolves.toMatchObject({ accountId: first.account.id });

  const testnetSelection = { origin, caip2ChainId: testnet };
  await expect(service.selectNetwork(testnetSelection)).rejects.toMatchObject({ code: DAPP_ACCOUNT_UNAUTHORIZED });
  await expect(service.hasChainPermission(origin, testnet)).resolves.toBe(false);
  await service.approveNetworkSwitch(testnetSelection);
  await expect(service.getAuthorizedAddresses(origin, testnet)).resolves.toEqual([
    expect.objectContaining({ accountId: first.account.id, caip2ChainId: testnet }),
  ]);
  await service.selectNetwork({ origin, caip2ChainId: mainnet });

  await service.approveConnection(input);
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ accountChanged: false, networkChanged: false, addressChanged: false }));

  await service.approveConnection({ ...input, selectedAddressId: second.address.id, selectedCaip2ChainId: testnet });
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ accountChanged: true, networkChanged: true, addressChanged: true }));

  expect(new Set((await permissions.getApprovedAddresses(origin)).map((address) => address.accountId))).toEqual(new Set([first.account.id, second.account.id]));
  await expect(service.getProviderConnection(origin, NetworkType.Ethereum)).resolves.toMatchObject({
    accountId: second.account.id,
    address: { address: second.address.address, caip2ChainId: testnet },
  });

  await expect(service.selectAccount({ origin, caip2ChainId: mainnet, ...input.accounts[0] })).resolves.toBe(true);
  await service.selectNetwork({ origin, caip2ChainId: testnet });
  await expect(service.getDisplayedConnection(origin)).resolves.toMatchObject({
    accountId: first.account.id,
    network: { caip2ChainId: testnet },
    address: { address: first.address.address, caip2ChainId: testnet },
  });
  await expect(permissions.getApprovedAddresses('https://other.example')).resolves.toEqual([]);
  await expect(service.getAuthorizedAddresses(origin, testnet)).resolves.toHaveLength(2);
});

it('does not duplicate permissions or publish a change when the same approval is repeated', async () => {
  const { service, permissions, eventBus, input } = await setup();
  const changed = jest.fn();
  eventBus.on('site-connection/changed', changed);
  await service.approveConnection(input);
  await service.approveConnection(input);

  await expect(permissions.getApprovedAddresses(origin)).resolves.toHaveLength(2);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(changed).toHaveBeenCalledWith(expect.objectContaining({ accountChanged: true, networkChanged: true, addressChanged: true }));
});

it.each(['account', 'network'])('rejects an invalid %s without saving any part of the approval', async (invalid) => {
  const { service, permissions, input } = await setup();
  const choice =
    invalid === 'account'
      ? { ...input, accounts: [input.accounts[0], { ...input.accounts[1], addressId: input.accounts[0].addressId }] }
      : { ...input, caip2ChainIds: [mainnet, 'eip155:1'] };

  await expect(service.approveConnection(choice)).rejects.toThrow();
  await expect(permissions.getApprovedAddresses(origin)).resolves.toEqual([]);
  await expect(service.getDisplayedConnection(origin)).resolves.toBeNull();
  await expect(service.hasChainPermission(origin, mainnet)).resolves.toBe(false);
});
