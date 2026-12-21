import { Q } from '@nozbe/watermelondb';
import type { Database } from '../..';
import TableName from '../../TableName';
import type { Network } from '.';

export async function findNetworkByCaip2ChainId(database: Database, caip2ChainId: string): Promise<Network | null> {
  const networks = await database.get<Network>(TableName.Network).query(Q.where('caip2_chain_id', caip2ChainId)).fetch();
  return networks.length === 1 ? networks[0] : null;
}
