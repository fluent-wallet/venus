import type { ProviderInitialState, ProviderMessage } from './types';

// Vite supplies these values when it emits this module.
declare const installationKeyName: string;
export declare const providerScript: string;

export function createProviderScript(initialState: ProviderInitialState): string {
  const state = JSON.stringify(JSON.stringify(initialState));
  return `(() => {
${providerScript}
providers.installInpage(JSON.parse(${state}));
})(); true;`;
}

export function createProviderMessageScript(message: ProviderMessage, targetOrigin: string): string {
  const messageJson = JSON.stringify(message);
  return `(() => {
const origin = ${JSON.stringify(targetOrigin)};
if (window.location.origin !== origin) return;
const installation = window[Symbol.for(${JSON.stringify(installationKeyName)})];
if (installation?.documentId !== ${JSON.stringify(message.documentId)}) return;
window.postMessage(JSON.parse(${JSON.stringify(messageJson)}), origin);
})(); true;`;
}
