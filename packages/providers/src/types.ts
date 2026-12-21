export interface RequestArguments {
  readonly method: string;
  readonly params?: readonly unknown[] | object;
}

export interface RpcErrorData {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export interface ProviderRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;
}

export interface JsonRpcRequest extends RequestArguments {
  readonly id?: string | number | null;
  readonly jsonrpc?: '2.0';
}

export interface JsonRpcSuccess {
  readonly id?: string | number | null;
  readonly jsonrpc: '2.0';
  readonly result: unknown;
}

export interface JsonRpcFailure {
  readonly id?: string | number | null;
  readonly jsonrpc: '2.0';
  readonly error: RpcErrorData;
}

export type JsonRpcCallback = (error: ProviderRpcError | null, response: JsonRpcSuccess | JsonRpcFailure) => void;

export type EthereumProviderState =
  | { readonly connected: true; readonly chainId: string; readonly accounts: readonly string[] }
  | { readonly connected: false; readonly chainId: string | null; readonly accounts: readonly string[] };

export interface EthereumProviderEvents {
  [event: string | symbol]: unknown[];
  connect: [info: { chainId: string }];
  disconnect: [error: ProviderRpcError];
  chainChanged: [chainId: string];
  /** @deprecated Use chainChanged. */
  networkChanged: [networkVersion: string | null];
  accountsChanged: [accounts: string[]];
  message: [message: { type: string; data: unknown }];
}

export type ProviderEvent = string | symbol;
export type EthereumProviderListener<Event extends ProviderEvent = ProviderEvent> = (this: EthereumProvider, ...args: EthereumProviderEvents[Event]) => void;

export interface EthereumProvider {
  readonly chainId: string | null;
  readonly networkVersion: string | null;
  readonly selectedAddress: string | null;
  isMetaMask: boolean;
  request(args: RequestArguments): Promise<unknown>;
  isConnected(): boolean;
  enable(): Promise<unknown>;
  send(method: string, params?: RequestArguments['params']): Promise<JsonRpcSuccess>;
  send(payload: JsonRpcRequest, callback: JsonRpcCallback): void;
  sendAsync(payload: JsonRpcRequest, callback: JsonRpcCallback): void;
  on<Event extends ProviderEvent>(event: Event, listener: EthereumProviderListener<Event>): EthereumProvider;
  removeListener<Event extends ProviderEvent>(event: Event, listener: EthereumProviderListener<Event>): EthereumProvider;
  removeAllListeners(event?: ProviderEvent): EthereumProvider;
  emit<Event extends ProviderEvent>(event: Event, ...args: EthereumProviderEvents[Event]): boolean;
}

export interface EthereumProviderOptions {
  readonly initialState: EthereumProviderState;
  readonly request: (args: RequestArguments) => Promise<unknown>;
}

export interface EthereumProviderController {
  readonly provider: EthereumProvider;
  updateState(state: EthereumProviderState, disconnectError?: ProviderRpcError): void;
}

export type ConfluxProviderState =
  | { readonly connected: true; readonly chainId: string; readonly accounts: readonly string[] }
  | { readonly connected: false; readonly chainId: string | null; readonly accounts: readonly string[] };

export interface ConfluxProviderEvents {
  [event: string | symbol]: unknown[];
  connect: [info: { chainId: string; networkId: number }];
  disconnect: [error: ProviderRpcError];
  chainChanged: [chainId: string];
  accountsChanged: [accounts: string[]];
  message: [message: { type: string; data: unknown }];
}

export type ConfluxProviderListener<Event extends ProviderEvent = ProviderEvent> = (this: ConfluxProvider, ...args: ConfluxProviderEvents[Event]) => void;

export interface ConfluxProvider {
  readonly chainId: string | null;
  readonly networkVersion: string | null;
  readonly selectedAddress: string | null;
  isMetaMask: boolean;
  isFluent: boolean;
  request(args: RequestArguments): Promise<unknown>;
  isConnected(): boolean;
  enable(): Promise<unknown>;
  send(method: string, params?: RequestArguments['params']): Promise<JsonRpcSuccess>;
  send(payload: JsonRpcRequest, callback: JsonRpcCallback): void;
  sendAsync(payload: JsonRpcRequest, callback: JsonRpcCallback): void;
  on<Event extends ProviderEvent>(event: Event, listener: ConfluxProviderListener<Event>): ConfluxProvider;
  removeListener<Event extends ProviderEvent>(event: Event, listener: ConfluxProviderListener<Event>): ConfluxProvider;
  removeAllListeners(event?: ProviderEvent): ConfluxProvider;
  emit<Event extends ProviderEvent>(event: Event, ...args: ConfluxProviderEvents[Event]): boolean;
}

export interface ConfluxProviderOptions {
  readonly initialState: ConfluxProviderState;
  readonly request: (args: RequestArguments) => Promise<unknown>;
}

export interface ConfluxProviderController {
  readonly provider: ConfluxProvider;
  updateState(state: ConfluxProviderState, disconnectError?: ProviderRpcError): void;
}

export interface InstalledProviders {
  readonly ethereum: EthereumProvider;
  readonly conflux: ConfluxProvider;
}

export interface EIP6963ProviderInfo {
  readonly uuid: string;
  readonly name: string;
  readonly icon: string;
  readonly rdns: string;
}

export interface EIP6963ProviderDetail {
  readonly info: EIP6963ProviderInfo;
  readonly provider: EthereumProvider;
}

export interface RequestBridgeRequest extends RequestArguments {
  readonly id: number;
  readonly jsonrpc: '2.0';
}

export type RequestBridgeResponse = (JsonRpcSuccess | JsonRpcFailure) & { readonly id: number };

export interface RequestBridge {
  request(args: RequestArguments): Promise<unknown>;
  handleResponse(response: RequestBridgeResponse): void;
  cancelPending(reason: ProviderRpcError): void;
}

export interface ProviderInitialState {
  readonly ethereum: EthereumProviderState;
  readonly conflux: ConfluxProviderState;
}

interface ProviderMessageTarget {
  readonly documentId: string;
  readonly provider: keyof ProviderInitialState;
}

export interface ProviderRequestMessage extends ProviderMessageTarget {
  readonly type: 'bim-wallet:request';
  readonly origin: string;
  readonly request: RequestBridgeRequest;
}

export type ProviderDocumentMessage = {
  readonly type: 'bim-wallet:document-opened';
  readonly documentId: string;
  readonly origin: string;
};

export type ProviderMessage = ProviderMessageTarget &
  (
    | { readonly type: 'bim-wallet:response'; readonly response: RequestBridgeResponse }
    | { readonly type: 'bim-wallet:state'; readonly state: EthereumProviderState | ConfluxProviderState }
  );
