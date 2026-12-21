import { useQuery } from '@tanstack/react-query';
import { getQueryClient, getUiPreferencesService } from './core';

export const getExternalWebsiteWarningKey = () => ['preferences', 'externalWebsiteWarningEnabled'] as const;

export function useExternalWebsiteWarningPreference() {
  const preferences = getUiPreferencesService();
  return useQuery({
    queryKey: getExternalWebsiteWarningKey(),
    queryFn: () => preferences.getExternalWebsiteWarningEnabled(),
    staleTime: Infinity,
    gcTime: Infinity,
    networkMode: 'always',
  });
}

export async function setExternalWebsiteWarningEnabled(enabled: boolean): Promise<void> {
  await getUiPreferencesService().setExternalWebsiteWarningEnabled(enabled);
  getQueryClient().setQueryData(getExternalWebsiteWarningKey(), enabled);
}
