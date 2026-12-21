import { Q } from '@nozbe/watermelondb';
import { memoize } from 'lodash-es';
import database from '../..';
import { createModel, type ModelFields } from '../../helper/modelHelper';
import TableName from '../../TableName';
import type { Signature } from '.';
import { SignatureFilterOption, SignType } from './type';

export type SignatureParams = Omit<ModelFields<Signature>, 'createdAt'>;
export function createSignature(params: SignatureParams, prepareCreate?: true) {
  return createModel<Signature>({ name: TableName.Signature, params, prepareCreate });
}

export const querySignatureRecords = (
  addressId: string,
  {
    sortBy,
    count,
    skip,
    filter = SignatureFilterOption.All,
  }: {
    sortBy?: string | string[];
    count?: number;
    skip?: number;
    filter?: SignatureFilterOption;
  } = {},
) => {
  const query: Q.Clause[] = [Q.where('address_id', addressId)];
  if (sortBy) {
    if (!Array.isArray(sortBy)) {
      query.push(Q.sortBy(sortBy, Q.desc));
    } else {
      for (const s of sortBy) {
        query.push(Q.sortBy(s, Q.desc));
      }
    }
  }
  if (count) {
    query.push(Q.take(count));
  }
  if (skip) {
    query.push(Q.skip(skip));
  }
  if (filter === SignatureFilterOption.Transactions) {
    query.push(Q.where('sign_type', SignType.TX));
  } else if (filter === SignatureFilterOption.Message) {
    query.push(Q.where('sign_type', Q.notEq(SignType.TX)));
  }
  return database.get<Signature>(TableName.Signature).query(...query);
};
export const observeSignatureRecords = (
  addressId: string,
  params: {
    count?: number;
    skip?: number;
    filter?: SignatureFilterOption;
  } = {},
) =>
  querySignatureRecords(addressId, {
    ...params,
    sortBy: ['created_at', 'id'],
  }).observeWithColumns(['tx_id']);

export const observeSignatureRecordsCount = (addressId: string, filter?: SignatureFilterOption) =>
  querySignatureRecords(addressId, {
    filter,
  }).observeCount(false);

export const observeSignatureById = memoize((signatureId: string) => database.get<Signature>(TableName.Signature).findAndObserve(signatureId));
