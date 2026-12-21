import 'reflect-metadata';

import type { ActiveApproval } from '@core/modules/approvals';
import { type CoreEventMap, InMemoryEventBus } from '@core/modules/eventBus';
import { SignatureFilterOption } from '@core/services/signing/types';
import type { QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { getAccountAddressKey, getAccountListKey, getAccountsWithAddressesKey, getCurrentAccountKey } from './account';
import { getCurrentApprovalKey } from './approval';
import type { AppApprovalRequest } from './approvalTypes';
import { getAssetsByAddressKey } from './asset';
import { mockAccount, mockAddress, mockAsset, mockNetwork } from './mocks/fixtures';
import { createTestQueryClient, createWrapper } from './mocks/reactQuery';
import { getCurrentNetworkKey } from './network';
import { getNftCollectionsByAddressKey, getNftItemsKey } from './nft';
import { useRuntimeEventBridge } from './runtimeBridge';
import { getSignatureRecordsKey } from './signature';
import { getActivityTransactionsByAddressKey, getTransactionsByAddressKey } from './transaction';

jest.mock('@react-navigation/native', () => ({
  StackActions: jest.requireActual('@react-navigation/routers').StackActions,
}));

const mockGetRuntimeEventBus = jest.fn();
const mockGetAuthService = jest.fn();
const mockGetApprovalService = jest.fn();
const mockGetBiometricVaultPassword = jest.fn();

jest.mock('./core', () => ({
  getAuthService: () => mockGetAuthService(),
  getApprovalService: () => mockGetApprovalService(),
  getRuntimeEventBus: () => mockGetRuntimeEventBus(),
}));

jest.mock('./biometricVaultPasswordStore', () => ({
  getBiometricVaultPassword: (params: { promptTitle: string }) => mockGetBiometricVaultPassword(params),
}));

const browserApproval = {
  approvalId: 'approval2',
  status: 'pending',
  request: { provider: 'browser', type: 'connection', origin: 'https://dapp.example', caip2ChainId: 'eip155:1030', networkLocked: true },
} satisfies ActiveApproval & { request: AppApprovalRequest };

describe('runtimeBridge', () => {
  let queryClient: QueryClient;
  let eventBus: InMemoryEventBus<CoreEventMap>;
  let wrapper: ReturnType<typeof createWrapper>;
  let navigation: Parameters<typeof useRuntimeEventBridge>[0];
  let auth: { cancelPasswordRequest: jest.Mock; resolvePassword: jest.Mock; rejectPasswordRequest: jest.Mock };

  beforeEach(() => {
    queryClient = createTestQueryClient();
    eventBus = new InMemoryEventBus<CoreEventMap>();
    wrapper = createWrapper(queryClient);
    navigation = {
      dispatch: jest.fn(),
      getState: jest.fn(() => ({ key: 'root', index: 0, routes: [{ key: 'home', name: 'Home' }] })),
      navigate: jest.fn(),
    } as unknown as typeof navigation;
    auth = { cancelPasswordRequest: jest.fn(), resolvePassword: jest.fn(), rejectPasswordRequest: jest.fn() };
    mockGetRuntimeEventBus.mockReturnValue(eventBus);
    mockGetAuthService.mockReturnValue(auth);
    mockGetApprovalService.mockReturnValue({ activeApproval: null });
    mockGetBiometricVaultPassword.mockReset();
  });

  afterEach(() => {
    queryClient.clear();
    jest.clearAllMocks();
  });

  it('restores an approval once and replaces it with the next queued approval, closing its child routes', () => {
    const current = {
      approvalId: 'approval1',
      status: 'pending',
      request: {
        provider: 'wallet-connect',
        type: 'proposal',
        origin: 'https://dapp.example',
        metadata: { name: 'DApp', url: 'https://dapp.example' },
        chains: ['eip155:1'],
        requiredChains: ['eip155:1'],
        accountId: null,
      },
    } satisfies ActiveApproval & { request: AppApprovalRequest };
    mockGetApprovalService.mockReturnValue({ activeApproval: current });
    (navigation.getState as jest.Mock).mockReturnValue({
      key: 'root',
      index: 1,
      routes: [
        { key: 'home', name: 'Home' },
        { key: 'input', name: 'ExternalInputHandler' },
      ],
    });
    renderHook(() => useRuntimeEventBridge(navigation), { wrapper });
    expect(navigation.dispatch).toHaveBeenCalledWith({
      type: 'REPLACE',
      payload: { name: 'WalletConnectProposal', params: { approvalId: current.approvalId, request: current.request } },
    });

    (navigation.getState as jest.Mock).mockReturnValue({
      key: 'root',
      index: 2,
      routes: [
        { key: 'home', name: 'Home' },
        { key: 'proposal', name: 'WalletConnectProposal', params: { approvalId: current.approvalId } },
        { key: 'selector', name: 'ConnectionAccountSelector', params: { approvalId: current.approvalId } },
      ],
    });
    act(() => eventBus.emit('approvals/changed', { current }));
    act(() => eventBus.emit('approvals/changed', { current: { ...current, status: 'processing' } }));
    expect(navigation.dispatch).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData(getCurrentApprovalKey())).toMatchObject({ status: 'processing' });

    act(() => eventBus.emit('approvals/changed', { current: browserApproval }));
    expect(navigation.dispatch).toHaveBeenNthCalledWith(2, { type: 'POP', payload: { count: 2 }, target: 'root' });
    expect(navigation.dispatch).toHaveBeenNthCalledWith(3, {
      type: 'PUSH',
      payload: {
        name: 'ConnectWebsite',
        params: {
          approvalId: browserApproval.approvalId,
          origin: browserApproval.request.origin,
          caip2ChainId: browserApproval.request.caip2ChainId,
          networkLocked: true,
        },
      },
    });
    expect(navigation.dispatch).toHaveBeenCalledTimes(3);
    (navigation.getState as jest.Mock).mockReturnValue({
      key: 'root',
      index: 1,
      routes: [
        { key: 'home', name: 'Home' },
        { key: 'connection', name: 'ConnectWebsite', params: { approvalId: browserApproval.approvalId } },
      ],
    });
    act(() => eventBus.emit('approvals/changed', { current: null }));
    expect(navigation.dispatch).toHaveBeenLastCalledWith({ type: 'POP', payload: { count: 1 }, target: 'root' });
    expect(queryClient.getQueryData(getCurrentApprovalKey())).toBeNull();
  });

  it('invalidates signature queries on signature/changed', () => {
    const key = getSignatureRecordsKey('addr_1', SignatureFilterOption.All, 20);
    queryClient.setQueryData(key, []);
    renderHook(() => useRuntimeEventBridge(navigation), { wrapper });

    act(() => eventBus.emit('signature/changed', { addressId: 'addr_1', signatureId: 'sig_1', reason: 'created' }));

    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it('updates the current account immediately and marks cached account lists stale', () => {
    const nextAccount = { ...mockAccount, id: 'acc_2', nickname: 'Secondary' };
    queryClient.setQueryData(getCurrentAccountKey(), mockAccount);
    queryClient.setQueryData(getAccountListKey(), [mockAccount]);
    const listKey = getAccountsWithAddressesKey(false, mockNetwork.caip2ChainId);
    const currentItem = { ...mockAccount, address: mockAddress.address, addressId: mockAddress.addressId };
    const nextItem = { ...nextAccount, address: '0xdef', addressId: 'addr_2', selected: false };
    queryClient.setQueryData(listKey, [currentItem, nextItem]);
    renderHook(() => useRuntimeEventBridge(navigation), { wrapper });

    act(() => eventBus.emit('account/current-changed', { account: nextAccount }));

    expect(queryClient.getQueryData(getCurrentAccountKey())).toEqual(nextAccount);
    expect(queryClient.getQueryState(getAccountListKey())?.isInvalidated).toBe(true);
    expect(queryClient.getQueryData(listKey)).toEqual([
      { ...currentItem, selected: false },
      { ...nextItem, selected: true },
    ]);

    queryClient.setQueryData(getAccountListKey(), [nextAccount]);
    queryClient.setQueryData(getAccountAddressKey(nextAccount.id, mockNetwork.caip2ChainId), mockAddress);
    act(() => eventBus.emit('network/current-changed', { network: mockNetwork }));

    expect(queryClient.getQueryData(getCurrentNetworkKey())).toEqual(mockNetwork);
    expect(queryClient.getQueryState(getAccountListKey())?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(getAccountAddressKey(nextAccount.id, mockNetwork.caip2ChainId))?.isInvalidated).toBe(true);
  });

  it('caches balances and refreshes history when a token is added', () => {
    const history = getActivityTransactionsByAddressKey('addr_1', 'finished');
    queryClient.setQueryData(history, []);
    renderHook(() => useRuntimeEventBridge(navigation), { wrapper });

    act(() =>
      eventBus.emit('assets-sync/succeeded', {
        key: { addressId: 'addr_1' },
        reason: 'manual',
        runId: 'run_1',
        timestampMs: 0,
        updatedCount: 1,
        snapshot: { assets: [mockAsset] },
      }),
    );

    expect(queryClient.getQueryData(getAssetsByAddressKey('addr_1'))).toEqual([mockAsset]);
    expect(queryClient.getQueryState(history)?.isInvalidated).toBe(false);

    act(() => eventBus.emit('assets/added'));
    expect(queryClient.getQueryState(history)?.isInvalidated).toBe(true);
  });

  it('refreshes transactions on either transaction event and leaves NFT queries unchanged', () => {
    const transactionsKey = getTransactionsByAddressKey('addr_1', 'pending', 20);
    const directoryKey = getNftCollectionsByAddressKey('addr_1');
    const itemsKey = getNftItemsKey('addr_1', '0xabc');
    renderHook(() => useRuntimeEventBridge(navigation), { wrapper });

    for (const event of ['tx/created', 'tx/updated'] as const) {
      for (const key of [transactionsKey, directoryKey, itemsKey]) queryClient.setQueryData(key, []);
      const key = { addressId: 'addr_1', networkId: 'net_1' };
      act(() => {
        if (event === 'tx/created') eventBus.emit(event, { key, txId: 'tx_1' });
        else eventBus.emit(event, { key, txIds: ['tx_1'], timestampMs: 0 });
      });
      expect(queryClient.getQueryState(transactionsKey)?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(directoryKey)?.isInvalidated).toBe(false);
      expect(queryClient.getQueryState(itemsKey)?.isInvalidated).toBe(false);
    }
  });

  it('resolves biometrics requests without routing to password verify', async () => {
    mockGetBiometricVaultPassword.mockResolvedValue('vault-password');
    renderHook(() => useRuntimeEventBridge(navigation), { wrapper });

    act(() => eventBus.emit('auth/credential-requested', { requestId: 'auth_1', kind: 'biometrics' }));

    await waitFor(() => expect(auth.resolvePassword).toHaveBeenCalledWith({ requestId: 'auth_1', password: 'vault-password' }));
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(auth.rejectPasswordRequest).not.toHaveBeenCalled();
  });

  it('cancels waiting authentication and stops handling runtime events on unmount', () => {
    const { unmount } = renderHook(() => useRuntimeEventBridge(navigation), { wrapper });
    act(() => eventBus.emit('auth/credential-requested', { requestId: 'auth_1', kind: 'password' }));
    expect(navigation.navigate).toHaveBeenCalledWith('PasswordVerify', { requestId: 'auth_1' });

    unmount();
    expect(auth.cancelPasswordRequest).toHaveBeenCalledWith({ requestId: 'auth_1' });
    act(() => {
      eventBus.emit('auth/credential-requested', { requestId: 'auth_2', kind: 'password' });
      eventBus.emit('approvals/changed', { current: browserApproval });
    });
    expect(navigation.navigate).toHaveBeenCalledTimes(1);
    expect(navigation.dispatch).not.toHaveBeenCalled();
    expect(auth.cancelPasswordRequest).toHaveBeenCalledTimes(1);
  });
});
