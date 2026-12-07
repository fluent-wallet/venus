import { parseSignMessageParameters } from './parseDappParameters';

it('preserves standard personal_sign order for a 20-byte message', () => {
  const from = '0x1111111111111111111111111111111111111111';
  const message = '0x000102030405060708090a0b0c0d0e0f10111213';
  expect(parseSignMessageParameters([message, from])).toEqual({ from, message: { raw: message } });
});
