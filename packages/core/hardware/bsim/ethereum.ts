import { hashTypedDataV4 } from '@core/chains/utils/ethereumTypedData';
import type { Address, HardwareAccount, HardwareSignResult, Hash, Hex, IHardwareSigner, SigningPayload } from '@core/types';
import { NetworkType } from '@core/utils/consts';
import { computeAddress, getAddress, getBytes, hashMessage, keccak256, Signature, Transaction } from 'ethers';
import { CoinTypes, getDefaultSignatureAlgorithm, type SignatureComponents } from 'react-native-bsim';
import { EVM_CHAIN_ERROR, EVM_COIN_TYPE } from './constants';
import { BSIMHardwareError } from './errors';
import { type BSIMPublicKey, parseHex, resolveRecoveryParam } from './utils';

type SignDigest = (key: BSIMPublicKey, digest: Hex, signal?: AbortSignal) => Promise<SignatureComponents>;
type EthereumSignature = { r: Hex; s: Hex; v: number };

export const keyParams = { coinType: EVM_COIN_TYPE, algorithm: getDefaultSignatureAlgorithm(CoinTypes.ETHEREUM) };

export function toAccount({ publicKey }: BSIMPublicKey, index: number): HardwareAccount {
  return { index, publicKey, address: computeAddress(publicKey), chainType: NetworkType.Ethereum, derivationPath: null };
}

export function createSigner(address: Address, keys: BSIMPublicKey[], signDigest: SignDigest): IHardwareSigner | null {
  const target = getAddress(address);
  const matches = keys.filter(({ publicKey }) => computeAddress(publicKey) === target);
  if (matches.length !== 1) return null;

  const [key] = matches;
  async function sign(digest: Hex, signal?: AbortSignal): Promise<EthereumSignature> {
    const { r, s } = await signDigest(key, digest, signal);
    const recovered = resolveRecoveryParam(digest, r, s, key.publicKey, target);
    return { r: `0x${parseHex(r)}`, s: `0x${recovered.s}`, v: recovered.v };
  }

  return {
    type: 'hardware',
    signWithHardware: ({ payload, signal }) => signPayload(payload, (digest) => sign(digest, signal)),
  };
}

async function signPayload(payload: SigningPayload, sign: (digest: Hex) => Promise<EthereumSignature>): Promise<HardwareSignResult> {
  const { chainType } = payload;
  if (chainType !== NetworkType.Ethereum) {
    throw new BSIMHardwareError('CHAIN_UNSUPPORTED', EVM_CHAIN_ERROR, { chainType });
  }

  switch (payload.payloadKind) {
    case 'transaction': {
      const tx = Transaction.from({ ...payload.unsignedTx, from: undefined });
      tx.signature = Signature.from(await sign(tx.unsignedHash as Hex));
      const rawTransaction = tx.serialized as Hex;
      return { resultType: 'rawTransaction', chainType, rawTransaction, hash: keccak256(rawTransaction) as Hash };
    }
    case 'message': {
      if (payload.messageKind === 'typedData') {
        const signature = await sign(hashTypedDataV4(payload));
        return { resultType: 'typedSignature', chainType, signature: Signature.from(signature).serialized };
      }

      const { message } = payload;
      if (message.length % 2 !== 0 || !/^0x[0-9a-fA-F]*$/.test(message)) {
        throw new BSIMHardwareError('INVALID_HEX_FORMAT', 'Personal sign message must be a 0x-prefixed hex string.');
      }
      const digest = hashMessage(getBytes(message)) as Hex;
      const signature = await sign(digest);
      return { resultType: 'signature', chainType, digest, ...signature };
    }
    default:
      throw new BSIMHardwareError('UNSUPPORTED_PAYLOAD', 'Unsupported signing payload.');
  }
}
