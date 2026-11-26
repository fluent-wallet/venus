import { CORE_IDENTIFIERS } from '@core/di';
import { CoreError, WC_CONFIG_INVALID } from '@core/errors';
import type { RuntimeContext, RuntimeModule, WalletConnectRuntimeConfig } from '@core/runtime/types';
import { AccountService } from '@core/services/account';
import { AddressService } from '@core/services/address';
import { NetworkService } from '@core/services/network';
import { SigningService } from '@core/services/signing';
import { SignatureRecordService } from '@core/services/signing/SignatureRecordService';
import { TransactionService } from '@core/services/transaction';
import { WalletKit, type WalletKitTypes } from '@reown/walletkit';
import { Core } from '@walletconnect/core';
import type { CoreEventMap, EventBus } from '../eventBus';
import type { ExternalRequestsService } from '../externalRequests';
import { ExternalRpcService } from '../externalRpc/ExternalRpcService';
import { AUTH_MODULE_ID, EVENT_BUS_MODULE_ID, EXTERNAL_REQUESTS_MODULE_ID, SERVICES_MODULE_ID, WALLET_CONNECT_MODULE_ID } from '../ids';
import { WalletConnectQueries } from './WalletConnectQueries';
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
  dependencies: [EVENT_BUS_MODULE_ID, AUTH_MODULE_ID, EXTERNAL_REQUESTS_MODULE_ID, SERVICES_MODULE_ID],
  startMode: 'background',
  register: (context) => {
    const { container } = context;
    if (container.isBound(WalletConnectService)) return;

    const { projectId, metadata } = readWalletConnectConfig(context);
    const allowedEip155Chains = Array.isArray(context.config.walletConnect?.allowedEip155Chains)
      ? context.config.walletConnect?.allowedEip155Chains
      : undefined;
    const eventBus = container.get<EventBus<CoreEventMap>>(CORE_IDENTIFIERS.EVENT_BUS);

    const externalRequests = container.get<ExternalRequestsService>(CORE_IDENTIFIERS.EXTERNAL_REQUESTS);
    const accountService = container.get(AccountService);
    const networkService = container.get(NetworkService);
    const signingService = container.get(SigningService);
    const transactionService = container.get(TransactionService);
    const signatureRecordService = container.get(SignatureRecordService);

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

        externalRequests,
        accountService,
        addressService: container.get(AddressService),
        networkService,
        signingService,
        transactionService,
        signatureRecordService,
        rpcQueries: new WalletConnectQueries(networkService, container.get(ExternalRpcService), context.logger),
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
