import { bytesToHex } from '@noble/hashes/utils.js';
import { HDKey } from '@scure/bip32';
import { entropyToMnemonic, mnemonicToSeedSync } from '@scure/bip39';
import { wordlist as englishWordlist } from '@scure/bip39/wordlists/english.js';
import { randomBytes } from 'ethers';
import { memoize } from 'lodash-es';
import { computeAddress } from './account';
import { randomInt } from './base';

const DEFAULT_HD_PATH = `m/44'/503'/0'/0`;

type HDKeyWithDerivePath = HDKey & {
  derivePath: (path: string) => HDKey;
};

export const generateMnemonic = () => entropyToMnemonic(randomBytes(16), englishWordlist);

export const defHDKey = memoize((mnemonic: string): HDKeyWithDerivePath => {
  const hdkey = HDKey.fromMasterSeed(mnemonicToSeedSync(mnemonic));
  const derivePath = memoize((path: string) => hdkey.derive(path));
  return Object.assign(hdkey, { derivePath });
});

const getAddressFromPublicKey = (publicKey: Uint8Array): string => {
  return computeAddress(`0x${bytesToHex(publicKey)}`).toLowerCase();
};

function randomHDPathIndex() {
  return randomInt(0x80000000);
}

export const randomHDPath = () => {
  return `m/44'/${randomHDPathIndex()}'/${randomHDPathIndex()}'/${randomInt(randomHDPathIndex())}`;
};

export const validateHDPath = (hdPath: string) => {
  let valid = true;
  try {
    const paths = hdPath.split('/');
    valid = valid && paths.length === 5 && paths[0] === 'm' && paths[1] === "44'" && paths[2].endsWith("'") && paths[3].endsWith("'");
    valid = valid && Boolean(defHDKey(generateMnemonic()).derivePath(paths.join('/')));
  } catch (err) {
    valid = false;
  }

  return valid;
};

export const derivePrivateKey = (mnemonic: string, derivationPath: string): string => {
  const privateKey = defHDKey(mnemonic).derivePath(derivationPath).privateKey;
  if (!privateKey) throw new Error('Derived HD key does not contain a private key.');
  return `0x${bytesToHex(privateKey)}`;
};

export const getNthAccountOfHDKey = async ({
  mnemonic,
  hdPath = DEFAULT_HD_PATH,
  nth,
  only0x1Prefixed = false,
}: {
  mnemonic: string;
  hdPath?: string | undefined;
  nth: number;
  only0x1Prefixed?: boolean | undefined;
}) => {
  const pathSegments = hdPath.split('/');
  const rootKey = defHDKey(mnemonic);

  const deriveAccount = (index: number) => {
    pathSegments[5] = String(index);
    const derivationPath = pathSegments.join('/');
    const derivedKey = rootKey.derivePath(derivationPath);

    if (!derivedKey.privateKey || !derivedKey.publicKey) {
      throw new Error('Derived HD key does not contain a public/private key pair.');
    }

    return {
      hexAddress: getAddressFromPublicKey(derivedKey.publicKey),
      privateKey: `0x${bytesToHex(derivedKey.privateKey)}`,
      index,
      derivationPath,
    };
  };

  if (!only0x1Prefixed) return deriveAccount(nth);

  let matchingCount = 0;

  for (let index = 0; ; index += 1) {
    const account = deriveAccount(index);
    if (!account.hexAddress.startsWith('0x1')) continue;
    if (matchingCount === nth) return account;
    matchingCount += 1;
  }
};
