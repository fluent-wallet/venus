export { mockDatabase } from '@core/database/testUtils/mockDatabases';
export {
  createMockConfluxRpc,
  createMockConfluxUnsignedTx,
  createMockEthersProvider,
  createMockEvmUnsignedTx,
  DEFAULT_BASE32_ADDRESS,
  DEFAULT_BASE32_ADDRESS_TEST,
  DEFAULT_HEX_ADDRESS,
  DEFAULT_PRIVATE_KEY,
  DEFAULT_TEST_NET_20_TOKEN_CONTRACT,
  DEFAULT_TEST_NET_1155_CONTRACT,
  DEFAULT_TEST_NFT_721_CONTRACT,
} from './chainProviders';
export { createPassthroughTestCryptoTool, createStrictTestCryptoTool } from './cryptoTool';
export { createMockHardwareSigner, createMockHardwareWallet, MOCK_HARDWARE_PUBLIC_KEY } from './hardware';
export { createSilentLogger } from './logger';
