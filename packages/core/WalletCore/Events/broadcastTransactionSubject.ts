import type { Address } from '@core/database/models/Address';
import type { AssetType } from '@core/database/models/Asset';
import type { Signature } from '@core/database/models/Signature';
import type { Tx } from '@core/database/models/Tx';
import type { DappInfo } from '@core/types/dapp';
import type { ProcessErrorType } from '@core/utils/eth';
import type { ITxEvm } from './../Plugins/Transaction/types';
import type { WalletTransactionType } from '../Plugins/Transaction/types';

export interface SendTransactionParams {
  txHash: string;
  txRaw: string;
  tx: ITxEvm;
  address: Address;
  signature?: Signature;
  dapp?: DappInfo;
  extraParams: Pick<WalletTransactionType, 'contractAddress'> & {
    sendAt: Date;
    epochHeight?: string | null;
    errorType?: ProcessErrorType;
    err?: string;
    assetType?: AssetType;
    method: string;
  };
}

export interface SpeedUpTransactionParams {
  txHash: string;
  txRaw: string;
  tx: ITxEvm;
  signature: Signature;
  originTx: Tx;
  speedupAction: SpeedUpAction;
  sendAt: Date;
  epochHeight?: string | null;
}

export enum SpeedUpAction {
  SpeedUp = 'SpeedUp',
  Cancel = 'Cancel',
}
export enum TransactionActionType {
  Send = 'send',
  SpeedUp = 'speedUp',
}

export type TransactionSubjectValue =
  | {
      transactionType: TransactionActionType.Send;
      params: SendTransactionParams;
    }
  | {
      transactionType: TransactionActionType.SpeedUp;
      params: SpeedUpTransactionParams;
    };
