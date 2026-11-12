import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { type BrowserHistoryItem, getBrowserHistoryService } from './core';

export const getBrowserHistoryKey = () => ['browser', 'history'] as const;
const EMPTY_HISTORY: BrowserHistoryItem[] = [];

export function useBrowserHistory() {
  const service = getBrowserHistoryService();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: getBrowserHistoryKey(),
    queryFn: () => service.list(),
    staleTime: Infinity,
  });

  const updateHistory = useCallback(
    async (change: () => Promise<BrowserHistoryItem[]>) => {
      await queryClient.cancelQueries({ queryKey: getBrowserHistoryKey() });
      const history = await change();
      queryClient.setQueryData(getBrowserHistoryKey(), history);
    },
    [queryClient],
  );

  const addHistory = useCallback((page: Pick<BrowserHistoryItem, 'url' | 'title'>) => updateHistory(() => service.add(page)), [service, updateHistory]);
  const updateHistoryIcon = useCallback((url: string, iconUrl: string) => updateHistory(() => service.updateIcon(url, iconUrl)), [service, updateHistory]);
  const removeHistory = useCallback((url: string) => updateHistory(() => service.remove(url)), [service, updateHistory]);

  return { history: query.data ?? EMPTY_HISTORY, addHistory, updateHistoryIcon, removeHistory };
}
