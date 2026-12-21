import { Q } from '@nozbe/watermelondb';
import { useAtomValue } from 'jotai';
import { atomFamily, atomWithObservable } from 'jotai/utils';
import { of, switchMap } from 'rxjs';
import database from '../../../../database';
import type { Address } from '../../../../database/models/Address';
import { observeNetworkById } from '../../../../database/models/Network/query';
import TableName from '../../../../database/TableName';

const addressesAtomFamilyOfNetwork = atomFamily((networkId: string | undefined | null) =>
  atomWithObservable(
    () =>
      !networkId
        ? of([])
        : observeNetworkById(networkId).pipe(
            switchMap((network) => database.get<Address>(TableName.Address).query(Q.where('caip2_chain_id', network.caip2ChainId)).observe()),
          ),
    {
      initialValue: [],
    },
  ),
);

export const useAddressesOfNetwork = (networkId: string | undefined | null) => useAtomValue(addressesAtomFamilyOfNetwork(networkId));
