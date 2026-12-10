import { setExternalWebsiteWarningEnabled, useExternalWebsiteWarningPreference } from '@service/browserPreferences';
import { useCallback, useRef, useState } from 'react';
import { Keyboard } from 'react-native';

export function useExternalWebsiteWarning(onVisit: (url: string) => void | Promise<void>) {
  const { data: warningEnabled, isSuccess, isPending, refetch } = useExternalWebsiteWarningPreference();
  const [pendingUrl, setPendingUrl] = useState<string | null>(null);
  const confirming = useRef(false);
  const requestVisit = useCallback(
    async (url: string) => {
      let enabled = warningEnabled;
      if (!isSuccess) {
        const result = await refetch();
        if (!result.isSuccess) return;
        enabled = result.data;
      }
      if (enabled) {
        Keyboard.dismiss();
        setPendingUrl(url);
      } else {
        await onVisit(url);
      }
    },
    [warningEnabled, isSuccess, refetch, onVisit],
  );
  const confirmVisit = useCallback(
    async (dontRemind: boolean) => {
      if (!pendingUrl || confirming.current) return;
      confirming.current = true;
      try {
        if (dontRemind) await setExternalWebsiteWarningEnabled(false);
        setPendingUrl(null);
        await onVisit(pendingUrl);
      } finally {
        confirming.current = false;
      }
    },
    [onVisit, pendingUrl],
  );
  const cancelVisit = useCallback(() => setPendingUrl(null), []);

  return {
    pendingUrl,
    requestVisit,
    confirmVisit,
    cancelVisit,
    isReadingPreference: isPending,
  };
}
