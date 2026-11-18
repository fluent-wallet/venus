import { expect, it, vi } from 'vitest';
import { createConfluxProvider } from '../src/conflux';
import { createEthereumProvider } from '../src/ethereum';
import { installProviders } from '../src/installProviders';
import type { EIP6963ProviderDetail, InstalledProviders } from '../src/types';

function createWindow(): Window & InstalledProviders & { fluent: InstalledProviders['conflux'] } {
  return Object.assign(new EventTarget(), { crypto }) as ReturnType<typeof createWindow>;
}

function createProviders(): InstalledProviders {
  return {
    ethereum: createEthereumProvider({ initialState: { connected: true, chainId: '0x1', accounts: [] }, request: async () => null }).provider,
    conflux: createConfluxProvider({ initialState: { connected: true, chainId: '0x405', accounts: [] }, request: async () => null }).provider,
  };
}

it('installs both protocols and announces Ethereum before and after a discovery request', () => {
  const target = createWindow();
  const announcements: EIP6963ProviderDetail[] = [];
  target.addEventListener('eip6963:announceProvider', (event) => announcements.push((event as CustomEvent<EIP6963ProviderDetail>).detail));

  const providers = installProviders(createProviders, target);
  expect(target.ethereum).toBe(providers.ethereum);
  expect(target.conflux).toBe(providers.conflux);
  expect(target.fluent).toBe(target.conflux);
  expect(target.ethereum.chainId).toBe('0x1');
  expect(target.conflux.chainId).toBe('0x405');
  expect(announcements).toHaveLength(1);
  const [detail] = announcements;
  expect(detail.provider).toBe(target.ethereum);
  expect(detail.info).toMatchObject({ name: 'BIM Wallet', rdns: 'io.bimwallet' });
  expect(detail.info.uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(detail.info.icon).toMatch(/^data:image\/webp;base64,/);
  expect(Object.isFrozen(detail)).toBe(true);
  expect(Object.isFrozen(detail.info)).toBe(true);

  const lateListener = vi.fn();
  target.addEventListener('eip6963:announceProvider', lateListener);
  target.dispatchEvent(new Event('eip6963:requestProvider'));
  expect(announcements).toHaveLength(2);
  expect(announcements[1]).toBe(detail);
  expect(lateListener).toHaveBeenCalledOnce();
});

it('preserves providers, listeners, and UUID on repeat installation while isolating documents', () => {
  const target = createWindow();
  const createForDocument = vi.fn(createProviders);
  const installation = installProviders(createForDocument, target);
  const listener = vi.fn();
  installation.ethereum.on('accountsChanged', listener);
  const announce = vi.fn();
  target.addEventListener('eip6963:announceProvider', announce);

  expect(installProviders(createForDocument, target)).toBe(installation);
  expect(createForDocument).toHaveBeenCalledOnce();
  expect(target.ethereum).toBe(installation.ethereum);
  expect(target.conflux).toBe(installation.conflux);
  expect(announce).not.toHaveBeenCalled();
  target.ethereum.emit('accountsChanged', ['0xtest']);
  expect(listener).toHaveBeenCalledWith(['0xtest']);
  target.dispatchEvent(new Event('eip6963:requestProvider'));
  expect(announce).toHaveBeenCalledOnce();

  const otherTarget = createWindow();
  const otherAnnounce = vi.fn();
  otherTarget.addEventListener('eip6963:announceProvider', otherAnnounce);
  installProviders(createProviders, otherTarget);
  expect(otherTarget.ethereum).not.toBe(target.ethereum);
  expect(otherAnnounce.mock.calls[0][0].detail.info.uuid).not.toBe(announce.mock.calls[0][0].detail.info.uuid);
});
