import { setExternalWebsiteWarningEnabled, useExternalWebsiteWarningPreference } from '@service/browserPreferences';
import { useCallback, useState } from 'react';
import { Keyboard } from 'react-native';

export function useExternalWebsiteWarning(onVisit: (url: string) => void | Promise<void>) {
  const { data: warningEnabled, isSuccess, isPending, error, refetch } = useExternalWebsiteWarningPreference();
  const [pendingUrl, setPendingUrl] = useState<string | null>(null);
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
      if (!pendingUrl) return;
      if (dontRemind) await setExternalWebsiteWarningEnabled(false);
      setPendingUrl(null);
      await onVisit(pendingUrl);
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
    error,
  };
}
