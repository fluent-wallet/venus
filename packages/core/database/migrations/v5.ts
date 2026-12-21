import { createTable, unsafeExecuteSql } from '@nozbe/watermelondb/Schema/migrations';
import * as v5 from '../schema/v5';

// In v4 the EVM net ID is the decimal chain ID. SQLite may store it and the account index as REAL.
const networkAndAddressSteps = [
  unsafeExecuteSql(`
    CREATE TEMP TABLE network_v4 AS
      SELECT *, CASE
        WHEN network_type = 'Ethereum' THEN 'eip155:' || CAST(net_identification AS INTEGER)
        WHEN net_identification = 1029 THEN 'conflux:cfx'
        WHEN net_identification = 1 THEN 'conflux:cfxtest'
        ELSE 'conflux:net' || CAST(net_identification AS INTEGER)
      END AS caip2_chain_id
      FROM network;
    CREATE TEMP TABLE address_v4 AS SELECT * FROM address;
    DROP TABLE address;
    DROP TABLE network;
  `),
  createTable(v5.network),
  createTable(v5.address),
  unsafeExecuteSql(`
    INSERT INTO network (
      id, _changed, _status, name, icon, endpoint, net_identification, gas_buffer, chain_identification,
      caip2_chain_id, network_type, chain_type, builtin, scan_url, selected, endpoints_list
    )
    SELECT id, _changed, _status, name, icon, endpoint, net_identification, gas_buffer, chain_identification,
           caip2_chain_id, network_type, chain_type, builtin, scan_url, selected, endpoints_list
    FROM network_v4;

    INSERT INTO address (id, _changed, _status, account_id, caip2_chain_id, address, asset_rule_id, derivation_path)
    SELECT a.id, a._changed, a._status, a.account_id, n.caip2_chain_id,
           CASE WHEN n.network_type = 'Conflux' THEN a.base32 ELSE a.hex END,
           a.asset_rule_id,
           CASE WHEN vault.type = 'hierarchical_deterministic'
             THEN hd_path.value || '/' || CAST(account."index" AS INTEGER)
           END
    FROM address_v4 a
    LEFT JOIN network_v4 n ON n.id = a.network_id
    LEFT JOIN hd_path ON hd_path.id = n.hd_path_id
    LEFT JOIN account ON account.id = a.account_id
    LEFT JOIN account_group ON account_group.id = account.account_group_id
    LEFT JOIN vault ON vault.id = account_group.vault_id;

    DROP TABLE address_v4;
    DROP TABLE network_v4;
    DROP TABLE hd_path;
  `),
];

// WatermelonDB's addColumns writes defaults to every row, even for nullable columns.
function migrateDappHistory(table: 'tx' | 'signature') {
  return unsafeExecuteSql(`
    ALTER TABLE ${table} ADD COLUMN dapp_origin;
    ALTER TABLE ${table} ADD COLUMN dapp_name;
    ALTER TABLE ${table} ADD COLUMN dapp_icon;
    UPDATE ${table}
    SET (dapp_origin, dapp_name, dapp_icon) = (
      SELECT origin, name, icon FROM app WHERE app.id = ${table}.app_id
    )
    WHERE app_id IN (SELECT id FROM app);
    DROP INDEX IF EXISTS ${table}_app_id;
  `);
}

export const migrationV5 = {
  toVersion: 5,
  steps: [
    ...v5.siteTables.map(createTable),
    ...networkAndAddressSteps,
    migrateDappHistory('tx'),
    migrateDappHistory('signature'),
    unsafeExecuteSql('DROP TABLE permission; DROP TABLE request; DROP TABLE app;'),
  ],
};
