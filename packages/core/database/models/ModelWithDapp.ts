import type { DappInfo } from '@core/types/dapp';
import { Model } from '@nozbe/watermelondb';
import { field } from '@nozbe/watermelondb/decorators';

export abstract class ModelWithDapp extends Model {
  @field('dapp_origin') private dappOrigin!: string | null;
  @field('dapp_name') private dappName!: string | null;
  @field('dapp_icon') private dappIcon!: string | null;

  get dapp(): DappInfo | null {
    if (!this.dappOrigin) return null;
    return { origin: this.dappOrigin, name: this.dappName ?? this.dappOrigin, icon: this.dappIcon };
  }

  set dapp(info: DappInfo | null) {
    this.dappOrigin = info?.origin ?? null;
    this.dappName = info?.name ?? null;
    this.dappIcon = info?.icon ?? null;
  }
}
