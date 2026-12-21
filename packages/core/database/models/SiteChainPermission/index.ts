import { Model } from '@nozbe/watermelondb';
import { text } from '@nozbe/watermelondb/decorators';
import TableName from '../../TableName';

/** Chains approved by a browser origin, independent of its account permissions. */
export class SiteChainPermission extends Model {
  static table = TableName.SiteChainPermission;

  @text('site_id') siteId!: string;
  @text('caip2_chain_id') caip2ChainId!: string;
}
