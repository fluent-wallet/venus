import 'reflect-metadata';

import { TX_INVALID_PARAMS } from '@core/errors';
import { createSilentLogger } from '@core/testUtils/mocks';
import { createSignatureMethods } from './ethereum/signatures';
import { createTransactionMethods } from './ethereum/transactions';

it('rejects invalid V4 data before approval', async () => {
  const requestApproval = jest.fn();
  const methods = new Map(
    createSignatureMethods({
      getAuthorizedAccount: jest.fn(),
      signing: { signPersonalMessage: jest.fn(), signTypedDataV4: jest.fn() },
      signingHistory: { add: jest.fn() },
      logger: createSilentLogger(),
    }),
  );
  const sign = methods.get('eth_signTypedData_v4');
  if (!sign) throw new Error('Expected V4 signing to be available.');

  const from = '0x1111111111111111111111111111111111111111';
  const text = { name: 'body', type: 'string' };
  const invalidMessages = [
    { types: { Mail: [{ name: 'replyTo', type: 'Mail' }] }, message: { replyTo: null } },
    { types: { Mail: [text, text] }, message: { body: 'Hello' } },
    { types: { Mail: [{ name: 'body', type: 'Empty' }], Empty: [] }, message: { body: 'Hello' } },
    { types: { Mail: [text] }, message: { body: { extra: 'Hello' } } },
    { types: { Mail: [{ name: 'flags', type: 'bool[2]' }] }, message: { flags: [true] } },
  ];
  for (const { types, message } of invalidMessages) {
    const data = { domain: {}, primaryType: 'Mail', types, message };
    await expect(sign([from, data], { origin: 'https://dapp.example' }, requestApproval)).rejects.toMatchObject({ code: TX_INVALID_PARAMS });
  }
  expect(requestApproval).not.toHaveBeenCalled();
});

it('rejects conflicting transaction fees before approval', async () => {
  const requestApproval = jest.fn();
  const methods = new Map(
    createTransactionMethods({
      getAuthorizedAccount: jest.fn(),
      transactions: { sendDappTransaction: jest.fn(), isPendingTxsFull: jest.fn() },
      addressValidation: { isContractAddress: jest.fn() },
    }),
  );
  const send = methods.get('eth_sendTransaction');
  if (!send) throw new Error('Expected eth_sendTransaction to be available.');

  const from = '0x1111111111111111111111111111111111111111';
  const invalidFees = [
    { gasPrice: '0x0', maxPriorityFeePerGas: '0x0' },
    { type: '0x0', maxFeePerGas: '0x2' },
    { type: '0x2', gasPrice: '0x1' },
    { maxFeePerGas: '0x0', maxPriorityFeePerGas: '0x1' },
  ];
  for (const fees of invalidFees) {
    await expect(send([{ from, to: from, ...fees }], { origin: 'https://dapp.example' }, requestApproval)).rejects.toMatchObject({ code: TX_INVALID_PARAMS });
  }
  expect(requestApproval).not.toHaveBeenCalled();
});
