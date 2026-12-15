import i18n from '@assets/i18n';
import type { ActiveApproval } from '@core/modules/approvals';
import type { CoreEventMap } from '@core/modules/eventBus';
import { StackActions } from '@react-navigation/native';
import {
  ConnectWebsiteStackName,
  DappSignMessageStackName,
  DappTransactionStackName,
  ExternalInputHandlerStackName,
  PasswordVerifyStackName,
  type RootStackParamList,
  type StackNavigation,
  SwitchWebsiteNetworkStackName,
  TooManyPendingStackName,
  WalletConnectProposalStackName,
} from '@router/configs';
import { useQueryClient } from '@tanstack/react-query';
import { getActiveRouteName } from '@utils/backToHome';
import { useEffect, useRef } from 'react';
import { getAccountRootKey, getAddressRootKey, updateAccountSelectionCache } from './account';
import { getCurrentApprovalKey } from './approval';
import type { AppApprovalRequest } from './approvalTypes';
import { getAssetRootKey, getAssetsByAddressKey } from './asset';
import { getBiometricVaultPassword } from './biometricVaultPasswordStore';
import { getApprovalService, getAuthService, getRuntimeEventBus, type IAccount, type IAsset } from './core';
import { getCurrentNetworkKey, getNetworkRootKey } from './network';
import { getSignatureRootKey } from './signature';
import { getSiteConnectionKey, getSiteConnectionRootKey } from './siteConnection';
import { getTransactionHistoryRootKey, getTransactionRootKey } from './transaction';
import { getWalletConnectRootKey } from './walletConnectKeys';

function isBiometricPromptCanceled(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.message.toLowerCase().includes('cancel');
}

export function useRuntimeEventBridge(navigation: StackNavigation) {
  const queryClient = useQueryClient();
  const eventBus = getRuntimeEventBus();
  const auth = getAuthService();
  const approvals = getApprovalService();

  const activeCredentialRequestIdRef = useRef<string | null>(null);
  const presentedApprovalIdRef = useRef<string | null>(null);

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

    const invalidateTransactionHistory = () => {
      void queryClient.invalidateQueries({ queryKey: getTransactionHistoryRootKey() });
    };

    const invalidateAsset = ({ createdCount, updatedCount }: CoreEventMap['receive-assets-sync/succeeded']) => {
      void queryClient.invalidateQueries({ queryKey: getAssetRootKey() });
      if (createdCount || updatedCount) invalidateTransactionHistory();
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

    const handleApprovalChange = ({ current }: { current: ActiveApproval | null }) => {
      queryClient.setQueryData(getCurrentApprovalKey(), current);
      if (presentedApprovalIdRef.current === (current?.approvalId ?? null)) return;

      const previousId = presentedApprovalIdRef.current;
      presentedApprovalIdRef.current = current?.approvalId ?? null;
      if (previousId) {
        const state = navigation.getState();
        const index = state.routes.findIndex((route) => route.params && 'approvalId' in route.params && route.params.approvalId === previousId);
        if (index >= 0) navigation.dispatch({ ...StackActions.pop(state.routes.length - index), target: state.key });
      }
      if (!current) return;

      const { approvalId } = current;
      const request = current.request as AppApprovalRequest;
      const activeRoute = getActiveRouteName(navigation.getState());
      const present = <Name extends keyof RootStackParamList>(name: Name, params: RootStackParamList[Name]) => {
        navigation.dispatch(activeRoute === ExternalInputHandlerStackName ? StackActions.replace(name, params) : StackActions.push(name, params));
      };
      switch (request.type) {
        case 'connection':
          present(ConnectWebsiteStackName, { approvalId, origin: request.origin, caip2ChainId: request.caip2ChainId, networkLocked: request.networkLocked });
          break;
        case 'network-switch':
          present(SwitchWebsiteNetworkStackName, { approvalId, request });
          break;
        case 'proposal':
          present(WalletConnectProposalStackName, { approvalId, request });
          break;
        case 'signature':
          present(DappSignMessageStackName, { approvalId, request });
          break;
        case 'transaction':
          if (request.pendingLimitReached) {
            present(TooManyPendingStackName, { approvalId, networkName: request.network.name });
          } else {
            present(DappTransactionStackName, { approvalId, request });
          }
          break;
      }
    };

    const subs = [
      eventBus.on('account/current-changed', syncCurrentAccount),
      eventBus.on('network/current-changed', invalidateNetworkRelated),
      eventBus.on('site-connection/changed', ({ origin }) => {
        void queryClient.invalidateQueries({ queryKey: origin ? getSiteConnectionKey(origin) : getSiteConnectionRootKey() });
      }),

      eventBus.on('tx/created', invalidateTx),
      eventBus.on('tx/updated', invalidateTx),

      eventBus.on('signature/changed', invalidateSignature),

      eventBus.on('assets/added', invalidateTransactionHistory),
      eventBus.on('assets-sync/succeeded', syncAssetSnapshot),
      eventBus.on('receive-assets-sync/succeeded', invalidateAsset),

      eventBus.on('wallet-connect/sessions-changed', invalidateWalletConnect),

      eventBus.on('auth/credential-requested', handleCredentialRequested),

      eventBus.on('approvals/changed', handleApprovalChange),
    ];

    handleApprovalChange({ current: approvals.activeApproval });

    return () => {
      for (const sub of subs) sub.unsubscribe();

      const active = activeCredentialRequestIdRef.current;
      activeCredentialRequestIdRef.current = null;

      if (active) {
        auth.cancelPasswordRequest({ requestId: active });
      }
    };
  }, [auth, eventBus, approvals, navigation, queryClient]);
}
