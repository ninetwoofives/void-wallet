// Void Wallet core: vault, key derivation, post-quantum identity, Shamir shards.
// Everything here is pure and testable in Node; nothing touches the network.
import { argon2idAsync } from '@noble/hashes/argon2.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { shake256 } from '@noble/hashes/sha3.js';
import { randomBytes, bytesToHex, hexToBytes, utf8ToBytes, concatBytes } from '@noble/hashes/utils.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import * as bip39 from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { HDKey } from '@scure/bip32';

export { bytesToHex, hexToBytes, randomBytes };
const te = new TextEncoder(), td = new TextDecoder();

// ---------- vault: Argon2id (64 MiB, t=3) + XChaCha20-Poly1305 ----------
export const KDF = { alg: 'argon2id', m: 65536, t: 3, p: 1 };
const AAD = utf8ToBytes('void-wallet/vault/v1');

export async function deriveKey(password, saltHex, kdf = KDF) {
  return argon2idAsync(utf8ToBytes(password.normalize('NFKC')), hexToBytes(saltHex), { m: kdf.m, t: kdf.t, p: kdf.p, dkLen: 32, asyncTick: 25 });
}
export function sealWithKey(key, saltHex, obj, kdf = KDF) {
  const nonce = randomBytes(24);
  const ct = xchacha20poly1305(key, nonce, AAD).encrypt(te.encode(JSON.stringify(obj)));
  return { v: 1, kdf, salt: saltHex, nonce: bytesToHex(nonce), ct: bytesToHex(ct) };
}
export async function seal(password, obj) {
  const salt = bytesToHex(randomBytes(16));
  const key = await deriveKey(password, salt);
  return { blob: sealWithKey(key, salt, obj), key };
}
export function openWithKey(key, blob) {
  // throws on a wrong key or any tampering (Poly1305 tag)
  const pt = xchacha20poly1305(key, hexToBytes(blob.nonce), AAD).decrypt(hexToBytes(blob.ct));
  return JSON.parse(td.decode(pt));
}
export async function open(password, blob) {
  const key = await deriveKey(password, blob.salt, blob.kdf);
  return { secret: openWithKey(key, blob), key };
}

// ---------- recovery phrase ----------
export const newMnemonic = () => bip39.generateMnemonic(wordlist, 256);
export const newRecoveryCode = () => bip39.generateMnemonic(wordlist, 128); // 12 words, for the vault
export const normalizePhrase = (s) => s.trim().toLowerCase().split(/\s+/).join(' ');
export const validPhrase = (s) => bip39.validateMnemonic(normalizePhrase(s), wordlist);
export const seedOf = (mnemonic) => bip39.mnemonicToSeedSync(normalizePhrase(mnemonic));
export const WORDS = wordlist;

// ---------- Solana: SLIP-10 ed25519, m/44'/501'/i'/0' (same as Phantom) ----------
export function slip10Ed25519(seed, path) {
  let I = hmac(sha512, utf8ToBytes('ed25519 seed'), seed);
  let k = I.slice(0, 32), c = I.slice(32);
  for (const seg of path.replace(/^m\//, '').split('/')) {
    const idx = (parseInt(seg, 10) | 0x80000000) >>> 0; // ed25519 allows hardened only
    const data = new Uint8Array(37);
    data.set(k, 1); new DataView(data.buffer).setUint32(33, idx);
    I = hmac(sha512, c, data); k = I.slice(0, 32); c = I.slice(32);
  }
  return { key: k, chainCode: c };
}
export const solPath = (i) => `m/44'/501'/${i}'/0'`;
export const solPriv = (seed, i = 0) => slip10Ed25519(seed, solPath(i)).key;

// ---------- Ethereum: BIP-32 secp256k1, m/44'/60'/0'/0/i ----------
export const ethPath = (i) => `m/44'/60'/0'/0/${i}`;
export const ethPriv = (seed, i = 0) => HDKey.fromMasterSeed(seed).derive(ethPath(i)).privateKey;

// ---------- post-quantum identity: ML-DSA-65 (FIPS 204) + ML-KEM-768 (FIPS 203) ----------
const xof = (seed, label, n) => shake256(concatBytes(utf8ToBytes('void-wallet/' + label + '/'), seed), { dkLen: n });
export function pqKeys(seed) {
  return { dsa: ml_dsa65.keygen(xof(seed, 'ml-dsa-65/0', 32)), kem: ml_kem768.keygen(xof(seed, 'ml-kem-768/0', 64)) };
}
export const fingerprint = (pub) => bytesToHex(sha256(pub)).slice(0, 16).replace(/(.{4})(?=.)/g, '$1 ');
export const pqSign = (msg, secretKey) => ml_dsa65.sign(typeof msg === 'string' ? te.encode(msg) : msg, secretKey);
export const pqVerify = (sig, msg, publicKey) => ml_dsa65.verify(sig, typeof msg === 'string' ? te.encode(msg) : msg, publicKey);

// ---------- Shamir 2-of-3 over GF(256) on the phrase entropy ----------
// Each shard has the same length as the entropy, so it is shown as words too.
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
(() => { let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0); x &= 0xff; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; })();
const gmul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const gdiv = (a, b) => { if (!b) throw new Error('div0'); return a ? EXP[(LOG[a] + 255 - LOG[b]) % 255] : 0; };
export function shamirSplit(secret, n = 3, k = 2) {
  const coeffs = Array.from({ length: k - 1 }, () => randomBytes(secret.length));
  return Array.from({ length: n }, (_, j) => {
    const x = j + 1, y = new Uint8Array(secret.length);
    for (let b = 0; b < secret.length; b++) {
      let acc = 0, xp = 1;
      for (let c = 0; c < k; c++) { const co = c === 0 ? secret[b] : coeffs[c - 1][b]; acc ^= gmul(co, xp); xp = gmul(xp, x); }
      y[b] = acc;
    }
    return { x, y };
  });
}
export function shamirJoin(shares) {
  const len = shares[0].y.length, out = new Uint8Array(len);
  for (let b = 0; b < len; b++) {
    let acc = 0;
    for (let i = 0; i < shares.length; i++) {
      let num = 1, den = 1;
      for (let j = 0; j < shares.length; j++) if (i !== j) { num = gmul(num, shares[j].x); den = gmul(den, shares[i].x ^ shares[j].x); }
      acc ^= gmul(shares[i].y[b], gdiv(num, den));
    }
    out[b] = acc;
  }
  return out;
}
// A shard reads "#2 word word ... word": its number, then the share as BIP-39 words.
export function makeShards(mnemonic) {
  const ent = bip39.mnemonicToEntropy(normalizePhrase(mnemonic), wordlist);
  return shamirSplit(ent).map(({ x, y }) => `#${x} ` + bip39.entropyToMnemonic(y, wordlist));
}
export function parseShard(s) {
  const m = normalizePhrase(s).match(/^#?([1-3])\s+(.+)$/);
  if (!m || !bip39.validateMnemonic(m[2], wordlist)) return null;
  return { x: +m[1], y: bip39.mnemonicToEntropy(m[2], wordlist) };
}
export function joinShards(a, b) {
  const s1 = parseShard(a), s2 = parseShard(b);
  if (!s1 || !s2 || s1.x === s2.x || s1.y.length !== s2.y.length) return null;
  return bip39.entropyToMnemonic(shamirJoin([s1, s2]), wordlist);
}

// ---------- amounts: decimal strings <-> bigint base units, no floats ----------
export function parseUnits(str, decimals) {
  const s = String(str).trim();
  if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') return null;
  const [w, f = ''] = s.split('.');
  if (f.length > decimals) return null;
  return BigInt(w || '0') * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals) || '0');
}
export function formatUnits(v, decimals, maxFrac = 6) {
  const neg = v < 0n; if (neg) v = -v;
  const base = 10n ** BigInt(decimals), w = v / base;
  let f = (v % base).toString().padStart(decimals, '0').slice(0, maxFrac).replace(/0+$/, '');
  return (neg ? '-' : '') + w.toString() + (f ? '.' + f : '');
}
