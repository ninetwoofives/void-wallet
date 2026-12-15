// Void vault: SOL behind one-time post-quantum keys (program/src/lib.rs).
// Vault n's key comes from the recovery phrase. Spending vault n pays the
// recipient and moves the rest into vault n+1, which is opened first.
import { ed25519 } from '@noble/curves/ed25519.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { concatBytes, utf8ToBytes, bytesToHex } from '@noble/hashes/utils.js';
import { base58, base64 } from '@scure/base';
import * as W from './wots.js';
import { PROGRAM, compileMessage, ix } from './sol.js';
export { vaultMaster } from './wots.js';

export const VAULT_LEN = 74;
export const DOMAIN = utf8ToBytes('void-vault/v1/spend');
export const STATE = { empty: 0, active: 1, spent: 2 };
export const FEE_RESERVE = 10_000_000n; // keep 0.01 SOL outside for fees

const u64le = (v) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), true); return b; };
const u32le = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); return b; };
const k = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });
const b58 = (b) => base58.encode(b);

export function vaultAt(master, n) {
  const key = W.vaultKey(master, n);
  return { ...key, address: b58(ed25519.getPublicKey(key.accountSeed)) };
}

export function spendDigest(program, vault, recipient, next, amount) {
  return keccak_256(concatBytes(DOMAIN, base58.decode(program), base58.decode(vault), base58.decode(recipient), base58.decode(next), u64le(amount)));
}

export function parseVault(acct, program) {
  if (!acct) return { state: 'none', lamports: 0n };
  if (acct.owner !== program || acct.data.length !== VAULT_LEN) return { state: 'foreign', lamports: acct.lamports };
  const s = acct.data[0];
  return {
    state: s === 1 ? 'active' : s === 2 ? 'spent' : 'empty',
    lamports: acct.lamports, vk: acct.data.slice(1, 42), next: s === 2 ? b58(acct.data.slice(42, 74)) : null,
  };
}

// ---------- instructions ----------
export const vix = {
  init: (program, vault, vk) => ({ programId: program, keys: [k(vault, true, true)], data: concatBytes(Uint8Array.of(0), vk) }),
  spend: (program, vault, recipient, next, amount, sig) => ({ programId: program, keys: [k(vault, false, true), k(recipient, false, true), k(next, false, true)], data: concatBytes(Uint8Array.of(1), u64le(amount), sig) }),
  forward: (program, vault, next) => ({ programId: program, keys: [k(vault, false, true), k(next, false, true)], data: Uint8Array.of(2) }),
  create: (payer, acct, lamports, space, owner) => ({ programId: PROGRAM.system, keys: [k(payer, true, true), k(acct, true, true)], data: concatBytes(u32le(0), u64le(lamports), u64le(space), base58.decode(owner)) }),
  allocate: (acct, space) => ({ programId: PROGRAM.system, keys: [k(acct, true, true)], data: concatBytes(u32le(8), u64le(space)) }),
  assign: (acct, owner) => ({ programId: PROGRAM.system, keys: [k(acct, true, true)], data: concatBytes(u32le(1), base58.decode(owner)) }),
};

/** Instructions that make vault v live. Handles an address someone already sent lamports to. */
export function openIxs(payer, program, v, existing, rent) {
  const out = [];
  if (!existing || existing.lamports === 0n) out.push(vix.create(payer, v.address, rent, VAULT_LEN, program));
  else {
    if (existing.owner !== PROGRAM.system || existing.data.length) throw new Error('vault address is in use');
    if (existing.lamports < rent) out.push(ix.transfer(payer, v.address, rent - existing.lamports));
    out.push(vix.allocate(v.address, VAULT_LEN), vix.assign(v.address, program));
  }
  out.push(vix.init(program, v.address, v.vk));
  return out;
}

/** Sign a compiled message with every key it needs. privs: address -> 32-byte seed. */
export function signAll(msg, privs) {
  const sigs = msg.signers.map((a) => { const p = privs[a]; if (!p) throw new Error('missing signer ' + a); return ed25519.sign(msg.bytes, p); });
  return { tx: concatBytes(Uint8Array.of(sigs.length), ...sigs, msg.bytes), signature: b58(sigs[0]) };
}

export function openTx(payer, payerPriv, program, v, existing, rent, blockhash, deposit = 0n) {
  const ixs = openIxs(payer, program, v, existing, rent);
  if (deposit > 0n) ixs.push(ix.transfer(payer, v.address, deposit));
  return signAll(compileMessage(payer, ixs, blockhash), { [payer]: payerPriv, [v.address]: v.accountSeed });
}

/**
 * The spend transaction. The one-time signature covers vault, recipient,
 * next vault and amount; the classical fee payer only pays the fee.
 */
export function spendTx({ payer, payerPriv, program, from, next, recipient, amount, blockhash, cuPrice = 0n }) {
  const digest = spendDigest(program, from.address, recipient, next.address, amount);
  const sig = W.signOnce(from, digest);
  const ixs = cuPrice > 0n ? [ix.cuPrice(cuPrice)] : [];
  ixs.push(vix.spend(program, from.address, recipient, next.address, amount, sig));
  const out = signAll(compileMessage(payer, ixs, blockhash), { [payer]: payerPriv });
  if (out.tx.length > 1232) throw new Error('transaction too large');
  return { ...out, digest, intent: { n: from.n, recipient, next: next.address, amount: amount.toString() } };
}

/** Walks vaults 0.. until the first that was never opened. */
export async function scan(rpc, master, program, max = 64) {
  const list = [];
  for (let start = 0; start < max; start += 8) {
    const vs = Array.from({ length: 8 }, (_, i) => vaultAt(master, start + i));
    const accts = await rpc.multi(vs.map((v) => v.address));
    for (let i = 0; i < vs.length; i++) {
      const p = parseVault(accts[i], program);
      list.push({ v: vs[i], ...p, raw: accts[i] });
      if (p.state === 'none' || p.state === 'foreign' || p.state === 'empty') {
        const current = list.find((x) => x.state === 'active') || null;
        const stray = list.filter((x) => x.state === 'spent' && x.lamports > 0n);
        return { list, current, firstUnused: list[list.length - 1], stray };
      }
    }
  }
  throw new Error('too many vaults');
}

/**
 * A spend of vault `addr` that was broadcast but failed or never landed
 * still published its one-time signature. Find it so the wallet can only
 * ever resend that exact spend, even after a restore on another device.
 */
export async function priorSpend(rpc, program, addr) {
  const sigs = await rpc.call('getSignaturesForAddress', [addr, { limit: 25, commitment: 'confirmed' }]).catch(() => []);
  for (const s of sigs) {
    const t = await rpc.call('getTransaction', [s.signature, { encoding: 'base64', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]).catch(() => null);
    if (!t) continue;
    const found = findSpendIn(base64.decode(t.transaction[0]), program, addr);
    if (found) return found;
  }
  return null;
}

export function findSpendIn(txBytes, program, addr) {
  const rd = (b, o) => { let n = 0, s = 0, x; do { x = b[o++]; n |= (x & 0x7f) << s; s += 7; } while (x & 0x80); return [n, o]; };
  let [ns, o] = rd(txBytes, 0); o += 64 * ns;
  const m = txBytes.subarray(o); let p = 0;
  if (m[0] & 0x80) p = 1; // v0
  p += 3;
  let nk; [nk, p] = rd(m, p);
  const keys = []; for (let i = 0; i < nk; i++) { keys.push(b58(m.subarray(p, p + 32))); p += 32; }
  p += 32;
  let ni; [ni, p] = rd(m, p);
  for (let i = 0; i < ni; i++) {
    const pi = m[p++]; let na; [na, p] = rd(m, p); const acc = Array.from(m.subarray(p, p + na)); p += na;
    let nd; [nd, p] = rd(m, p); const d = m.subarray(p, p + nd); p += nd;
    if (keys[pi] === program && d[0] === 1 && d.length === 1 + 8 + W.SIGNATURE_LEN && keys[acc[0]] === addr) {
      const amount = new DataView(d.buffer, d.byteOffset + 1, 8).getBigUint64(0, true);
      return { recipient: keys[acc[1]], next: keys[acc[2]], amount: amount.toString(), sig: bytesToHex(d.subarray(9)) };
    }
  }
  return null;
}
