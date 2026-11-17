import walletIcon from './assets/bim-wallet.webp?inline';
import type { EIP6963ProviderDetail, InstalledProviders } from './types';

// Keep the installation when the injected script is evaluated again in the same document.
const installationKey = Symbol.for('io.bimwallet.providers');

type ProviderWindow = Window & {
  ethereum?: InstalledProviders['ethereum'];
  conflux?: InstalledProviders['conflux'];
  fluent?: InstalledProviders['conflux'];
  [installationKey]?: InstalledProviders;
};

function createUuid(crypto: Crypto): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function installProviders(providers: InstalledProviders, target: Window = window): InstalledProviders {
  const providerWindow = target as ProviderWindow;
  const installed = providerWindow[installationKey];
  if (installed) return installed;

  const { ethereum, conflux } = providers;
  const installation = Object.freeze({ ethereum, conflux });
  const detail: EIP6963ProviderDetail = Object.freeze({
    info: Object.freeze({
      uuid: createUuid(target.crypto),
      name: 'BIM Wallet',
      icon: walletIcon,
      rdns: 'io.bimwallet',
    }),
    provider: ethereum,
  });

  providerWindow.ethereum = ethereum;
  providerWindow.conflux = conflux;
  providerWindow.fluent = conflux;
  Object.defineProperty(providerWindow, installationKey, { value: installation });

  const announce = () => target.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
  target.addEventListener('eip6963:requestProvider', announce);
  announce();
  return installation;
}
