import { Account as AccountModel } from './Account';
import { AccountGroup as AccountGroupModel } from './AccountGroup';
import { Address as AddressModel } from './Address';
import { AddressBook as AddressBookModel } from './AddressBook';
import { Asset as AssetModel } from './Asset';
import { AssetRule as AssetRuleModel } from './AssetRule';
import { DappAccountPermission } from './DappAccountPermission';
import { Network as NetworkModel } from './Network';
import { Signature as SignatureModel } from './Signature';
import { SiteChainPermission } from './SiteChainPermission';
import { SiteConnection } from './SiteConnection';
import { SiteNetwork } from './SiteNetwork';
import { Tx as TxModel } from './Tx';
import { TxExtra as TxExtraModel } from './TxExtra';
import { TxPayload as TxPayloadModel } from './TxPayload';
import { Vault as VaultModel } from './Vault';

export const modelClasses = [
  VaultModel,
  AccountGroupModel,
  AccountModel,
  AddressModel,
  NetworkModel,
  AssetModel,
  AssetRuleModel,
  SignatureModel,
  TxModel,
  TxExtraModel,
  TxPayloadModel,
  AddressBookModel,
  SiteConnection,
  SiteNetwork,
  DappAccountPermission,
  SiteChainPermission,
];
