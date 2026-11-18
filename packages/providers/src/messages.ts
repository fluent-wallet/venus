import type { ConfluxProviderState, EthereumProviderState, ProviderMessage, RequestBridgeResponse } from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readResponse(value: unknown): RequestBridgeResponse | undefined {
  if (!isRecord(value) || typeof value.id !== 'number' || !Number.isSafeInteger(value.id)) return;
  const { id, error, result } = value;
  const jsonrpc = '2.0';

  if (value.jsonrpc === jsonrpc) {
    if ('result' in value && !('error' in value)) return { id, jsonrpc, result };
    if (!('result' in value) && isRecord(error) && typeof error.code === 'number' && Number.isInteger(error.code) && typeof error.message === 'string') {
      return { id, jsonrpc, error: { code: error.code, message: error.message, data: error.data } };
    }
  }

  return { id, jsonrpc, error: { code: -32603, message: 'Invalid provider response.' } };
}

function isProviderState(value: unknown): value is EthereumProviderState | ConfluxProviderState {
  if (!isRecord(value)) return false;
  const { connected, chainId, accounts } = value;
  const validChainId = typeof chainId === 'string' && /^0x[0-9a-f]+$/i.test(chainId);
  return (
    typeof connected === 'boolean' &&
    (validChainId || (!connected && chainId === null)) &&
    Array.isArray(accounts) &&
    accounts.every((account: unknown) => typeof account === 'string')
  );
}

export function readProviderMessage(data: unknown, documentId: string): ProviderMessage | undefined {
  if (!isRecord(data) || data.documentId !== documentId) return;
  const { provider, type } = data;
  if (provider !== 'ethereum' && provider !== 'conflux') return;

  if (type === 'bim-wallet:response') {
    const response = readResponse(data.response);
    if (response) return { type, documentId, provider, response };
  } else if (type === 'bim-wallet:state' && isProviderState(data.state)) {
    return { type, documentId, provider, state: data.state };
  }
}
