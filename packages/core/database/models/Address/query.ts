import type { Query } from '@nozbe/watermelondb';
import { memoize } from 'lodash-es';
import type { Observable } from 'rxjs';
import database from '../..';
import TableName from '../../TableName';
import type { Address } from '.';
import { prepareCreateAddress } from './create';

type Params = Parameters<typeof prepareCreateAddress>[1];
export function createAddress(params: Params, prepareCreate: true): Address;
export function createAddress(params: Params): Promise<Address>;
export function createAddress(params: Params, prepareCreate?: true) {
  const address = prepareCreateAddress(database, params);
  if (prepareCreate) return address;
  return database.write(async () => {
    await database.batch(address);
    return address;
  });
}

export const queryAddressById = async (id: string) => database.get(TableName.Address).find(id) as Promise<Address>;
export const queryAllAddresses = () => database.get(TableName.Address).query() as unknown as Query<Address>;
export const observeAddressById = memoize((id: string) => database.get(TableName.Address).findAndObserve(id) as Observable<Address>);
