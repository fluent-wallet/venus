import type { EthereumOperationApproval } from '@core/modules/dappRpc/ethereum/approvals';
import type { SitePermissionApproval } from '@core/modules/dappRpc/handlers/siteApproval';
import type { WalletConnectProposalRequest } from '@core/modules/walletConnect';

export type AppApprovalRequest = SitePermissionApproval | WalletConnectProposalRequest | EthereumOperationApproval;
