import type { WalletKitTypes } from '@reown/walletkit';
import { getSdkError, mergeRequiredAndOptionalNamespaces, normalizeNamespaces } from '@walletconnect/utils';
import type { WalletConnectProposalNetworks } from './types';

export const walletConnectEvents = ['accountsChanged', 'chainChanged'];

export function getProposalNetworks(
  proposal: Pick<WalletKitTypes.SessionProposal, 'params'>,
  supportedChains: string[],
  supportedMethods: string[],
): WalletConnectProposalNetworks | { reason: ReturnType<typeof getSdkError> } {
  const required = normalizeNamespaces(proposal.params.requiredNamespaces);
  const requested = mergeRequiredAndOptionalNamespaces(proposal.params.requiredNamespaces, proposal.params.optionalNamespaces ?? {});
  if (Object.keys(required).some((namespace) => namespace !== 'eip155') || !requested.eip155) {
    return { reason: getSdkError('UNSUPPORTED_NAMESPACE_KEY') };
  }

  const requiredChains = required.eip155?.chains ?? [];
  const chains = (requested.eip155.chains ?? []).filter((chain) => supportedChains.includes(chain));
  if (!chains.length || requiredChains.some((chain) => !chains.includes(chain))) return { reason: getSdkError('UNSUPPORTED_CHAINS') };
  if (required.eip155?.methods.some((method) => !supportedMethods.includes(method))) return { reason: getSdkError('UNSUPPORTED_METHODS') };
  if (required.eip155?.events.some((event) => !walletConnectEvents.includes(event))) return { reason: getSdkError('UNSUPPORTED_EVENTS') };

  // Use a required chain for the existing account selector when one is present.
  return { chains: [...requiredChains, ...chains.filter((chain) => !requiredChains.includes(chain))], requiredChains };
}
