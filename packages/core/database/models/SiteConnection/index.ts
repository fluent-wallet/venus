import { Model } from '@nozbe/watermelondb';
import { field, text } from '@nozbe/watermelondb/decorators';
import TableName from '../../TableName';

/** One browser origin. Its account choice is shared by both injected providers. */
export class SiteConnection extends Model {
  static table = TableName.SiteConnection;

  @text('origin') origin!: string;
  // Null after the selected account is deleted; another account is never selected silently.
  @field('account_id') accountId!: string | null;
  // The SiteNetwork row displayed by the browser controls; both providers keep their own networks.
  @field('selected_network_id') selectedNetworkId!: string | null;
}
