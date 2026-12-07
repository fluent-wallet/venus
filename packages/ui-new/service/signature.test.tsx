import { type ISigningHistoryEntry, SignatureFilterOption, SignType } from '@core/services/signing/types';
import type { QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type React from 'react';
import { useCurrentAddress } from './account';
import { getSigningHistoryService } from './core';
import { createTestQueryClient, createWrapper } from './mocks/reactQuery';
import {
  getInfiniteSignatureRecordsKey,
  getSignatureRecordsCountKey,
  getSignatureRecordsKey,
  useInfiniteSignatureRecordsOfAddress,
  useSignatureRecordsCountOfAddress,
  useSignatureRecordsCountOfCurrentAddress,
  useSignatureRecordsOfAddress,
  useSignatureRecordsOfCurrentAddress,
} from './signature';

jest.mock('./core', () => ({ getSigningHistoryService: jest.fn() }));
jest.mock('./account', () => ({ useCurrentAddress: jest.fn() }));

type SigningHistoryServiceMock = {
  list: jest.Mock;
  count: jest.Mock;
};

describe('signature service hooks', () => {
  let queryClient: QueryClient;
  let wrapper: React.ComponentType<{ children: React.ReactNode }>;
  let service: SigningHistoryServiceMock;

  const mockRecord: ISigningHistoryEntry = {
    id: 'sig_1',
    addressId: 'addr_1',
    txId: null,
    dapp: null,
    tx: null,
    signType: SignType.STR,
    message: '0xdeadbeef',
    createdAt: 1_700_000_000_000,
  };

  beforeEach(() => {
    queryClient = createTestQueryClient();
    wrapper = createWrapper(queryClient);
    service = {
      list: jest.fn(),
      count: jest.fn(),
    };
    (getSigningHistoryService as jest.Mock).mockReturnValue(service);
    (useCurrentAddress as jest.Mock).mockReturnValue({ data: { id: 'addr_1', value: '0xabc' }, isSuccess: true });
  });

  afterEach(() => {
    queryClient.clear();
    jest.clearAllMocks();
  });

  it('useSignatureRecordsOfAddress caches by records key', async () => {
    service.list.mockResolvedValue([mockRecord]);

    const { result } = renderHook(() => useSignatureRecordsOfAddress('addr_1', { filter: SignatureFilterOption.All, limit: 20, offset: 0 }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(service.list).toHaveBeenCalledWith({ addressId: 'addr_1', filter: SignatureFilterOption.All, limit: 20, offset: 0 });
    expect(queryClient.getQueryData(getSignatureRecordsKey('addr_1', SignatureFilterOption.All, 20, 0))).toEqual([mockRecord]);
  });

  it('useSignatureRecordsCountOfAddress caches by count key', async () => {
    service.count.mockResolvedValue(12);

    const { result } = renderHook(() => useSignatureRecordsCountOfAddress('addr_1', SignatureFilterOption.Message), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(service.count).toHaveBeenCalledWith({ addressId: 'addr_1', filter: SignatureFilterOption.Message });
    expect(queryClient.getQueryData(getSignatureRecordsCountKey('addr_1', SignatureFilterOption.Message))).toBe(12);
  });

  it('useSignatureRecordsOfCurrentAddress derives addressId from useCurrentAddress()', async () => {
    service.list.mockResolvedValue([mockRecord]);

    const { result } = renderHook(() => useSignatureRecordsOfCurrentAddress({ filter: SignatureFilterOption.All }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(service.list).toHaveBeenCalledWith({ addressId: 'addr_1', filter: SignatureFilterOption.All, limit: undefined, offset: undefined });
  });

  it('useSignatureRecordsCountOfCurrentAddress derives addressId from useCurrentAddress()', async () => {
    service.count.mockResolvedValue(1);

    const { result } = renderHook(() => useSignatureRecordsCountOfCurrentAddress(SignatureFilterOption.All), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(service.count).toHaveBeenCalledWith({ addressId: 'addr_1', filter: SignatureFilterOption.All });
  });

  it('disables current-address hooks when no current address', async () => {
    (useCurrentAddress as jest.Mock).mockReturnValue({ data: null });

    const recordsHook = renderHook(() => useSignatureRecordsOfCurrentAddress({ filter: SignatureFilterOption.All }), { wrapper });
    const countHook = renderHook(() => useSignatureRecordsCountOfCurrentAddress(SignatureFilterOption.All), { wrapper });

    await waitFor(() => expect(recordsHook.result.current.isSuccess).toBe(true));
    await waitFor(() => expect(countHook.result.current.isSuccess).toBe(true));

    expect(service.list).not.toHaveBeenCalled();
    expect(service.count).not.toHaveBeenCalled();

    expect(recordsHook.result.current.data).toEqual([]);
    expect(countHook.result.current.data).toBe(0);
  });

  it('useInfiniteSignatureRecordsOfAddress keeps snapshot pagination and resets compensation when the address changes', async () => {
    const secondRecord: ISigningHistoryEntry = {
      ...mockRecord,
      id: 'sig_2',
      createdAt: 1_700_000_000_100,
    };
    const thirdRecord: ISigningHistoryEntry = {
      ...mockRecord,
      id: 'sig_3',
      createdAt: 1_700_000_000_200,
    };
    const addr2Record: ISigningHistoryEntry = {
      ...mockRecord,
      id: 'sig_addr_2_1',
      addressId: 'addr_2',
      createdAt: 1_700_000_000_300,
    };
    const liveCountByAddress = {
      addr_1: 3,
      addr_2: 1,
    };

    service.list.mockImplementation(async ({ addressId, offset, limit }: { addressId: string; offset?: number; limit?: number }) => {
      expect(limit).toBe(2);
      if (addressId === 'addr_1' && offset === 0) return [mockRecord, secondRecord];
      if (addressId === 'addr_1' && offset === 3) return [thirdRecord];
      if (addressId === 'addr_2' && offset === 0) return [addr2Record];
      return [];
    });
    service.count.mockImplementation(async ({ addressId }: { addressId: 'addr_1' | 'addr_2' }) => liveCountByAddress[addressId]);

    const { result, rerender } = renderHook(
      ({ currentAddressId }: { currentAddressId: string }) =>
        useInfiniteSignatureRecordsOfAddress(currentAddressId, { filter: SignatureFilterOption.All, pageSize: 2 }),
      {
        initialProps: { currentAddressId: 'addr_1' },
        wrapper,
      },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await waitFor(() => expect(queryClient.getQueryData(getSignatureRecordsCountKey('addr_1', SignatureFilterOption.All))).toBe(3));
    expect(result.current.data?.pages).toEqual([[mockRecord, secondRecord]]);
    expect(queryClient.getQueryData(getInfiniteSignatureRecordsKey('addr_1', SignatureFilterOption.All, 2))).toBeTruthy();

    liveCountByAddress.addr_1 = 4;
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: getSignatureRecordsCountKey('addr_1', SignatureFilterOption.All) });
    });
    await waitFor(() => expect(service.count).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(queryClient.getQueryData(getSignatureRecordsCountKey('addr_1', SignatureFilterOption.All))).toBe(4));

    await act(async () => {
      await result.current.fetchNextPage();
    });

    await waitFor(() => expect(result.current.data?.pages).toEqual([[mockRecord, secondRecord], [thirdRecord]]));
    expect(service.list).toHaveBeenNthCalledWith(1, { addressId: 'addr_1', filter: SignatureFilterOption.All, limit: 2, offset: 0 });
    expect(service.list).toHaveBeenNthCalledWith(2, { addressId: 'addr_1', filter: SignatureFilterOption.All, limit: 2, offset: 3 });
    expect(result.current.hasNextPage).toBe(false);

    rerender({ currentAddressId: 'addr_2' });

    await waitFor(() => expect(queryClient.getQueryData(getSignatureRecordsCountKey('addr_2', SignatureFilterOption.All))).toBe(1));
    await waitFor(() => expect(result.current.data?.pages).toEqual([[addr2Record]]));

    const addr2Calls = service.list.mock.calls.map(([params]) => params).filter((params) => params.addressId === 'addr_2');
    expect(addr2Calls).toEqual([{ addressId: 'addr_2', filter: SignatureFilterOption.All, limit: 2, offset: 0 }]);
  });
});
