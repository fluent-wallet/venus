import { isWebUrl } from './browserAddress';

export type PageIconMessage = { iconUrl: string | null };

export const pageIconScript = `(() => {
    let iconUrl = null;
    try {
      const icon = document.querySelector('head link[rel~="icon"]');
      const url = icon ? new URL(icon.href) : null;
      if (url && (url.protocol === 'https:' || url.protocol === 'http:')) iconUrl = url.href;
    } catch {
      iconUrl = null;
    }
    const message = {
      type: 'browser-page-icon',
      iconUrl
    };
    window.ReactNativeWebView.postMessage(JSON.stringify(message));
  })(); true;`;

export function readPageIconMessage(data: string): PageIconMessage | null {
  try {
    const message: unknown = JSON.parse(data);
    if (!message || typeof message !== 'object' || !('type' in message) || message.type !== 'browser-page-icon') return null;
    const iconUrl = 'iconUrl' in message && typeof message.iconUrl === 'string' && isWebUrl(message.iconUrl) ? message.iconUrl : null;
    return { iconUrl };
  } catch {
    return null;
  }
}
