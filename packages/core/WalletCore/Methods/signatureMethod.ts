import type { Address } from '@core/database/models/Address';
import type { Signature } from '@core/database/models/Signature';
import type { SignType } from '@core/database/models/Signature/type';
import type { DappInfo } from '@core/types/dapp';
import { injectable } from 'inversify';
import { createSignature as _createSignature } from '../../database/models/Signature/query';

interface CreateSignatureParams {
  address: Address;
  dapp?: DappInfo;
  signType: SignType;
  message?: string | null;
}

@injectable()
export class SignatureMethod {
  async createSignature(params: CreateSignatureParams): Promise<Signature> {
    try {
      const { address, dapp, message, signType } = params;
      return _createSignature({
        address,
        dapp: dapp ?? null,
        signType,
        message,
      });
    } catch (error) {
      console.error('createSignature error: ', error);
      throw error;
    }
  }
}
