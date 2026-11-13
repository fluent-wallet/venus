import { act, renderHook, waitFor } from '@testing-library/react-native';
import { getBrowserHistoryKey, useBrowserHistory } from './browserHistory';
import { getBrowserHistoryService } from './core';
import { createTestQueryClient, createWrapper } from './mocks/reactQuery';

jest.mock('./core', () => ({ getBrowserHistoryService: jest.fn() }));

describe('browser history cache', () => {
  it('loads persisted history and shares changes across consumers', async () => {
    const queryClient = createTestQueryClient();
    const wrapper = createWrapper(queryClient);
    const item = { url: 'https://example.com/', title: 'Example', visitedAt: 1 };
    const service = { list: jest.fn().mockResolvedValue([item]), remove: jest.fn().mockResolvedValue([]) };
    (getBrowserHistoryService as jest.Mock).mockReturnValue(service);
    const first = renderHook(() => useBrowserHistory(), { wrapper });
    const second = renderHook(() => useBrowserHistory(), { wrapper });
    try {
      await waitFor(() => expect(second.result.current.history).toEqual([item]));
      await act(async () => first.result.current.removeHistory(item.url));
      await waitFor(() => expect(second.result.current.history).toEqual([]));
      expect(service.remove).toHaveBeenCalledWith(item.url);
      expect(queryClient.getQueryData(getBrowserHistoryKey())).toEqual([]);
    } finally {
      first.unmount();
      second.unmount();
      queryClient.clear();
    }
  });

  it('prevents an older in-flight read from replacing a newly saved visit', async () => {
    const queryClient = createTestQueryClient();
    let finishRead: (entries: unknown[]) => void = () => undefined;
    const read = new Promise<unknown[]>((resolve) => {
      finishRead = resolve;
    });
    const visit = { url: 'https://example.com/', title: 'Example', iconUrl: 'https://example.com/icon.png' };
    const item = { ...visit, visitedAt: 1 };
    const service = { list: jest.fn(() => read), add: jest.fn().mockResolvedValue([item]) };
    (getBrowserHistoryService as jest.Mock).mockReturnValue(service);
    const { result, unmount } = renderHook(() => useBrowserHistory(), { wrapper: createWrapper(queryClient) });
    try {
      await act(async () => result.current.addHistory(visit));
      expect(service.add).toHaveBeenCalledWith(visit);
      await act(async () => {
        finishRead([]);
      });
      await waitFor(() => expect(result.current.history).toEqual([item]));
    } finally {
      unmount();
      queryClient.clear();
    }
  });
});
