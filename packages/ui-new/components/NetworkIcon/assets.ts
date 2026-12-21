import ConfluxLogo from '@assets/chains/eSpace-mainnet.svg';

type BuiltInNetworkIcon = {
  Logo: typeof ConfluxLogo;
  color: string;
  label: string;
};

export const BUILT_IN_NETWORK_ICONS: Partial<Record<string, BuiltInNetworkIcon>> = {
  'conflux:cfx': { Logo: ConfluxLogo, color: '#38A1DB', label: 'Core' },
  'conflux:cfxtest': { Logo: ConfluxLogo, color: '#38A1DB', label: 'C Test' },
  'eip155:1030': { Logo: ConfluxLogo, color: '#17B38A', label: 'eSpace' },
  'eip155:71': { Logo: ConfluxLogo, color: '#17B38A', label: 'E Test' },
};
