import type { NetworkType } from '@core/utils/consts';
import { Model } from '@nozbe/watermelondb';
import { field, text } from '@nozbe/watermelondb/decorators';
import TableName from '../../TableName';

/** The chain and explicit address choice for one provider at a browser origin. */
export class SiteNetwork extends Model {
  static table = TableName.SiteNetwork;

  @text('site_id') siteId!: string;
  @text('network_type') networkType!: NetworkType;
  @text('caip2_chain_id') caip2ChainId!: string;
  // This is a choice, not an account permission. Reads must still check both permissions.
  @field('address_id') addressId!: string | null;
}
