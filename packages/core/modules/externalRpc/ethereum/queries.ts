import { createNodeQueryMethod } from '../methods';

export const ethereumQueries = [
  'eth_blockNumber',
  'eth_getBlockByNumber',
  'eth_getBlockByHash',
  'eth_getBlockTransactionCountByNumber',
  'eth_getBlockTransactionCountByHash',
  'eth_getBlockReceipts',
  'eth_getUncleCountByBlockHash',
  'eth_getUncleCountByBlockNumber',
  'eth_getUncleByBlockHashAndIndex',
  'eth_getUncleByBlockNumberAndIndex',

  'eth_getTransactionByHash',
  'eth_getTransactionByBlockHashAndIndex',
  'eth_getTransactionByBlockNumberAndIndex',
  'eth_getTransactionReceipt',

  'eth_getBalance',
  'eth_getTransactionCount',
  'eth_call',
  'eth_getCode',
  'eth_getStorageAt',
  'eth_getProof',
  'eth_getLogs',

  'eth_estimateGas',
  'eth_gasPrice',
  'eth_feeHistory',
  'eth_maxPriorityFeePerGas',

  'web3_sha3',
  'web3_clientVersion',
  'eth_hashrate',
  'eth_mining',
  'eth_syncing',
  'eth_protocolVersion',
  'net_listening',
  'net_version',
  'net_peerCount',
].map(createNodeQueryMethod);
