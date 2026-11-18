import type { ProviderInitialState } from './types';

// Vite includes the bundled inpage source when it emits this module.
export declare const providerScript: string;

export function createProviderScript(initialState: ProviderInitialState): string {
  const state = JSON.stringify(JSON.stringify(initialState));
  return `(() => {
${providerScript}
providers.installInpage(JSON.parse(${state}));
})(); true;`;
}
