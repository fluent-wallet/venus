import type { DappProvider } from '@core/modules/dappProvider/DappProviderService';
import { createProviderMessageScript, createProviderScript } from '@venus/providers/injected-script';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import type WebView from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import { getDappProviderService } from './core';

export function useDappProvider(enabled: boolean, webViewRef: RefObject<WebView<unknown> | null>) {
  const [documentStartScript, setDocumentStartScript] = useState<string | null>(null);
  const providerRef = useRef<DappProvider | null>(null);

  useEffect(() => {
    if (!enabled) {
      setDocumentStartScript(null);
      return;
    }
    const provider = getDappProviderService().createProvider();
    providerRef.current = provider;
    void provider.getInitialState().then((initialState) => {
      if (providerRef.current === provider) setDocumentStartScript(createProviderScript(initialState));
    });
    return () => {
      providerRef.current = null;
      provider.close();
    };
  }, [enabled]);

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
