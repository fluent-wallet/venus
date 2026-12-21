import { inject, injectable } from 'inversify';
import { KeyValueStorageService } from './KeyValueStorageService';

export type BrowserTab = {
  id: string;
  url: string | null;
  iconUrl?: string;
  previewUri?: string;
};

export type BrowserTabsState = {
  tabs: BrowserTab[];
  activeTabId: string | null;
};

const STORAGE_KEY = 'browserTabs';

@injectable()
export class BrowserTabsService {
  @inject(KeyValueStorageService)
  private readonly storage!: KeyValueStorageService;

  private pendingSave: Promise<void> = Promise.resolve();

  async get(): Promise<BrowserTabsState> {
    await this.pendingSave;
    return (await this.storage.get<BrowserTabsState>(STORAGE_KEY)) ?? { tabs: [], activeTabId: null };
  }

  save(state: BrowserTabsState): Promise<void> {
    const save = this.pendingSave.then(() => this.storage.set(STORAGE_KEY, state));
    this.pendingSave = save.catch(() => undefined);
    return save;
  }

  clear(): Promise<void> {
    return this.save({ tabs: [], activeTabId: null });
  }
}
