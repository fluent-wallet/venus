import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { build } from 'vite';
import { expect, it, vi } from 'vitest';
import type { InstalledProviders, ProviderDocumentMessage, ProviderMessage, ProviderRequestMessage } from '../src/types';

async function loadScriptModule(): Promise<typeof import('../src/injected-script')> {
  const result = await build({
    configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
    build: { write: false, sourcemap: false },
    logLevel: 'silent',
  });
  const output = Array.isArray(result) ? result[0] : result;
  if (!('output' in output)) throw new Error('Expected a provider build.');
  const module = output.output.find((file) => file.fileName === 'injected-script.js');
  if (module?.type !== 'asset' || typeof module.source !== 'string') throw new Error('Missing injected-script.js.');

  const url = `data:text/javascript;base64,${Buffer.from(module.source).toString('base64')}`;
  return import(/* @vite-ignore */ url);
}

it('routes Ethereum replies to the original document across reinjection and page restoration', async () => {
  const { createProviderMessageScript, createProviderScript } = await loadScriptModule();
  const location = new URL('http://dapp.test/');
  const requests: ProviderRequestMessage[] = [];
  const documents: ProviderDocumentMessage[] = [];
  const target = new EventTarget();
  const postMessage = vi.fn((data: ProviderMessage, origin: string) => {
    target.dispatchEvent(Object.assign(new Event('message'), { source: target, origin, data }));
  });
  const window = Object.assign(target, {
    top: target,
    crypto,
    location,
    postMessage,
    ReactNativeWebView: {
      postMessage: (data: string) => {
        const message = JSON.parse(data) as ProviderRequestMessage | ProviderDocumentMessage;
        if (message.type === 'bim-wallet:request') requests.push(message);
        else documents.push(message);
      },
    },
  }) as unknown as Window & Pick<InstalledProviders, 'ethereum'>;
  const context = createContext({ window, CustomEvent, setTimeout });
  const deliver = (data: ProviderMessage, origin = location.origin) => {
    runInContext(createProviderMessageScript(data, origin), context);
  };
  const reply = (message: ProviderRequestMessage, result: string, origin = location.origin) => {
    const { documentId, provider, request } = message;
    deliver({ type: 'bim-wallet:response', documentId, provider, response: { id: request.id, jsonrpc: '2.0', result } }, origin);
  };

  const script = createProviderScript({
    ethereum: { connected: true, chainId: '0x1', accounts: [] },
    conflux: { connected: true, chainId: '0x405', accounts: [] },
  });
  runInContext(script, context);
  expect(requests).toHaveLength(0);
  expect(context.providers).toBeUndefined();
  expect(window.ethereum.chainId).toBe('0x1');

  const ethereum = window.ethereum;
  const ethereumResult = ethereum.request({ method: 'eth_chainId' });
  runInContext(script, context);
  expect(window.ethereum).toBe(ethereum);
  const [ethereumRequest] = requests;
  expect(documents).toEqual([{ type: 'bim-wallet:document-opened', documentId: ethereumRequest.documentId, origin: location.origin }]);
  expect(ethereumRequest).toMatchObject({ provider: 'ethereum', origin: location.origin, request: { method: 'eth_chainId' } });

  target.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }));
  target.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }));
  expect(documents).toHaveLength(1);
  reply({ ...ethereumRequest, documentId: 'previous-document' }, '0x2');
  reply(ethereumRequest, '0x2', 'http://other.test');
  expect(postMessage).not.toHaveBeenCalled();
  // Another protocol can use the same request ID.
  reply({ ...ethereumRequest, provider: 'conflux' }, '0x405');
  reply(ethereumRequest, '0x1');
  await expect(ethereumResult).resolves.toBe('0x1');

  const chainChanged = vi.fn();
  ethereum.on('chainChanged', chainChanged);
  deliver({
    type: 'bim-wallet:state',
    documentId: ethereumRequest.documentId,
    provider: 'ethereum',
    state: { connected: true, chainId: '0x406', accounts: [] },
  });
  expect(chainChanged).toHaveBeenCalledExactlyOnceWith('0x406');
  expect(ethereum.chainId).toBe('0x406');

  const pending = ethereum.request({ method: 'eth_blockNumber' });
  target.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
  await expect(pending).rejects.toMatchObject({ code: 4900 });
  expect(documents).toHaveLength(1);
  target.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  expect(documents).toEqual([documents[0], documents[0]]);
  expect(window.ethereum).toBe(ethereum);
  const restored = ethereum.request({ method: 'eth_blockNumber' });
  reply(requests[1], '0x2');
  reply(requests[2], '0x3');
  await expect(restored).resolves.toBe('0x3');
});
