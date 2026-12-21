import type { TableSchemaSpec } from '@nozbe/watermelondb/Schema';
import TableName from '../TableName';

// These definitions also create tables during upgrades. Keep the v5 layout fixed.
export const siteTables: TableSchemaSpec[] = [
  {
    name: TableName.SiteConnection,
    columns: [
      { name: 'origin', type: 'string', isIndexed: true },
      { name: 'account_id', type: 'string', isIndexed: true, isOptional: true },
    ],
  },
  {
    name: TableName.SiteNetwork,
    columns: [
      { name: 'site_id', type: 'string', isIndexed: true },
      { name: 'network_type', type: 'string' },
      { name: 'caip2_chain_id', type: 'string' },
      { name: 'address_id', type: 'string', isOptional: true },
    ],
  },
  {
    name: TableName.DappAccountPermission,
    columns: [
      { name: 'connection_key', type: 'string', isIndexed: true },
      { name: 'account_id', type: 'string', isIndexed: true },
      { name: 'address_id', type: 'string', isIndexed: true },
      { name: 'network_type', type: 'string' },
    ],
  },
  {
    name: TableName.SiteChainPermission,
    columns: [
      { name: 'site_id', type: 'string', isIndexed: true },
      { name: 'caip2_chain_id', type: 'string' },
    ],
  },
];

export const network: TableSchemaSpec = {
  name: TableName.Network,
  columns: [
    { name: 'name', type: 'string' },
    { name: 'icon', type: 'string', isOptional: true },
    { name: 'endpoint', type: 'string' },
    { name: 'net_identification', type: 'number' },
    { name: 'gas_buffer', type: 'number' },
    { name: 'chain_identification', type: 'string' },
    { name: 'caip2_chain_id', type: 'string', isIndexed: true },
    { name: 'network_type', type: 'string' },
    { name: 'chain_type', type: 'string' },
    { name: 'builtin', type: 'boolean', isOptional: true },
    { name: 'scan_url', type: 'string', isOptional: true },
    { name: 'selected', type: 'boolean' },
    { name: 'endpoints_list', type: 'string' },
  ],
};

export const address: TableSchemaSpec = {
  name: TableName.Address,
  columns: [
    { name: 'account_id', type: 'string', isIndexed: true },
    { name: 'caip2_chain_id', type: 'string', isIndexed: true },
    { name: 'address', type: 'string' },
    { name: 'asset_rule_id', type: 'string', isIndexed: true },
    { name: 'derivation_path', type: 'string', isOptional: true },
  ],
};
