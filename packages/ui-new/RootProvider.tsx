import { createAppRuntime } from '@core/runtime/createAppRuntime';
import type { RuntimeConfig } from '@core/runtime/types';
import { buildScanOpenApiKey } from '@core/services/nft/confluxScan';
import { Networks, NetworkType } from '@core/utils/consts';
import type { WalletKitTypes } from '@reown/walletkit';
import { setUiQueryClient, setUiServiceContainer } from '@service/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { isProd, isQA } from '@utils/getEnv';
import { useEffect, useState } from 'react';
import App from './App';

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });
setUiQueryClient(queryClient);

const LEGACY_TRACKER_POLL_INTERVAL_MS = 7777;
const TX_SYNC_HIGH_PRIORITY_POLL_INTERVAL_MS = 3_000;

const WALLET_CONNECT_PROJECT_ID = '77ffee6a4cbf8ed25550cea82939d1fa';
const WALLET_CONNECT_METADATA = {
  name: 'BIM Wallet Wallet',
  description: 'BIM Wallet Wallet to interface with Dapps',
  url: 'https://bimwallet.io/',
  icons: ['https://download.bimwallet.io/assets/logo.png'],
} satisfies WalletKitTypes.Options['metadata'];

const AVAILABLE_NETWORK_CAIP2_CHAIN_IDS = isProd
  ? [Networks['Conflux eSpace'].caip2ChainId]
  : isQA
    ? [Networks['Conflux eSpace'].caip2ChainId, Networks['eSpace Testnet'].caip2ChainId]
    : [
        Networks['Conflux Mainnet'].caip2ChainId,
        Networks['Conflux Testnet'].caip2ChainId,
        Networks['Conflux eSpace'].caip2ChainId,
        Networks['eSpace Testnet'].caip2ChainId,
      ];

const RUNTIME_CONFIG: RuntimeConfig = {
  networks: {
    availableCaip2ChainIds: AVAILABLE_NETWORK_CAIP2_CHAIN_IDS,
  },
  wallet: {
    pendingCountLimit: 5,
    pendingTimeBeforeSpeedUpMs: 15_000,
    gas: {
      minGasPriceGweiByNetworkType: {
        [NetworkType.Conflux]: 1,
      },
      minGasPriceGweiByChain: {
        [NetworkType.Ethereum]: {
          [Networks['Conflux eSpace'].chainId]: 20,
          [Networks['eSpace Testnet'].chainId]: 20,
        },
      },
    },
  },
  eventBus: {
    strictEmit: false,
    assertSerializable: false,
  },
  auth: {
    passwordRequestTtlMs: 2 * 60 * 1000,
  },
  walletConnect: {
    projectId: WALLET_CONNECT_PROJECT_ID,
    metadata: WALLET_CONNECT_METADATA,
  },
  sync: {
    assets: {
      pollIntervalMs: LEGACY_TRACKER_POLL_INTERVAL_MS,
    },
    tx: {
      globalConcurrency: 4,
      highPriorityPollIntervalMs: TX_SYNC_HIGH_PRIORITY_POLL_INTERVAL_MS,
      backgroundPollIntervalMs: 60_000,
      scanIntervalMs: 60_000,
    },
  },
  nft: {
    scanOpenApiByKey: {
      [buildScanOpenApiKey({ networkType: NetworkType.Ethereum, chainId: Networks['Conflux eSpace'].chainId })]: Networks['Conflux eSpace'].scanOpenAPI,
      [buildScanOpenApiKey({ networkType: NetworkType.Ethereum, chainId: Networks['eSpace Testnet'].chainId })]: Networks['eSpace Testnet'].scanOpenAPI,
    },
  },
};

let bootOnce: Promise<void> | null = null;

async function bootAppOnce(): Promise<void> {
  if (bootOnce) return bootOnce;

  bootOnce = (async () => {
    const runtime = createAppRuntime({
      config: RUNTIME_CONFIG,
    });

    await runtime.start();
    setUiServiceContainer(runtime.context.container);
  })();

  return bootOnce;
}

function RootProvider() {
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<unknown>(null);

  useEffect(() => {
    bootAppOnce()
      .then(() => setReady(true))
      .catch((error) => setBootError(error));
  }, []);

  if (bootError) throw bootError;
  if (!ready) return null;

  return (
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  );
}

export default RootProvider;
