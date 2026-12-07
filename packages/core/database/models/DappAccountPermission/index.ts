import type { NetworkType } from '@core/utils/consts';
import { Model } from '@nozbe/watermelondb';
import { text } from '@nozbe/watermelondb/decorators';
import TableName from '../../TableName';

/** Approved local addresses, scoped to a browser origin or a WC connection key. */
export class DappAccountPermission extends Model {
  static table = TableName.DappAccountPermission;

  @text('connection_key') connectionKey!: string;
  @text('account_id') accountId!: string;
  // Browser permissions use this address as the identity on other approved chains too.
  @text('address_id') addressId!: string;
  @text('network_type') networkType!: NetworkType;
}
