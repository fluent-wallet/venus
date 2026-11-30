import i18n from '@assets/i18n';
import type { CoreEventMap } from '@core/modules/eventBus';
import type { ExternalRequestSnapshot } from '@core/modules/externalRequests';
import { parseEvmRpcTransactionRequest } from '@core/services/transaction';
import { StackActions } from '@react-navigation/native';
import {
  ConnectWebsiteStackName,
  ExternalInputHandlerStackName,
  PasswordVerifyStackName,
  type StackNavigation,
  TooManyPendingStackName,
  WalletConnectProposalStackName,
  WalletConnectSignMessageStackName,
  WalletConnectTransactionStackName,
} from '@router/configs';
import { useQueryClient } from '@tanstack/react-query';
import { getActiveRouteName } from '@utils/backToHome';
import { useEffect, useRef } from 'react';
import { getAccountRootKey, getAddressRootKey, updateAccountSelectionCache } from './account';
import { getAssetRootKey, getAssetsByAddressKey } from './asset';
import { getBiometricVaultPassword } from './biometricVaultPasswordStore';
import {
  getAccountService,
  getAddressService,
  getAddressValidationService,
  getAuthService,
  getExternalRequestsService,
  getNetworkService,
  getRuntimeEventBus,
  getTransactionService,
  type IAccount,
  type IAsset,
} from './core';
import { getCurrentNetworkKey, getNetworkRootKey } from './network';
import { getSignatureRootKey } from './signature';
import { getSiteConnectionKey, getSiteConnectionRootKey } from './siteConnection';
import { getTransactionRootKey } from './transaction';
import { getWalletConnectRootKey } from './walletConnectKeys';

type RuntimeWcSessionRequest = Extract<ExternalRequestSnapshot, { provider: 'wallet-connect'; kind: 'session_request' }>;
type RuntimeWcSignMessageRequest = RuntimeWcSessionRequest & {
  method: 'personal_sign' | 'eth_signTypedData' | 'eth_signTypedData_v3' | 'eth_signTypedData_v4';
};
type RuntimeWcSendTxRequest = RuntimeWcSessionRequest & { method: 'eth_sendTransaction' };

function isRuntimeWcSignMessageRequest(req: RuntimeWcSessionRequest): req is RuntimeWcSignMessageRequest {
  return req.method === 'personal_sign' || req.method === 'eth_signTypedData' || req.method === 'eth_signTypedData_v3' || req.method === 'eth_signTypedData_v4';
}

function isRuntimeWcSendTxRequest(req: RuntimeWcSessionRequest): req is RuntimeWcSendTxRequest {
  return req.method === 'eth_sendTransaction';
}

function isBiometricPromptCanceled(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.message.toLowerCase().includes('cancel');
}

export function useRuntimeEventBridge(navigation: StackNavigation) {
  const queryClient = useQueryClient();
  const eventBus = getRuntimeEventBus();
  const auth = getAuthService();
  const externalRequests = getExternalRequestsService();

  const activeCredentialRequestIdRef = useRef<string | null>(null);
  const routedRequestIdsRef = useRef<Set<string>>(new Set());
  const MAX_ROUTED_REQUEST_IDS = 100;

  useEffect(() => {
    const syncCurrentAccount = (payload: { account: IAccount }) => {
      updateAccountSelectionCache(queryClient, payload.account);
      void queryClient.invalidateQueries({ queryKey: getAccountRootKey(), refetchType: 'inactive' });
    };

    const invalidateNetworkRelated = (payload: CoreEventMap['network/current-changed']) => {
      queryClient.setQueryData(getCurrentNetworkKey(), payload.network);
      void queryClient.invalidateQueries({ queryKey: getNetworkRootKey() });
      void queryClient.invalidateQueries({ queryKey: getAddressRootKey() });
      void queryClient.invalidateQueries({ queryKey: getAssetRootKey() });
      void queryClient.invalidateQueries({ queryKey: getTransactionRootKey() });
      void queryClient.invalidateQueries({ queryKey: getSignatureRootKey() });
    };

    const invalidateTx = () => {
      void queryClient.invalidateQueries({ queryKey: getTransactionRootKey() });
    };

    const invalidateSignature = () => {
      void queryClient.invalidateQueries({ queryKey: getSignatureRootKey() });
    };

    const invalidateAsset = () => {
      void queryClient.invalidateQueries({ queryKey: getAssetRootKey() });
    };

    const syncAssetSnapshot = (payload: { key: { addressId: string }; snapshot: { assets: IAsset[] } }) => {
      queryClient.setQueryData(getAssetsByAddressKey(payload.key.addressId), payload.snapshot.assets);
    };

    const invalidateWalletConnect = () => {
      void queryClient.invalidateQueries({ queryKey: getWalletConnectRootKey() });
    };

    const clearActiveCredentialRequest = (requestId: string) => {
      if (activeCredentialRequestIdRef.current === requestId) {
        activeCredentialRequestIdRef.current = null;
      }
    };

    const handleBiometricCredentialRequested = async (requestId: string) => {
      try {
        const password = await getBiometricVaultPassword({ promptTitle: i18n.t('authentication.title') });
        clearActiveCredentialRequest(requestId);
        auth.resolvePassword({ requestId, password });
      } catch (error) {
        clearActiveCredentialRequest(requestId);

        if (isBiometricPromptCanceled(error)) {
          auth.cancelPasswordRequest({ requestId });
          return;
        }

        auth.rejectPasswordRequest({ requestId, error });
      }
    };

    const handleCredentialRequested = (payload: { requestId: string; kind: 'password' | 'biometrics' }) => {
      activeCredentialRequestIdRef.current = payload.requestId;

      if (payload.kind === 'password') {
        navigation.navigate(PasswordVerifyStackName, { requestId: payload.requestId });
        return;
      }

      void handleBiometricCredentialRequested(payload.requestId);
    };

    const handleExternalRequest = (payload: { requestId: string; request: ExternalRequestSnapshot }) => {
      const req = payload.request;

      if (routedRequestIdsRef.current.has(payload.requestId)) return;
      if (routedRequestIdsRef.current.size >= MAX_ROUTED_REQUEST_IDS) {
        // Prune oldest half to keep memory bounded.
        const iter = routedRequestIdsRef.current.values();
        for (let i = 0; i < Math.floor(MAX_ROUTED_REQUEST_IDS / 2); i += 1) {
          const next = iter.next();
          if (next.done) break;
          routedRequestIdsRef.current.delete(next.value);
        }
      }
      routedRequestIdsRef.current.add(payload.requestId);

      if (req.provider === 'browser') {
        navigation.navigate(ConnectWebsiteStackName, { requestId: payload.requestId, request: req });
        return;
      }

      const activeRouterName = getActiveRouteName(navigation.getState());
      const shouldReplaceLinking = activeRouterName === ExternalInputHandlerStackName;

      if (req.kind === 'session_proposal') {
        const route = {
          name: WalletConnectProposalStackName,
          params: { requestId: payload.requestId, request: req },
        } as const;

        if (shouldReplaceLinking) navigation.dispatch(StackActions.replace(route.name, route.params));
        else navigation.navigate(route.name, route.params);
        return;
      }

      if (req.kind === 'session_request') {
        if (isRuntimeWcSignMessageRequest(req)) {
          const route = {
            name: WalletConnectSignMessageStackName,
            params: { requestId: payload.requestId, request: req },
          } as const;

          if (shouldReplaceLinking) navigation.dispatch(StackActions.replace(route.name, route.params));
          else navigation.navigate(route.name, route.params);
          return;
        }

        if (isRuntimeWcSendTxRequest(req)) {
          const handleSendTxRequest = async () => {
            try {
              const account = await getAccountService().getCurrentAccount();
              const address = account ? await getAddressService().getAddressByAccountAndChain({ accountId: account.id, caip2ChainId: req.chainId }) : null;
              const addressId = address?.addressId ?? null;
              if (addressId && (await getTransactionService().isPendingTxsFull({ addressId }))) {
                if (shouldReplaceLinking) {
                  navigation.dispatch(StackActions.replace(TooManyPendingStackName, { requestId: payload.requestId }));
                } else {
                  navigation.navigate(TooManyPendingStackName, { requestId: payload.requestId });
                }
                return;
              }
            } catch {
              // Fallback to normal flow; the transaction screen/service will handle errors if needed.
            }

            let isContract = true;
            try {
              const tx = parseEvmRpcTransactionRequest(req.params);
              const to = tx.to;
              const data = tx.data;
              if (!to) {
                isContract = true;
              } else {
                const network = await getNetworkService().getCurrentNetwork();
                const contract = await getAddressValidationService().isContractAddress({
                  networkType: network.networkType,
                  chainId: network.chainId,
                  addressValue: to,
                });
                const EOATx = (!contract && !!to) || !data || data === '0x';
                isContract = !EOATx;
              }
            } catch {
              // ignore and keep default
            }

            const route = {
              name: WalletConnectTransactionStackName,
              params: { requestId: payload.requestId, request: req, isContract },
            } as const;

            if (shouldReplaceLinking) navigation.dispatch(StackActions.replace(route.name, route.params));
            else navigation.navigate(route.name, route.params);
          };

          // Preserve legacy behavior: block dApp sendTx when pending queue is full.
          // We do the check here so we can route to an in-app UI instead of silently rejecting.
          void handleSendTxRequest().catch((error) => console.log(error));
          return;
        }
      }
    };

    const subs = [
      eventBus.on('external-requests/finished', ({ requestId }) => {
        routedRequestIdsRef.current.delete(requestId);
        const state = navigation.getState();
        const index = state.routes.findIndex(
          (route) => route.name === ConnectWebsiteStackName && route.params && 'requestId' in route.params && route.params.requestId === requestId,
        );
        if (index >= 0) navigation.dispatch({ ...StackActions.pop(state.routes.length - index), target: state.key });
      }),
      eventBus.on('account/current-changed', syncCurrentAccount),
      eventBus.on('network/current-changed', invalidateNetworkRelated),
      eventBus.on('site-connection/changed', ({ origin }) => {
        void queryClient.invalidateQueries({ queryKey: origin ? getSiteConnectionKey(origin) : getSiteConnectionRootKey() });
      }),

      eventBus.on('tx/created', invalidateTx),
      eventBus.on('tx/updated', invalidateTx),

      eventBus.on('signature/changed', invalidateSignature),

      eventBus.on('assets-sync/succeeded', syncAssetSnapshot),
      eventBus.on('receive-assets-sync/succeeded', invalidateAsset),

      eventBus.on('wallet-connect/sessions-changed', invalidateWalletConnect),

      eventBus.on('auth/credential-requested', handleCredentialRequested),

      eventBus.on('external-requests/requested', handleExternalRequest),
    ];

    try {
      const active = externalRequests.getActiveRequests();
      for (const item of active) handleExternalRequest(item);
    } catch {
      // ignore
    }

    return () => {
      for (const sub of subs) sub.unsubscribe();

      const active = activeCredentialRequestIdRef.current;
      activeCredentialRequestIdRef.current = null;

      if (active) {
        auth.cancelPasswordRequest({ requestId: active });
      }
    };
  }, [auth, eventBus, externalRequests, navigation, queryClient]);
}
