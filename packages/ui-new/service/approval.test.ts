import { NetworkType } from '@core/utils/consts';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useRpcApproval } from './approval';
import { createTestQueryClient, createWrapper } from './mocks/reactQuery';

const mockApproveRequest = jest.fn();
const mockApprovalService = { activeApproval: { approvalId: 'approval_1', status: 'pending' }, cancel: jest.fn() };

jest.mock('./core', () => ({
  getApprovalService: () => mockApprovalService,
  getDappRpcService: () => ({ approveRequest: mockApproveRequest }),
}));

it('starts authentication once on a double tap and allows retry after cancellation', async () => {
  const authentication = Promise.withResolvers<void>();
  mockApproveRequest.mockReturnValueOnce(authentication.promise).mockResolvedValue(undefined);
  const { result } = renderHook(() => useRpcApproval('approval_1', NetworkType.Ethereum), { wrapper: createWrapper(createTestQueryClient()) });

  const first = result.current.approve();
  void result.current.approve();
  await waitFor(() => expect(result.current.processing).toBe(true));
  expect(mockApproveRequest).toHaveBeenCalledTimes(1);

  const canceled = new Error('Authentication canceled');
  await act(async () => {
    authentication.reject(canceled);
    await expect(first).rejects.toBe(canceled);
  });
  await waitFor(() => expect(result.current.processing).toBe(false));

  await act(async () => result.current.approve());
  expect(mockApproveRequest).toHaveBeenCalledTimes(2);
});
