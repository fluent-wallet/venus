import { getQueryClient, getUiPreferencesService } from '@service/core';
import { createTestQueryClient, createWrapper } from '@service/mocks/reactQuery';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useExternalWebsiteWarning } from './useExternalWebsiteWarning';

jest.mock('@service/core', () => ({ getQueryClient: jest.fn(), getUiPreferencesService: jest.fn() }));

function setupPreferences(write?: () => Promise<void>) {
  let enabled = true;
  const preferences = {
    getExternalWebsiteWarningEnabled: async () => enabled,
    setExternalWebsiteWarningEnabled: async (value: boolean) => {
      await write?.();
      enabled = value;
    },
  };
  (getUiPreferencesService as jest.Mock).mockReturnValue(preferences);
  return preferences;
}

it('cancels without saving a preference and restores a confirmed opt-out after query client recreation', async () => {
  const preferences = setupPreferences();
  const client = createTestQueryClient();
  (getQueryClient as jest.Mock).mockReturnValue(client);
  const visit = jest.fn();
  const first = renderHook(() => useExternalWebsiteWarning(visit), { wrapper: createWrapper(client) });
  await act(async () => {
    await first.result.current.requestVisit('https://cancel.example/');
  });
  await waitFor(() => expect(first.result.current.pendingUrl).toBe('https://cancel.example/'));
  act(() => first.result.current.cancelVisit());
  expect(visit).not.toHaveBeenCalled();
  await expect(preferences.getExternalWebsiteWarningEnabled()).resolves.toBe(true);

  await act(async () => {
    await first.result.current.requestVisit('https://confirmed.example/');
  });
  await act(async () => {
    await first.result.current.confirmVisit(true);
  });
  expect(visit).toHaveBeenCalledTimes(1);
  expect(visit).toHaveBeenCalledWith('https://confirmed.example/');
  await expect(preferences.getExternalWebsiteWarningEnabled()).resolves.toBe(false);
  first.unmount();
  client.clear();

  const restoredClient = createTestQueryClient();
  (getQueryClient as jest.Mock).mockReturnValue(restoredClient);
  const restored = renderHook(() => useExternalWebsiteWarning(visit), { wrapper: createWrapper(restoredClient) });
  try {
    await act(async () => {
      await restored.result.current.requestVisit('https://next.example/');
    });
    expect(visit).toHaveBeenLastCalledWith('https://next.example/');
    expect(restored.result.current.pendingUrl).toBeNull();
  } finally {
    restored.unmount();
    restoredClient.clear();
  }
});

it('opens a pending URL once when confirmation is pressed twice before the preference write completes', async () => {
  let finishWrite: () => void = () => undefined;
  const write = new Promise<void>((resolve) => {
    finishWrite = resolve;
  });
  setupPreferences(() => write);
  const client = createTestQueryClient();
  (getQueryClient as jest.Mock).mockReturnValue(client);
  const visit = jest.fn();
  const hook = renderHook(() => useExternalWebsiteWarning(visit), { wrapper: createWrapper(client) });
  try {
    await act(async () => {
      await hook.result.current.requestVisit('https://once.example/');
    });
    await act(async () => {
      const first = hook.result.current.confirmVisit(true);
      const second = hook.result.current.confirmVisit(true);
      finishWrite();
      await Promise.all([first, second]);
    });
    expect(visit).toHaveBeenCalledTimes(1);
    expect(visit).toHaveBeenCalledWith('https://once.example/');
  } finally {
    hook.unmount();
    client.clear();
  }
});
