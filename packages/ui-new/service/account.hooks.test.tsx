import type { QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type React from 'react';
import {
  getAccountAddressKey,
  getAccountRootKey,
  getAccountsWithAddressesKey,
  getCurrentAccountKey,
  useAccountsWithAddresses,
  useCurrentAccount,
  useCurrentAddress,
  useRemoveAccount,
  useSwitchAccount,
  useUpdateAccountNickname,
} from './account';
import { getAccountGroupRootKey } from './accountGroup';
import { getAccountGroupService, getAccountService, getAddressService, getAuthService, getNetworkService, getVaultService } from './core';
import { mockAccount, mockAddress, mockNetwork } from './mocks/fixtures';
import { createTestQueryClient, createWrapper } from './mocks/reactQuery';
import { getCurrentNetworkKey } from './network';

const mockRevokeWalletConnectAccountPermissions = jest.fn();

jest.mock('./core', () => ({
  getAccountService: jest.fn(),
  getAddressService: jest.fn(),
  getNetworkService: jest.fn(),
  getAccountGroupService: jest.fn(),
  getAuthService: jest.fn(),
  getVaultService: jest.fn(),
}));

jest.mock('./walletConnect', () => ({
  useRevokeWalletConnectAccountPermissions: () => mockRevokeWalletConnectAccountPermissions,
}));

type AccountServiceMock = {
  getCurrentAccount: jest.Mock;
  listAccounts: jest.Mock;
  getAccountById: jest.Mock;
  switchAccount: jest.Mock;
  updateAccountNickName: jest.Mock;
  setAccountHidden: jest.Mock;
};

type AccountGroupServiceMock = {
  getGroup: jest.Mock;
};

describe('account service hooks', () => {
  let queryClient: QueryClient;
  let wrapper: React.ComponentType<{ children: React.ReactNode }>;
  let service: AccountServiceMock;
  let accountGroupService: AccountGroupServiceMock;
  let authService: { getPassword: jest.Mock };
  let vaultService: { deleteVault: jest.Mock };
  let addressService: { getAddressByAccountAndChain: jest.Mock; getAddressesByAccountsAndChain: jest.Mock };

  beforeEach(() => {
    queryClient = createTestQueryClient();
    wrapper = createWrapper(queryClient);
    service = {
      getCurrentAccount: jest.fn(),
      listAccounts: jest.fn().mockResolvedValue([mockAccount]),
      getAccountById: jest.fn(),
      switchAccount: jest.fn().mockResolvedValue(undefined),
      updateAccountNickName: jest.fn().mockResolvedValue(undefined),
      setAccountHidden: jest.fn().mockResolvedValue(undefined),
    };
    accountGroupService = {
      getGroup: jest.fn(),
    };
    authService = {
      getPassword: jest.fn().mockResolvedValue('pw'),
    };
    vaultService = {
      deleteVault: jest.fn().mockResolvedValue(undefined),
    };
    addressService = {
      getAddressByAccountAndChain: jest.fn().mockResolvedValue(mockAddress),
      getAddressesByAccountsAndChain: jest.fn().mockResolvedValue([mockAddress]),
    };
    mockRevokeWalletConnectAccountPermissions.mockReset();
    mockRevokeWalletConnectAccountPermissions.mockResolvedValue(undefined);
    (getAccountService as jest.Mock).mockReturnValue(service);
    (getAddressService as jest.Mock).mockReturnValue(addressService);
    (getNetworkService as jest.Mock).mockReturnValue({ getCurrentNetwork: jest.fn().mockResolvedValue(mockNetwork) });
    (getAccountGroupService as jest.Mock).mockReturnValue(accountGroupService);
    (getAuthService as jest.Mock).mockReturnValue(authService);
    (getVaultService as jest.Mock).mockReturnValue(vaultService);
  });

  afterEach(() => {
    queryClient.clear();
    jest.clearAllMocks();
  });

  it('useCurrentAccount caches data under getCurrentAccountKey', async () => {
    service.getCurrentAccount.mockResolvedValue(mockAccount);

    const { result } = renderHook(() => ({ account: useCurrentAccount(), list: useAccountsWithAddresses() }), { wrapper });

    await waitFor(() => expect(result.current.account.isSuccess && result.current.list.isSuccess).toBe(true));
    expect(result.current.account.data).toEqual(mockAccount);
    expect(result.current.list.data).toEqual([{ ...mockAccount, address: mockAddress.address, addressId: mockAddress.addressId }]);
    expect(addressService.getAddressesByAccountsAndChain).toHaveBeenCalledWith({ accountIds: [mockAccount.id], caip2ChainId: mockNetwork.caip2ChainId });
    expect(queryClient.getQueryData(getCurrentAccountKey())).toEqual(mockAccount);

    addressService.getAddressesByAccountsAndChain.mockResolvedValue([{ ...mockAddress, caip2ChainId: 'eip155:1', addressId: 'addr_eth', address: '0xdef' }]);
    act(() => queryClient.setQueryData(getCurrentNetworkKey(), { ...mockNetwork, caip2ChainId: 'eip155:1' }));

    await waitFor(() => expect(result.current.list.data?.[0].addressId).toBe('addr_eth'));
    expect(service.listAccounts).toHaveBeenCalledTimes(1);
  });

  it('useCurrentAddress reads the explicit account and chain and keeps their caches separate', async () => {
    service.getCurrentAccount.mockResolvedValue(mockAccount);

    const { result } = renderHook(() => useCurrentAddress(), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ id: 'addr_1', value: '0xabc' });
    expect(addressService.getAddressByAccountAndChain).toHaveBeenCalledWith({ accountId: 'acc_1', caip2ChainId: mockNetwork.caip2ChainId });

    addressService.getAddressByAccountAndChain.mockResolvedValue({ ...mockAddress, addressId: 'addr_other_chain', caip2ChainId: 'eip155:1', address: '0xdef' });
    act(() => queryClient.setQueryData(getCurrentNetworkKey(), { ...mockNetwork, caip2ChainId: 'eip155:1' }));

    await waitFor(() => expect(result.current.data).toEqual({ id: 'addr_other_chain', value: '0xdef' }));
    expect(queryClient.getQueryData(getAccountAddressKey('acc_1', mockNetwork.caip2ChainId))).toEqual(mockAddress);
    expect(queryClient.getQueryData(getCurrentAccountKey())).toEqual(mockAccount);

    addressService.getAddressByAccountAndChain.mockResolvedValue(null);
    act(() => queryClient.setQueryData(getCurrentNetworkKey(), { ...mockNetwork, caip2ChainId: 'eip155:999' }));

    await waitFor(() => expect(result.current.data).toBeNull());
    expect(queryClient.getQueryData(getAccountAddressKey('acc_1', mockNetwork.caip2ChainId))).toEqual(mockAddress);
  });

  it('useSwitchAccount updates current account cache and only refetches inactive account queries', async () => {
    const targetAccount = { ...mockAccount, id: 'acc_2', nickname: 'Secondary', selected: false };
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    service.getAccountById.mockResolvedValue(targetAccount);
    queryClient.setQueryData(getAccountsWithAddressesKey(false, mockNetwork.caip2ChainId), [
      { ...mockAccount, address: '0xabc', addressId: 'addr_1' },
      { ...targetAccount, address: '0xdef', addressId: 'addr_2' },
    ]);
    const { result } = renderHook(() => useSwitchAccount(), { wrapper });

    await act(async () => {
      await result.current('acc_2');
    });

    expect(service.getAccountById).toHaveBeenCalledWith('acc_2');
    expect(service.switchAccount).toHaveBeenCalledWith('acc_2');
    expect(queryClient.getQueryData(getCurrentAccountKey())).toEqual({ ...targetAccount, selected: true });
    expect(queryClient.getQueryData(getAccountsWithAddressesKey(false, mockNetwork.caip2ChainId))).toEqual([
      { ...mockAccount, address: '0xabc', addressId: 'addr_1', selected: false },
      { ...targetAccount, address: '0xdef', addressId: 'addr_2', selected: true },
    ]);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: getAccountRootKey(), refetchType: 'inactive' });
  });

  it('useUpdateAccountNickname calls service and invalidates cache', async () => {
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useUpdateAccountNickname(), { wrapper });

    await act(async () => {
      await result.current('acc_1', 'Renamed');
    });

    expect(service.updateAccountNickName).toHaveBeenCalledWith('acc_1', 'Renamed');
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: getAccountRootKey() });
  });

  it('useRemoveAccount calls service and invalidates dependent caches', async () => {
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    service.getAccountById.mockResolvedValue({ ...mockAccount, selected: false });
    accountGroupService.getGroup.mockResolvedValue({
      id: 'group_1',
      vaultId: 'vault_1',
      isGroup: true,
    });
    const { result } = renderHook(() => useRemoveAccount(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync('acc_1');
    });

    expect(service.getAccountById).toHaveBeenCalledWith('acc_1');
    expect(accountGroupService.getGroup).toHaveBeenCalledWith('group_1', { includeHidden: true });
    expect(service.setAccountHidden).toHaveBeenCalledWith('acc_1', true);
    expect(mockRevokeWalletConnectAccountPermissions).toHaveBeenCalledWith(['acc_1']);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: getAccountRootKey() });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: getAccountGroupRootKey() });
    expect(vaultService.deleteVault).not.toHaveBeenCalled();
    expect(authService.getPassword).not.toHaveBeenCalled();
  });

  it('useRemoveAccount deletes non-group vault accounts after password check', async () => {
    service.getAccountById.mockResolvedValue({ ...mockAccount, selected: false, vaultType: 'public_address' });
    accountGroupService.getGroup.mockResolvedValue({
      id: 'group_1',
      vaultId: 'vault_1',
      isGroup: false,
    });
    const { result } = renderHook(() => useRemoveAccount(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync('acc_1');
    });

    expect(authService.getPassword).toHaveBeenCalledTimes(1);
    expect(vaultService.deleteVault).toHaveBeenCalledWith('vault_1');
    expect(service.setAccountHidden).not.toHaveBeenCalled();
  });

  it('useRemoveAccount keeps the main removal successful when WalletConnect cleanup fails', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    service.getAccountById.mockResolvedValue({ ...mockAccount, selected: false });
    accountGroupService.getGroup.mockResolvedValue({
      id: 'group_1',
      vaultId: 'vault_1',
      isGroup: true,
    });
    mockRevokeWalletConnectAccountPermissions.mockRejectedValue(new Error('disconnect failed'));
    const { result } = renderHook(() => useRemoveAccount(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync('acc_1');
    });

    await waitFor(() => {
      expect(service.setAccountHidden).toHaveBeenCalledWith('acc_1', true);
    });
    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalled();
    });
    warnSpy.mockRestore();
  });

  describe('error handling', () => {
    it('useCurrentAccount handles service errors', async () => {
      const error = new Error('Database error');
      service.getCurrentAccount.mockRejectedValue(error);

      const { result } = renderHook(() => useCurrentAccount(), { wrapper });

      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.error).toEqual(error);
    });

    it('useSwitchAccount propagates errors', async () => {
      const error = new Error('Switch failed');
      service.switchAccount.mockRejectedValue(error);
      const { result } = renderHook(() => useSwitchAccount(), { wrapper });

      await expect(
        act(async () => {
          await result.current('acc_2');
        }),
      ).rejects.toThrow('Switch failed');
    });

    it('useUpdateAccountNickname propagates errors', async () => {
      const error = new Error('Update failed');
      service.updateAccountNickName.mockRejectedValue(error);
      const { result } = renderHook(() => useUpdateAccountNickname(), { wrapper });

      await expect(
        act(async () => {
          await result.current('acc_1', 'Renamed');
        }),
      ).rejects.toThrow('Update failed');
    });

    it('useRemoveAccount propagates errors', async () => {
      const error = new Error('Remove failed');
      service.getAccountById.mockRejectedValue(error);
      const { result } = renderHook(() => useRemoveAccount(), { wrapper });

      await expect(
        act(async () => {
          await result.current.mutateAsync('acc_1');
        }),
      ).rejects.toThrow('Remove failed');
    });
  });
});
