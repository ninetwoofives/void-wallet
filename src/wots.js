// One-time post-quantum signatures for the Void vault: DKKW25 target-sum
// Winternitz over Keccak-256, byte-for-byte the solana-winternitz 0.3.0 crate
// (checked against vectors printed by program/vectors). One key signs ONE
// message, ever: two different messages under one key let anyone forge.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { shake256 } from '@noble/hashes/sha3.js';
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';

export const CHAINS = 36, POSITIONS = 16, TARGET_SUM = 297;
export const SALT_LEN = 21, ELEMENT_LEN = 23, PARAMETER_LEN = 18;
export const ELEMENTS_LEN = CHAINS * ELEMENT_LEN;          // 828
export const PUBLIC_KEY_LEN = ELEMENT_LEN + PARAMETER_LEN; // 41
export const SIGNATURE_LEN = SALT_LEN + ELEMENTS_LEN;      // 849
const MAX_TRIALS = 4096;

const le32 = (n) => new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]);
const be32 = (n) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);

/** The 36 base-16 digits for (salt, P, leaf 0, message), or null off the target sum. */
export function encode(salt, parameter, message, leaf = 0) {
  const d = keccak_256(concatBytes(salt, parameter, new Uint8Array([2]), le32(leaf), message));
  const x = new Uint8Array(CHAINS);
  let sum = 0;
  for (let i = 0; i < CHAINS; i++) { x[i] = (d[i >> 1] >> (4 * (i & 1))) & 15; sum += x[i]; }
  return sum === TARGET_SUM ? x : null;
}

// P | role 0 | leaf BE | chain i | position | value(23)
function walk(parameter, leaf, i, from, to, value) {
  const buf = new Uint8Array(PARAMETER_LEN + 7 + ELEMENT_LEN);
  buf.set(parameter, 0); buf[18] = 0; buf.set(be32(leaf), 19); buf[23] = i;
  buf.set(value, 25);
  for (let k = from; k < to; k++) { buf[24] = k + 1; buf.set(keccak_256(buf).subarray(0, ELEMENT_LEN), 25); }
  return buf.slice(25);
}

function leafHash(parameter, ends, leaf = 0) {
  return keccak_256(concatBytes(parameter, new Uint8Array([1, 0]), be32(leaf), ...ends)).slice(0, ELEMENT_LEN);
}

/** Verifying key (41 bytes) for 828 bytes of chain starts and an 18-byte parameter. */
export function verifyingKey(secrets, parameter) {
  const ends = [];
  for (let i = 0; i < CHAINS; i++) ends.push(walk(parameter, 0, i, 0, POSITIONS - 1, secrets.subarray(i * ELEMENT_LEN, (i + 1) * ELEMENT_LEN)));
  return concatBytes(leafHash(parameter, ends), parameter);
}

/** Signature with a given salt, or null if the salt misses the target sum. */
export function signWithSalt(secrets, parameter, message, salt) {
  const x = encode(salt, parameter, message);
  if (!x) return null;
  const out = new Uint8Array(SIGNATURE_LEN);
  out.set(salt, 0);
  for (let i = 0; i < CHAINS; i++) out.set(walk(parameter, 0, i, 0, x[i], secrets.subarray(i * ELEMENT_LEN, (i + 1) * ELEMENT_LEN)), SALT_LEN + i * ELEMENT_LEN);
  return out;
}

export function verify(vk, message, sig) {
  if (vk.length !== PUBLIC_KEY_LEN || sig.length !== SIGNATURE_LEN || message.length !== 32) return false;
  const parameter = vk.subarray(ELEMENT_LEN);
  const x = encode(sig.subarray(0, SALT_LEN), parameter, message);
  if (!x) return false;
  const ends = [];
  for (let i = 0; i < CHAINS; i++) ends.push(walk(parameter, 0, i, x[i], POSITIONS - 1, sig.subarray(SALT_LEN + i * ELEMENT_LEN, SALT_LEN + (i + 1) * ELEMENT_LEN)));
  const leaf = leafHash(parameter, ends);
  let diff = 0;
  for (let i = 0; i < ELEMENT_LEN; i++) diff |= leaf[i] ^ vk[i];
  return diff === 0;
}

// ---------- keys from the recovery phrase ----------
// master = HMAC-SHA512("void-vault", bip39 seed); vault n gets its own key.
// Salts are derived too, so signing the same message twice gives the same
// signature: a retry never reveals a second signature.
export function vaultMaster(seed) { return hmac(sha512, utf8ToBytes('void-vault'), seed); }

export function vaultKey(master, n) {
  const k = hmac(sha256, master, concatBytes(utf8ToBytes('key'), be32(n)));
  const secrets = shake256(concatBytes(k, utf8ToBytes('secrets')), { dkLen: ELEMENTS_LEN });
  const parameter = shake256(concatBytes(k, utf8ToBytes('parameter')), { dkLen: PARAMETER_LEN });
  const accountSeed = hmac(sha256, master, concatBytes(utf8ToBytes('account'), be32(n)));
  return { n, k, secrets, parameter, accountSeed, vk: verifyingKey(secrets, parameter) };
}

export function signOnce(key, message) {
  for (let t = 0; t < MAX_TRIALS; t++) {
    const salt = hmac(sha256, key.k, concatBytes(utf8ToBytes('salt'), message, le32(t))).slice(0, SALT_LEN);
    const sig = signWithSalt(key.secrets, key.parameter, message, salt);
    if (sig) return sig;
  }
  throw new Error('no salt hit the target sum');
}
