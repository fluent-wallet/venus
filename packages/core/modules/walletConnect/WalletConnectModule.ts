import { CORE_IDENTIFIERS } from '@core/di';
import { CoreError, WC_CONFIG_INVALID } from '@core/errors';
import type { RuntimeContext, RuntimeModule, WalletConnectRuntimeConfig } from '@core/runtime/types';
import { AccountService } from '@core/services/account';
import { AddressService } from '@core/services/address';
import { AccountPermissionService } from '@core/services/connection/AccountPermissionService';
import { NetworkService } from '@core/services/network';
import { WalletKit, type WalletKitTypes } from '@reown/walletkit';
import { Core } from '@walletconnect/core';
import type { ApprovalService } from '../approvals';
import { DappRpcService } from '../dappRpc/DappRpcService';
import type { CoreEventMap, EventBus } from '../eventBus';
import { APPROVALS_MODULE_ID, AUTH_MODULE_ID, EVENT_BUS_MODULE_ID, SERVICES_MODULE_ID, WALLET_CONNECT_MODULE_ID } from '../ids';
import { WalletConnectProposalAccounts } from './WalletConnectProposalAccounts';
import { WalletConnectService } from './WalletConnectService';

const readWalletConnectConfig = (context: RuntimeContext): Required<Pick<WalletConnectRuntimeConfig, 'projectId' | 'metadata'>> => {
  const cfg = context.config.walletConnect ?? {};
  const projectId = typeof cfg.projectId === 'string' ? cfg.projectId : null;
  const metadata = cfg.metadata as WalletKitTypes.Options['metadata'] | undefined;

  if (!projectId || !metadata) {
    throw new CoreError({
      code: WC_CONFIG_INVALID,
      message: 'RuntimeConfig.walletConnect.projectId/metadata is required.',
      context: { hasProjectId: Boolean(projectId), hasMetadata: Boolean(metadata) },
    });
  }

  return { projectId, metadata };
};

export const WalletConnectModule: RuntimeModule = {
  id: WALLET_CONNECT_MODULE_ID,
  dependencies: [EVENT_BUS_MODULE_ID, AUTH_MODULE_ID, APPROVALS_MODULE_ID, SERVICES_MODULE_ID],
  startMode: 'background',
  register: (context) => {
    const { container } = context;
    if (container.isBound(WalletConnectService)) return;

    const { projectId, metadata } = readWalletConnectConfig(context);
    const allowedEip155Chains = Array.isArray(context.config.walletConnect?.allowedEip155Chains)
      ? context.config.walletConnect?.allowedEip155Chains
      : undefined;
    const eventBus = container.get<EventBus<CoreEventMap>>(CORE_IDENTIFIERS.EVENT_BUS);

    const approvals = container.get<ApprovalService>(CORE_IDENTIFIERS.APPROVALS);
    const accountService = container.get(AccountService);
    const networkService = container.get(NetworkService);

    const clientFactory = async () => {
      const core = new Core({ projectId });
      return WalletKit.init({ core, metadata });
    };

    container.bind(WalletConnectService).toConstantValue(
      new WalletConnectService({
        eventBus,
        logger: context.logger,
        clientFactory,
        closeTransportOnStop: true,

        allowedEip155Chains,

        approvals,
        accountService,
        networkService,
        permissions: container.get(AccountPermissionService),
        proposalAccounts: new WalletConnectProposalAccounts({
          accounts: accountService,
          addresses: container.get(AddressService),
        }),
        dappRpc: container.get(DappRpcService),
      }),
    );
  },

  start: async ({ container }) => {
    if (!container.isBound(WalletConnectService)) return;
    await container.get(WalletConnectService).start();
  },
  stop: async ({ container }) => {
    if (!container.isBound(WalletConnectService)) return;
    await container.get(WalletConnectService).stop();
  },
};
