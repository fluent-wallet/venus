import type { NetworkType } from '@core/utils/consts';
import { Model } from '@nozbe/watermelondb';
import { text } from '@nozbe/watermelondb/decorators';
import TableName from '../../TableName';

/** An approved address owned by this exact Account, usable within its chain family. */
export class SiteAccountPermission extends Model {
  static table = TableName.SiteAccountPermission;

  @text('site_id') siteId!: string;
  @text('account_id') accountId!: string;
  @text('network_type') networkType!: NetworkType;
  // Keep the original chain so the target provider can compare addresses across networks.
  @text('caip2_chain_id') caip2ChainId!: string;
  @text('address') address!: string;
}
