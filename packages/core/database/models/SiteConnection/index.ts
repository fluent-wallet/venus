import { Model } from '@nozbe/watermelondb';
import { field, text } from '@nozbe/watermelondb/decorators';
import TableName from '../../TableName';

/** The current wallet account for one browser origin. */
export class SiteConnection extends Model {
  static table = TableName.SiteConnection;

  @text('origin') origin!: string;
  // Null after the selected account is deleted; another account is never selected silently.
  @field('account_id') accountId!: string | null;
}
