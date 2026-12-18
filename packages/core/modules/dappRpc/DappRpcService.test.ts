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

it('rejects conflicting fields and preserves contract calls sent with input and gasLimit', async () => {
  const requestApproval = jest.fn();
  const methods = new Map(
    createTransactionMethods({
      getAuthorizedAccount: jest.fn().mockResolvedValue({ address: { addressId: 'sender' }, network: { chainId: '0x406', networkType: 'Ethereum' } }),
      transactions: { sendDappTransaction: jest.fn(), isPendingTxsFull: jest.fn() },
      addressValidation: { isContractAddress: jest.fn().mockResolvedValue(true) },
    }),
  );
  const send = methods.get('eth_sendTransaction');
  if (!send) throw new Error('Expected eth_sendTransaction to be available.');

  const from = '0x1111111111111111111111111111111111111111';
  const conflicts = [
    { gasPrice: '0x0', maxPriorityFeePerGas: '0x0' },
    { type: '0x0', maxFeePerGas: '0x2' },
    { type: '0x2', gasPrice: '0x1' },
    { maxFeePerGas: '0x0', maxPriorityFeePerGas: '0x1' },
    { data: '0x', input: '0x12345678' },
  ];
  for (const fields of conflicts) {
    await expect(send([{ from, to: from, ...fields }], { origin: 'https://dapp.example' }, requestApproval)).rejects.toMatchObject({ code: TX_INVALID_PARAMS });
  }
  expect(requestApproval).not.toHaveBeenCalled();

  const call = { from, to: from, input: '0x12345678', gasLimit: '0x186a0', value: '0x1' };
  await send([call], { origin: 'https://dapp.example' }, requestApproval);
  expect(requestApproval.mock.calls[0][0].request).toMatchObject({
    isContract: true,
    transaction: { data: call.input, gas: call.gasLimit, value: call.value },
  });
});
