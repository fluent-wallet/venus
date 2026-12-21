import type { BrowserProvider } from '@core/modules/dappProvider/BrowserProvider';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { StackNavigation } from '@router/configs';
import { createProviderMessageScript, createProviderScript } from '@venus/providers/injected-script';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type WebView from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import { getApprovalService, getDappProviderService } from './core';

export function useDappProvider(enabled: boolean, webViewRef: RefObject<WebView<unknown> | null>, isInteractive: boolean) {
  const [documentStartScript, setDocumentStartScript] = useState<string | null>(null);
  const providerRef = useRef<BrowserProvider | null>(null);
  const navigation = useNavigation<StackNavigation>();
  const route = useRoute();
  const isTabInteractiveRef = useRef(false);
  isTabInteractiveRef.current = isInteractive;

  useEffect(() => {
    if (!enabled) {
      setDocumentStartScript(null);
      return;
    }
    const approvals = getApprovalService();
    const provider = getDappProviderService().createProvider({
      canRequestApproval: () => {
        if (!isTabInteractiveRef.current || AppState.currentState !== 'active') return false;
        const { index, routes } = navigation.getState();
        if (routes[index]?.key === route.key) return true;

        // Approval routes sit directly above Browser; child routes are part of the same flow.
        const approval = approvals.activeApproval;
        if (!approval) return false;
        const browserIndex = routes.findIndex((entry) => entry.key === route.key);
        if (browserIndex < 0 || browserIndex >= index) return false;
        const params = routes[browserIndex + 1]?.params;
        return params !== undefined && 'approvalId' in params && params.approvalId === approval.approvalId;
      },
      sendMessage: (message, origin) => {
        if (providerRef.current === provider) webViewRef.current?.injectJavaScript(createProviderMessageScript(message, origin));
      },
    });
    providerRef.current = provider;
    void provider.getInitialState().then((initialState) => {
      if (providerRef.current === provider) setDocumentStartScript(createProviderScript(initialState));
    });
    return () => {
      providerRef.current = null;
      provider.close();
    };
  }, [enabled, webViewRef, navigation, route.key]);

  const closeDocument = useCallback(() => providerRef.current?.closeDocument(), []);
  const handleNavigation = useCallback((origin: string) => providerRef.current?.handleNavigation(origin), []);

  const handleMessage = useCallback(
    async (message: unknown, sender: WebViewMessageEvent['nativeEvent']) => {
      const provider = providerRef.current;
      const webView = webViewRef.current;
      if (!provider || !webView) return;
      let url: URL;
      try {
        url = new URL(sender.url);
      } catch {
        return;
      }
      const isMainFrame = 'isMainFrame' in sender && sender.isMainFrame === true;
      const response = await provider.handleMessage(message, { url, isMainFrame });
      if (response && providerRef.current === provider && webViewRef.current === webView) {
        webView.injectJavaScript(createProviderMessageScript(response, url.origin));
      }
    },
    [webViewRef],
  );

  return { documentStartScript, handleMessage, handleNavigation, closeDocument };
}
