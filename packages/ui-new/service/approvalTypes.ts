import type { EthereumOperationApproval } from '@core/modules/dappRpc/ethereum/approvals';
import type { WebsiteConnectionApproval } from '@core/modules/dappRpc/handlers/accounts';
import type { WebsiteNetworkSwitchApproval } from '@core/modules/dappRpc/handlers/switchChain';
import type { WalletConnectProposalRequest } from '@core/modules/walletConnect';

export type AppApprovalRequest = WebsiteConnectionApproval | WebsiteNetworkSwitchApproval | WalletConnectProposalRequest | EthereumOperationApproval;
