import type { IAccount } from '@core/services/account/types';
import type { RpcMetadata } from '../dappRpc/types';

export type WalletConnectSession = {
  topic: string;
  name: string;
  url: string;
  icon: string | null;
};

export type WalletConnectProposalAccount = IAccount & {
  addressId: string;
  address: string;
  caip2ChainId: string;
  chains: string[];
};

export type WalletConnectProposalNetworks = { chains: string[]; requiredChains: string[] };

export type WalletConnectProposalApprovalInput = {
  accounts: Array<{ accountId: string; addressId: string }>;
  chains: string[];
};

export type WalletConnectProposalRequest = {
  provider: 'wallet-connect';
  type: 'proposal';
  origin: string;
  metadata: RpcMetadata;
  chains: string[];
  requiredChains: string[];
  accountId: string | null;
};
