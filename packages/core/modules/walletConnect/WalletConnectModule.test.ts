import 'reflect-metadata';

import { CORE_IDENTIFIERS } from '@core/di';
import type { DappAccountPermission } from '@core/database/models/DappAccountPermission';
import TableName from '@core/database/TableName';
import { NetworkType } from '@core/utils/consts';
import type { CoreEventMap, EventBus } from '@core/modules/eventBus';
import { EventBusModule } from '@core/modules/eventBus';
import { ModuleManager } from '@core/runtime/ModuleManager';
import { createPassthroughTestCryptoTool, createSilentLogger, mockDatabase } from '@core/testUtils/mocks';

import { WalletKit } from '@reown/walletkit';
import { Core } from '@walletconnect/core';
import { Container } from 'inversify';
import { ApprovalModule } from '../approvals';
import { AuthModule } from '../auth';
import { createCryptoToolModule } from '../crypto';
import { createDbModule, DbBootstrapModule } from '../db';
import { ServicesModule } from '../services';
import { WalletConnectModule } from './WalletConnectModule';
import { WalletConnectService } from './WalletConnectService';

jest.mock('@walletconnect/core', () => {
  return {
    Core: jest.fn().mockImplementation((opts: any) => ({ __coreOpts: opts })),
  };
});

jest.mock('@reown/walletkit', () => {
  return {
    WalletKit: { init: jest.fn() },
  };
});

const session = (topic: string, url: string) => {
  return {
    topic,
    peer: { metadata: { name: 'dapp', url, icons: ['https://example.com/icon.png'] } },
    namespaces: {
      eip155: {
        accounts: [`eip155:1:0x${topic.padEnd(40, '0')}`],
        chains: ['eip155:1'],
        methods: ['personal_sign'],
        events: [],
      },
    },
  };
};

describe('WalletConnectModule', () => {
  it('starts, emits init, handles session_delete, and stops with transportClose', async () => {
    const listeners = new Map<string, Set<(args: any) => void>>();

    const mockClient: any = {
      on: jest.fn((event: string, listener: (args: any) => void) => {
        const set = listeners.get(event) ?? new Set();
        set.add(listener);
        listeners.set(event, set);
      }),
      off: jest.fn((event: string, listener: (args: any) => void) => {
        const set = listeners.get(event);
        if (!set) return;
        set.delete(listener);
      }),
      getActiveSessions: jest.fn(() => ({ t1: session('t1', 'https://a.example') })),
      getPendingSessionProposals: jest.fn(() => []),
      getPendingSessionRequests: jest.fn(() => []),
      core: { relayer: { transportClose: jest.fn().mockResolvedValue(undefined) } },
    };

    (WalletKit.init as unknown as jest.Mock).mockResolvedValue(mockClient);

    const container = new Container({ defaultScope: 'Singleton' });
    const manager = new ModuleManager({
      logger: createSilentLogger(),
      container,
      config: {
        walletConnect: {
          projectId: 'test_project_id',
          metadata: { name: 'test', description: 'test', url: 'https://test.example', icons: [] },
        },
      },
    });

    const busEvents: CoreEventMap['wallet-connect/sessions-changed'][] = [];
    const database = mockDatabase();
    await database.write(() =>
      database.get<DappAccountPermission>(TableName.DappAccountPermission).create((record) => {
        record.connectionKey = 'wc:t1';
        record.accountId = 'account1';
        record.addressId = 'addr1';
        record.networkType = NetworkType.Ethereum;
      }),
    );
    const cryptoTool = createPassthroughTestCryptoTool();
    manager.register([
      EventBusModule,
      AuthModule,
      createDbModule({ database }),
      DbBootstrapModule,
      createCryptoToolModule({ cryptoTool }),
      ServicesModule,
      ApprovalModule,
      WalletConnectModule,
    ]);

    await manager.start();

    const eventBus = container.get<EventBus<CoreEventMap>>(CORE_IDENTIFIERS.EVENT_BUS);
    eventBus.on('wallet-connect/sessions-changed', (payload) => busEvents.push(payload));

    const service = container.get(WalletConnectService);
    await service.start();

    expect((await service.getSessions()).map((s) => s.topic)).toEqual(['t1']);

    expect((Core as unknown as jest.Mock).mock.calls[0]?.[0]).toEqual({ projectId: 'test_project_id' });
    expect((WalletKit.init as unknown as jest.Mock).mock.calls.length).toBe(1);

    const deleteListeners = listeners.get('session_delete');
    expect(deleteListeners?.size).toBe(1);

    await database.write(() =>
      database.get<DappAccountPermission>(TableName.DappAccountPermission).create((record) => {
        record.connectionKey = 'wc:t2';
        record.accountId = 'account2';
        record.addressId = 'addr2';
        record.networkType = NetworkType.Ethereum;
      }),
    );
    mockClient.getActiveSessions.mockReturnValue({ t2: session('t2', 'https://b.example') });

    for (const fn of Array.from(deleteListeners ?? [])) fn({ id: 1, topic: 't1' });

    for (let i = 0; i < 10; i += 1) await Promise.resolve();
    expect((await service.getSessions()).map((s) => s.topic)).toEqual(['t2']);

    await manager.stop();

    expect(mockClient.off).toHaveBeenCalledTimes(5);
    const offEvents = (mockClient.off as jest.Mock).mock.calls.map((call) => call[0]).sort();
    expect(offEvents).toEqual(['proposal_expire', 'session_delete', 'session_proposal', 'session_request', 'session_request_expire']);

    expect(mockClient.core.relayer.transportClose).toHaveBeenCalledTimes(1);
  });
});
