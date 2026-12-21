import type { QueryClient } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type React from 'react';
import { getAccountGroupRootKey, useRemoveAccountGroup } from './accountGroup';
import { getAccountGroupService, getAccountService, getAuthService, getVaultService } from './core';
import { mockAccount } from './mocks/fixtures';
import { createTestQueryClient, createWrapper } from './mocks/reactQuery';

jest.mock('./core', () => ({
  getAccountGroupService: jest.fn(),
  getAccountService: jest.fn(),
  getAuthService: jest.fn(),
  getVaultService: jest.fn(),
}));

describe('account group service hooks', () => {
  let queryClient: QueryClient;
  let wrapper: React.ComponentType<{ children: React.ReactNode }>;
  let accountGroupService: { getGroup: jest.Mock };
  let accountService: { getAccountsByGroup: jest.Mock };
  let authService: { getPassword: jest.Mock };
  let vaultService: { deleteVault: jest.Mock };

  beforeEach(() => {
    queryClient = createTestQueryClient();
    wrapper = createWrapper(queryClient);
    accountGroupService = {
      getGroup: jest.fn(),
    };
    accountService = {
      getAccountsByGroup: jest.fn(),
    };
    authService = {
      getPassword: jest.fn().mockResolvedValue('pw'),
    };
    vaultService = {
      deleteVault: jest.fn().mockResolvedValue(undefined),
    };
    (getAccountGroupService as jest.Mock).mockReturnValue(accountGroupService);
    (getAccountService as jest.Mock).mockReturnValue(accountService);
    (getAuthService as jest.Mock).mockReturnValue(authService);
    (getVaultService as jest.Mock).mockReturnValue(vaultService);
  });

  afterEach(() => {
    queryClient.clear();
    jest.clearAllMocks();
  });

  it('useRemoveAccountGroup delegates vault deletion to core and invalidates group cache', async () => {
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    accountGroupService.getGroup.mockResolvedValue({
      id: 'group_1',
      vaultId: 'vault_1',
    });
    accountService.getAccountsByGroup.mockResolvedValue([
      { ...mockAccount, selected: false },
      { ...mockAccount, id: 'acc_2', selected: false },
    ]);

    const { result } = renderHook(() => useRemoveAccountGroup(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync('group_1');
    });

    expect(authService.getPassword).toHaveBeenCalledTimes(1);
    expect(vaultService.deleteVault).toHaveBeenCalledWith('vault_1');
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: getAccountGroupRootKey() });
  });

  it('useRemoveAccountGroup rejects deleting a group with a selected account', async () => {
    accountGroupService.getGroup.mockResolvedValue({
      id: 'group_1',
      vaultId: 'vault_1',
    });
    accountService.getAccountsByGroup.mockResolvedValue([mockAccount]);

    const { result } = renderHook(() => useRemoveAccountGroup(), { wrapper });

    await expect(
      act(async () => {
        await result.current.mutateAsync('group_1');
      }),
    ).rejects.toThrow('Selected account group cannot be removed.');

    expect(vaultService.deleteVault).not.toHaveBeenCalled();
  });
});
