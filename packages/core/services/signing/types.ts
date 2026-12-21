import type { SignType } from '@core/database/models/Signature/type';
import type { DappInfo } from '@core/types/dapp';

export { SignatureFilterOption, SignType } from '@core/database/models/Signature/type';

export type SigningHistoryTransaction = {
  id: string;
  method: string;
};

export type ISigningHistoryEntry = {
  id: string;
  addressId: string;
  txId: string | null;
  dapp: DappInfo | null;
  tx: SigningHistoryTransaction | null;
  signType: SignType;
  message: string | null;
  createdAt: number;
};
