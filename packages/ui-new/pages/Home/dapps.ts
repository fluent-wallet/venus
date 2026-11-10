export const BUILT_IN_DAPPS = [
  {
    id: 'swappi',
    name: 'Swappi',
    descriptionKey: 'browser.dapps.swappi',
    url: 'https://app.swappi.io/#/swap',
  },
  {
    id: 'meson',
    name: 'Meson',
    descriptionKey: 'browser.dapps.meson',
    url: 'https://meson.fi/',
  },
  {
    id: 'wallfreex',
    name: 'WallFreeX',
    descriptionKey: 'browser.dapps.wallfreex',
    url: 'https://app.wallfreex.com/swap?sourceToken=CFX',
  },
  {
    id: 'dforce',
    name: 'Dforce',
    descriptionKey: 'browser.dapps.dforce',
    url: 'https://rwa.dforce.network/#/Earn',
  },
  {
    id: 'abc-pool',
    name: 'ABC Pool',
    descriptionKey: 'browser.dapps.abcPool',
    url: 'https://app.unitus.finance/#/lending',
  },
  {
    id: 'bitunion',
    name: 'Bitunion',
    descriptionKey: 'browser.dapps.bitunion',
    url: 'https://bitunion.io/',
  },
] as const;

export type BuiltInDapp = (typeof BUILT_IN_DAPPS)[number];
