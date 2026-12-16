// Void vault v2 client (program/src/lib.rs).
// One vault per wallet at a fixed address. SOL sits in the vault itself,
// tokens in token accounts the vault owns. Every action is signed once by the
// current one-time key (key #seq from the recovery phrase), and names key
// #seq+1 as the next. An optional recovery code holds a second key chain that
// can cancel everything and hand the vault to a new phrase.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha512, sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, utf8ToBytes, bytesToHex } from '@noble/hashes/utils.js';
import { base58, base64 } from '@scure/base';
import * as W from './wots.js';
import { PROGRAM, compileMessage, ix, onCurve, ataOf, readShortvec } from './sol.js';
export { vaultMaster } from './wots.js';

export const VAULT_LEN = 694;
export const VK = W.PUBLIC_KEY_LEN, SIG = W.SIGNATURE_LEN;
export const MAX_LIMITS = 4, MAX_PENDING = 4, DAY = 86400;
export const FEE_RESERVE = 10_000_000n; // keep 0.01 SOL outside for fees
export const SOL_MINT = PROGRAM.system;  // 32 zero bytes: "SOL" in limits
const ZERO = new Uint8Array(32);
const OFF = { BUMP: 1, ID: 2, VK: 34, SEQ: 75, HAS_REC: 83, RVK: 84, RSEQ: 125, DELAY: 133, NLIM: 141, LIMITS: 142, PENDING: 366 };
export const ERR = {
  1: 'signature rejected', 4: 'not enough in the vault', 5: 'wrong vault address', 7: 'over today\'s instant amount',
  8: 'four payouts already waiting', 9: 'still time-locked', 10: 'wrong destination', 11: 'this vault has no recovery code',
  12: 'not a vault token account', 13: 'that request is gone', 14: 'bad vault settings',
};

const u64le = (v) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), true); return b; };
const i64le = (v) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, BigInt(v), true); return b; };
const dv = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const k = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });
const b58 = (b) => base58.encode(b);
const d58 = (s) => base58.decode(s);
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// ---------- keys ----------
export const mainKey = (master, seq) => W.vaultKey(master, Number(seq));
export const recoveryMaster = (seed) => hmac(sha512, utf8ToBytes('void-vault-recovery'), seed);
export const recoveryKey = (rmaster, rseq) => W.vaultKey(rmaster, Number(rseq));

// ---------- settings and address ----------
/** limits: [{ mint: base58 (SOL_MINT for SOL), daily: bigint }] */
export function settingsBytes({ rvk = null, delay = DAY, limits = [] }) {
  if (limits.length > MAX_LIMITS) throw new Error('at most 4 instant limits');
  return concatBytes(Uint8Array.of(rvk ? 1 : 0), rvk || new Uint8Array(VK), i64le(delay), Uint8Array.of(limits.length),
    ...limits.map((l) => concatBytes(d58(l.mint), u64le(l.daily))));
}
export const vaultId = (vk0, settings) => keccak_256(concatBytes(utf8ToBytes('void-vault/v2/id'), vk0, settings));
export function vaultAddress(program, vk0, settings) {
  const id = vaultId(vk0, settings), pid = d58(program);
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(concatBytes(utf8ToBytes('vault'), id, Uint8Array.of(bump), pid, utf8ToBytes('ProgramDerivedAddress')));
    if (!onCurve(h)) return { address: b58(h), bump, id };
  }
  throw new Error('no vault address');
}

// ---------- parsing ----------
export function parseVault(acct, program) {
  if (!acct) return { state: 'none', lamports: 0n };
  const d = acct.data;
  if (acct.owner !== program || d.length !== VAULT_LEN || d[0] !== 2) return { state: 'foreign', lamports: acct.lamports };
  const v = dv(d);
  const limits = [];
  for (let i = 0; i < d[OFF.NLIM]; i++) {
    const o = OFF.LIMITS + i * 56;
    limits.push({ mint: b58(d.subarray(o, o + 32)), daily: v.getBigUint64(o + 32, true), spent: v.getBigUint64(o + 40, true), window: Number(v.getBigInt64(o + 48, true)) });
  }
  const pending = [];
  for (let i = 0; i < MAX_PENDING; i++) {
    const o = OFF.PENDING + i * 82;
    if (d[o] !== 1) continue;
    pending.push({ slot: i, token: d[o + 1] === 1, dest: b58(d.subarray(o + 2, o + 34)), src: b58(d.subarray(o + 34, o + 66)),
      amount: v.getBigUint64(o + 66, true), ready: Number(v.getBigInt64(o + 74, true)) });
  }
  return {
    state: 'active', lamports: acct.lamports, bump: d[OFF.BUMP], id: d.slice(OFF.ID, OFF.ID + 32),
    vk: d.slice(OFF.VK, OFF.VK + VK), seq: v.getBigUint64(OFF.SEQ, true),
    hasRecovery: d[OFF.HAS_REC] === 1, rvk: d.slice(OFF.RVK, OFF.RVK + VK), rseq: v.getBigUint64(OFF.RSEQ, true),
    delay: Number(v.getBigInt64(OFF.DELAY, true)), limits, pending,
  };
}
/** What is left of today's instant amount for a mint, at unix time `now`. */
export function instantLeft(p, mint, now) {
  const l = p.limits.find((x) => x.mint === mint);
  if (!l) return 0n;
  return now - l.window >= DAY ? l.daily : (l.daily > l.spent ? l.daily - l.spent : 0n);
}
/** Does this phrase still control the vault? */
export const controls = (p, master) => p.state === 'active' && eq(mainKey(master, p.seq).vk, p.vk);
export const recoveryControls = (p, rmaster) => p.state === 'active' && p.hasRecovery && eq(recoveryKey(rmaster, p.rseq).vk, p.rvk);

// ---------- digests ----------
export const spendDigest = (program, vault, seq, mode, dest, src, amount, next) =>
  keccak_256(concatBytes(utf8ToBytes('void-vault/v2/spend'), d58(program), d58(vault), u64le(seq), Uint8Array.of(mode), d58(dest), src, u64le(amount), next));
export const cancelDigest = (program, vault, seq, slot, next) =>
  keccak_256(concatBytes(utf8ToBytes('void-vault/v2/cancel'), d58(program), d58(vault), u64le(seq), Uint8Array.of(slot), next));
export const recoverDigest = (program, vault, rseq, action, newSeq, newVk, nextRvk) =>
  keccak_256(concatBytes(utf8ToBytes('void-vault/v2/recover'), d58(program), d58(vault), u64le(rseq), Uint8Array.of(action), u64le(newSeq), newVk, nextRvk));

// ---------- instructions ----------
const tokenKeys = (t) => (t ? [k(t.account, false, true), k(t.program, false, false)] : []);
export const vix = {
  create: (program, payer, vault, vk0, bump, settings) => ({ programId: program,
    keys: [k(payer, true, true), k(vault, false, true), k(PROGRAM.system, false, false)], data: concatBytes(Uint8Array.of(0), vk0, Uint8Array.of(bump), settings) }),
  spend: (program, vault, dest, mode, amount, next, sig, token) => ({ programId: program,
    keys: [k(vault, false, true), k(dest, false, true), ...tokenKeys(token)], data: concatBytes(Uint8Array.of(1, mode), u64le(amount), next, sig) }),
  // tokens pay out here with TransferChecked: needs the mint (works for transfer-fee tokens)
  execute: (program, vault, dest, slot, token) => ({ programId: program,
    keys: [k(vault, false, true), k(dest, false, true), ...(token ? [k(token.account, false, true), k(token.mint, false, false), k(token.program, false, false)] : [])], data: Uint8Array.of(2, slot) }),
  cancel: (program, vault, slot, next, sig) => ({ programId: program, keys: [k(vault, false, true)], data: concatBytes(Uint8Array.of(3, slot), next, sig) }),
  recover: (program, vault, action, newSeq, newVk, nextRvk, sig) => ({ programId: program, keys: [k(vault, false, true)], data: concatBytes(Uint8Array.of(4, action), u64le(newSeq), newVk, nextRvk, sig) }),
};

/** A token held by the vault: its account (the vault's ATA) and token program. */
export const vaultToken = (vault, mint, program = PROGRAM.token) => ({ account: ataOf(vault, mint, program), program, mint });

/** Sign a compiled message with every key it needs. privs: address -> 32-byte seed. */
export function signAll(msg, privs) {
  const sigs = msg.signers.map((a) => { const p = privs[a]; if (!p) throw new Error('missing signer ' + a); return ed25519.sign(msg.bytes, p); });
  const tx = concatBytes(Uint8Array.of(sigs.length), ...sigs, msg.bytes);
  if (tx.length > 1232) throw new Error('transaction too large');
  return { tx, signature: b58(sigs[0]) };
}
const build = (payer, payerPriv, ixs, blockhash) => signAll(compileMessage(payer, ixs, blockhash), { [payer]: payerPriv });

// ---------- transactions ----------
/** Create the vault. Returns its address too. `deposit` lamports go in at once. */
export function createTx({ payer, payerPriv, program, master, rvk = null, delay = DAY, limits = [], blockhash, deposit = 0n, extra = [] }) {
  const vk0 = mainKey(master, 0).vk;
  const settings = settingsBytes({ rvk, delay, limits });
  const { address, bump } = vaultAddress(program, vk0, settings);
  const ixs = [vix.create(program, payer, address, vk0, bump, settings)];
  if (deposit > 0n) ixs.push(ix.transfer(payer, address, deposit));
  ixs.push(...extra);
  return { ...build(payer, payerPriv, ixs, blockhash), address };
}

/**
 * Message the current key would sign. kind: 'spend' {mode, dest, src, amount} |
 * 'cancel' {slot}. Used both to sign and to check a prior broadcast.
 */
export function mainDigest(program, vault, seq, m, next) {
  return m.kind === 'cancel' ? cancelDigest(program, vault, seq, m.slot, next)
    : spendDigest(program, vault, seq, m.mode, m.dest, m.src ? d58(m.src) : ZERO, m.amount, next);
}

/** Sign one message with key #seq. Never call twice for the same seq with a different message. */
export function signMain(master, program, vault, seq, m) {
  const next = mainKey(master, BigInt(seq) + 1n).vk;
  const digest = mainDigest(program, vault, seq, m, next);
  return { next, sig: W.signOnce(mainKey(master, seq), digest), digest };
}

/**
 * mode 0 = instant, 1 = time-locked request. token: vaultToken(...) or null. dest: wallet (SOL) or token account.
 * SOL pays out in this transaction. Tokens are recorded as a payout (ready now
 * for instant) and paid by executeTx: see readySlot.
 */
export function spendTx({ payer, payerPriv, program, vault, master, seq, mode, dest, amount, token = null, blockhash, cuPrice = 0n, pre = [] }) {
  const m = { kind: 'spend', mode, dest, src: token ? token.account : null, amount: BigInt(amount) };
  const { next, sig } = signMain(master, program, vault, seq, m);
  const ixs = [...pre];
  if (cuPrice > 0n && !token) ixs.push(ix.cuPrice(cuPrice)); // no room for it with a token
  ixs.push(vix.spend(program, vault, dest, mode, m.amount, next, sig, token));
  return { ...build(payer, payerPriv, ixs, blockhash), intent: { seq: String(seq), ...m, amount: m.amount.toString() } };
}
export function cancelTx({ payer, payerPriv, program, vault, master, seq, slot, blockhash }) {
  const { next, sig } = signMain(master, program, vault, seq, { kind: 'cancel', slot });
  return { ...build(payer, payerPriv, [vix.cancel(program, vault, slot, next, sig)], blockhash), intent: { seq: String(seq), kind: 'cancel', slot } };
}
/** The payout slot a token spend just filled: same dest, source and amount, ready by `now`. */
export const readySlot = (p, m, now) => p.pending.find((x) => x.dest === m.dest && x.src === m.src && x.amount === BigInt(m.amount) && x.ready <= now)?.slot ?? null;
export function executeTx({ payer, payerPriv, program, vault, dest, slot, token = null, blockhash }) {
  return build(payer, payerPriv, [vix.execute(program, vault, dest, slot, token)], blockhash);
}
/** action 0: cancel every request. 1: also hand the vault to `newMaster` (a new phrase). */
// newSeq: the counter the new key starts at (a move only). It's in the signed
// message, so keep it with the pending recovery and reuse it on any retry.
export function recoverTx({ payer, payerPriv, program, vault, rmaster, rseq, action, newMaster = null, newSeq = 0n, blockhash }) {
  const ns = action === 1 ? BigInt(newSeq) : 0n;
  const newVk = action === 1 ? mainKey(newMaster, ns).vk : new Uint8Array(VK);
  const nextRvk = recoveryKey(rmaster, BigInt(rseq) + 1n).vk;
  const digest = recoverDigest(program, vault, rseq, action, ns, newVk, nextRvk);
  const sig = W.signOnce(recoveryKey(rmaster, rseq), digest);
  return { ...build(payer, payerPriv, [vix.recover(program, vault, action, ns, newVk, nextRvk, sig)], blockhash), intent: { rseq: String(rseq), action, newSeq: String(ns) } };
}

// ---------- reading our own instructions back from transactions ----------
/** Every instruction of `program` in a wire transaction: { keys, data }. Legacy messages only (ours). */
export function programIxs(txBytes, program) {
  let [ns, o] = readShortvec(txBytes, 0); o += 64 * ns;
  const m = txBytes.subarray(o); let p = m[0] & 0x80 ? 1 : 0;
  p += 3;
  let nk; [nk, p] = readShortvec(m, p);
  const keys = []; for (let i = 0; i < nk; i++) { keys.push(b58(m.subarray(p, p + 32))); p += 32; }
  p += 32;
  let ni; [ni, p] = readShortvec(m, p);
  const out = [];
  for (let i = 0; i < ni; i++) {
    const pi = m[p++]; let na; [na, p] = readShortvec(m, p); const acc = Array.from(m.subarray(p, p + na)).map((x) => keys[x]); p += na;
    let nd; [nd, p] = readShortvec(m, p); const data = m.slice(p, p + nd); p += nd;
    if (keys[pi] === program) out.push({ keys: acc, data });
  }
  return { payer: keys[0], ixs: out };
}

/** Decode a main-key instruction (spend or cancel) into its message, next key and signature. */
export function decodeMain(i) {
  const d = i.data;
  if (d[0] === 1 && d.length === 2 + 8 + VK + SIG) {
    return { vault: i.keys[0], m: { kind: 'spend', mode: d[1], dest: i.keys[1], src: i.keys.length >= 4 ? i.keys[2] : null, amount: dv(d).getBigUint64(2, true) },
      next: d.slice(10, 10 + VK), sig: d.slice(10 + VK) };
  }
  if (d[0] === 3 && d.length === 2 + VK + SIG) return { vault: i.keys[0], m: { kind: 'cancel', slot: d[1] }, next: d.slice(2, 2 + VK), sig: d.slice(2 + VK) };
  return null;
}

/**
 * Key #seq may already have signed a message that never landed (failed or
 * dropped). Its signature is public, so only that exact message may be sent
 * again. Looks through the vault's recent transactions for one.
 */
export async function priorMessage(rpc, program, vault, vk, seq) {
  const sigs = await rpc.call('getSignaturesForAddress', [vault, { limit: 30, commitment: 'confirmed' }]).catch(() => []);
  for (const s of sigs) {
    if (!s.err) continue; // landed ones moved seq on
    const t = await rpc.call('getTransaction', [s.signature, { encoding: 'base64', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]).catch(() => null);
    if (!t) continue;
    const found = findPriorIn(base64.decode(t.transaction[0]), program, vault, vk, seq);
    if (found) return found;
  }
  return null;
}
export function findPriorIn(txBytes, program, vault, vk, seq) {
  for (const i of programIxs(txBytes, program).ixs) {
    const x = decodeMain(i);
    if (!x || x.vault !== vault) continue;
    if (W.verify(vk, mainDigest(program, vault, seq, x.m, x.next), x.sig)) return x.m;
  }
  return null;
}
export const sameMessage = (a, b) => a.kind === b.kind && (a.kind === 'cancel' ? a.slot === b.slot
  : a.mode === b.mode && a.dest === b.dest && (a.src || null) === (b.src || null) && BigInt(a.amount) === BigInt(b.amount));

/** After a restore: find vaults this wallet created or took over, from its own history. */
export async function findVaults(rpc, program, owner, master, max = 300) {
  const seen = new Set(); let before;
  for (let n = 0; n < max;) {
    const page = await rpc.call('getSignaturesForAddress', [owner, { limit: 100, before, commitment: 'confirmed' }]).catch(() => []);
    if (!page.length) break;
    for (const s of page) {
      n++;
      if (s.err) continue;
      const t = await rpc.call('getTransaction', [s.signature, { encoding: 'base64', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]).catch(() => null);
      if (!t) continue;
      for (const i of programIxs(base64.decode(t.transaction[0]), program).ixs) {
        if (i.data[0] === 0) seen.add(i.keys[1]); else if (i.data[0] === 4) seen.add(i.keys[0]);
      }
    }
    before = page[page.length - 1].signature;
    if (page.length < 100) break;
  }
  if (!seen.size) return [];
  const list = [...seen];
  const accts = await rpc.multi(list);
  return list.map((a, i) => ({ address: a, ...parseVault(accts[i], program) })).filter((p) => controls(p, master));
}

export const hex = bytesToHex;
