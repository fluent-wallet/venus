import { inject, injectable } from 'inversify';
import { KeyValueStorageService } from './KeyValueStorageService';

export type BrowserHistoryItem = {
  url: string;
  title: string;
  visitedAt: number;
  iconUrl?: string;
};

const HISTORY_KEY = 'browserHistory';
const HISTORY_LIMIT = 20;

@injectable()
export class BrowserHistoryService {
  @inject(KeyValueStorageService)
  private readonly storage!: KeyValueStorageService;

  private pendingUpdate: Promise<unknown> = Promise.resolve();

  async list(): Promise<BrowserHistoryItem[]> {
    await this.pendingUpdate;
    return (await this.storage.get<BrowserHistoryItem[]>(HISTORY_KEY)) ?? [];
  }

  add({ url, title, iconUrl }: Pick<BrowserHistoryItem, 'url' | 'title' | 'iconUrl'>): Promise<BrowserHistoryItem[]> {
    return this.update((history) => {
      const previous = history.find((item) => item.url === url);
      const visit = { url, title, visitedAt: Date.now(), iconUrl: iconUrl ?? previous?.iconUrl };
      return [visit, ...history.filter((item) => item.url !== url)].slice(0, HISTORY_LIMIT);
    });
  }

  remove(url: string): Promise<BrowserHistoryItem[]> {
    return this.update((history) => history.filter((item) => item.url !== url));
  }

  clear(): Promise<BrowserHistoryItem[]> {
    return this.update(() => []);
  }

  private update(change: (history: BrowserHistoryItem[]) => BrowserHistoryItem[]): Promise<BrowserHistoryItem[]> {
    // Serialize read-modify-write operations so visits and deletions cannot overwrite each other.
    const update = this.pendingUpdate.then(async () => {
      const history = (await this.storage.get<BrowserHistoryItem[]>(HISTORY_KEY)) ?? [];
      const next = change(history);
      await this.storage.set(HISTORY_KEY, next);
      return next;
    });
    this.pendingUpdate = update.catch(() => undefined);
    return update;
  }
}
