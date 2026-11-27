import { CHAIN_RPC_ABORTED, CHAIN_RPC_ERROR_RESPONSE, CHAIN_RPC_HTTP_ERROR, CHAIN_RPC_INVALID_RESPONSE, CHAIN_RPC_TIMEOUT, type CoreError } from '@core/errors';
import { HttpJsonRpcClient } from './HttpJsonRpcClient';

const createJsonResponse = (json: unknown, overrides: Partial<Response> = {}): Response => {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    json: jest.fn().mockResolvedValue(json),
    ...overrides,
  } as unknown as Response;
};

const createAbortableFetch = (): jest.Mock => {
  return jest.fn().mockImplementation((_input: unknown, init?: RequestInit) => {
    return new Promise((_resolve, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) {
        reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        return;
      }

      signal?.addEventListener(
        'abort',
        () => {
          reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        },
        { once: true },
      );
    });
  });
};

describe('HttpJsonRpcClient', () => {
  const endpoint = 'https://rpc.example';

  it('request(): preserves an empty byte result', async () => {
    const fetchFn = jest.fn().mockResolvedValue(createJsonResponse({ jsonrpc: '2.0', id: 1, result: '0x' }));
    await expect(new HttpJsonRpcClient(endpoint, { fetchFn }).request('eth_getCode')).resolves.toBe('0x');
  });

  it('request(): does not cache or deduplicate broadcasts', async () => {
    const fetchFn = jest.fn().mockImplementation(async (_url: unknown, init: RequestInit) => {
      const { id } = JSON.parse(init.body as string);
      return createJsonResponse({ jsonrpc: '2.0', id, result: '0xhash' });
    });
    const client = new HttpJsonRpcClient(endpoint, { fetchFn });
    await Promise.all([client.request('eth_sendRawTransaction', ['0xraw']), client.request('eth_sendRawTransaction', ['0xraw'])]);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls.map(([, init]) => JSON.parse(init.body).id)).toEqual([1, 2]);
  });

  it('request(): returns result on success', async () => {
    const fetchFn = jest.fn().mockResolvedValue(createJsonResponse({ jsonrpc: '2.0', id: 1, result: '0x1' }));
    const client = new HttpJsonRpcClient(endpoint, { fetchFn });

    await expect(client.request('eth_blockNumber')).resolves.toBe('0x1');
  });

  it('request(): preserves the node error separately from request diagnostics', async () => {
    const rpcError = { code: 3, message: 'execution reverted', data: { reason: 'test' } };
    const fetchFn = jest.fn().mockResolvedValue(
      createJsonResponse({
        jsonrpc: '2.0',
        id: 1,
        error: rpcError,
      }),
    );

    const client = new HttpJsonRpcClient(endpoint, { fetchFn });

    await expect(client.request('eth_call')).rejects.toMatchObject({
      code: CHAIN_RPC_ERROR_RESPONSE,
      rpcError,
      context: { endpoint, method: 'eth_call', requestId: 1 },
    });
  });

  it('request(): throws CHAIN_RPC_HTTP_ERROR on non-2xx', async () => {
    const fetchFn = jest.fn().mockResolvedValue(
      createJsonResponse(
        { jsonrpc: '2.0', id: 1, result: '0x1' },
        {
          ok: false,
          status: 500,
          statusText: 'Internal Server Error',
        },
      ),
    );

    const client = new HttpJsonRpcClient(endpoint, { fetchFn });

    await expect(client.request('eth_blockNumber')).rejects.toMatchObject<Partial<CoreError>>({
      code: CHAIN_RPC_HTTP_ERROR,
    });
  });

  it.each([{ foo: 'bar' }, { jsonrpc: '2.0', id: 1, error: { code: -32000.5, message: 'boom' } }])('request(): rejects malformed response %j', (response) => {
    const fetchFn = jest.fn().mockResolvedValue(createJsonResponse(response));
    const client = new HttpJsonRpcClient(endpoint, { fetchFn });

    return expect(client.request('eth_blockNumber')).rejects.toMatchObject<Partial<CoreError>>({
      code: CHAIN_RPC_INVALID_RESPONSE,
    });
  });

  it('request(): distinguishes caller cancellation from timeout', async () => {
    jest.useFakeTimers();

    const fetchFn = createAbortableFetch();
    const client = new HttpJsonRpcClient(endpoint, { fetchFn });

    const promise = client.request('eth_blockNumber', [], { timeoutMs: 10 });

    jest.advanceTimersByTime(20);

    await expect(promise).rejects.toMatchObject<Partial<CoreError>>({
      code: CHAIN_RPC_TIMEOUT,
    });

    const controller = new AbortController();
    const canceledRequest = client.request('eth_blockNumber', [], { signal: controller.signal, timeoutMs: 100 });
    controller.abort();
    await expect(canceledRequest).rejects.toMatchObject<Partial<CoreError>>({ code: CHAIN_RPC_ABORTED });
    await expect(client.request('eth_blockNumber', [], { signal: controller.signal })).rejects.toMatchObject<Partial<CoreError>>({
      code: CHAIN_RPC_ABORTED,
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);

    jest.useRealTimers();
  });

  it('batch(): returns results in request order (response can be out of order)', async () => {
    const fetchFn = jest.fn().mockResolvedValue(
      createJsonResponse([
        { jsonrpc: '2.0', id: 2, result: 'b' },
        { jsonrpc: '2.0', id: 1, result: 'a' },
      ]),
    );

    const client = new HttpJsonRpcClient(endpoint, { fetchFn });

    await expect(
      client.batch([
        { method: 'm1', params: [] },
        { method: 'm2', params: [] },
      ]),
    ).resolves.toEqual(['a', 'b']);
  });

  it('batch(): throws CHAIN_RPC_ERROR_RESPONSE and includes errors[] summary', async () => {
    const fetchFn = jest.fn().mockResolvedValue(
      createJsonResponse([
        { jsonrpc: '2.0', id: 1, result: 'a' },
        { jsonrpc: '2.0', id: 2, error: { code: -32000, message: 'boom' } },
      ]),
    );

    const client = new HttpJsonRpcClient(endpoint, { fetchFn });

    await expect(client.batch([{ method: 'm1' }, { method: 'm2' }])).rejects.toMatchObject({
      code: CHAIN_RPC_ERROR_RESPONSE,
      context: {
        firstError: { id: 2, method: 'm2', code: -32000, message: 'boom' },
      },
    });
  });

  it('batch(): throws CHAIN_RPC_INVALID_RESPONSE when response is missing an id', async () => {
    const fetchFn = jest.fn().mockResolvedValue(createJsonResponse([{ jsonrpc: '2.0', id: 1, result: 'a' }]));
    const client = new HttpJsonRpcClient(endpoint, { fetchFn });

    await expect(client.batch([{ method: 'm1' }, { method: 'm2' }])).rejects.toMatchObject<Partial<CoreError>>({
      code: CHAIN_RPC_INVALID_RESPONSE,
    });
  });
});
