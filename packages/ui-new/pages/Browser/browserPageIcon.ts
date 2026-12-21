import { isWebUrl } from './browserAddress';

export const pageIconScript = `(() => {
  const href = document.querySelector('head link[rel~="icon"]')?.href;
  window.ReactNativeWebView.postMessage(JSON.stringify({
    type: 'browser-page-icon',
    pageUrl: window.location.href,
    iconUrl: href?.startsWith('https://') || href?.startsWith('http://') ? href : null
  }));
})(); true;`;

export function readPageIconMessage(message: unknown) {
  if (!message || typeof message !== 'object' || !('type' in message) || message.type !== 'browser-page-icon') return null;
  if (!('pageUrl' in message) || typeof message.pageUrl !== 'string') return null;

  const iconUrl = 'iconUrl' in message && typeof message.iconUrl === 'string' && isWebUrl(message.iconUrl) ? message.iconUrl : undefined;
  return { pageUrl: message.pageUrl, iconUrl };
}
