// Solana: addresses, a legacy-message compiler, SOL + SPL token transfers, JSON-RPC.
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base58, base64 } from '@scure/base';
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';

export const SOL = { sym: 'SOL', decimals: 9, fee: 5000n, rentMin: 890880n };
export const PROGRAM = {
  system: '11111111111111111111111111111111',
  token: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  token2022: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  ata: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  budget: 'ComputeBudget111111111111111111111111111111',
};
export const solAddress = (priv) => base58.encode(ed25519.getPublicKey(priv));
export function validSolAddress(a) {
  try { return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a) && base58.decode(a).length === 32; } catch { return false; }
}
export function onCurve(bytes) { try { ed25519.Point.fromBytes(bytes); return true; } catch { return false; } }

const shortvec = (n) => { const out = []; do { let b = n & 0x7f; n >>= 7; if (n) b |= 0x80; out.push(b); } while (n); return Uint8Array.from(out); };
const u64le = (v) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), true); return b; };
const u32le = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); return b; };

// ---------- program-derived addresses ----------
export function findPda(seeds, programId) {
  const pid = base58.decode(programId);
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(concatBytes(...seeds, Uint8Array.of(bump), pid, utf8ToBytes('ProgramDerivedAddress')));
    if (!onCurve(h)) return base58.encode(h);
  }
  throw new Error('no pda');
}
export const ataOf = (owner, mint, tokenProgram = PROGRAM.token) => findPda([base58.decode(owner), base58.decode(tokenProgram), base58.decode(mint)], PROGRAM.ata);

// ---------- instructions ----------
const key = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });
export const ix = {
  transfer: (from, to, lamports) => ({ programId: PROGRAM.system, keys: [key(from, true, true), key(to, false, true)], data: concatBytes(u32le(2), u64le(lamports)) }),
  createAtaIdempotent: (payer, ata, owner, mint, tokenProgram) => ({ programId: PROGRAM.ata,
    keys: [key(payer, true, true), key(ata, false, true), key(owner, false, false), key(mint, false, false), key(PROGRAM.system, false, false), key(tokenProgram, false, false)], data: Uint8Array.of(1) }),
  transferChecked: (src, mint, dst, owner, amount, decimals, tokenProgram) => ({ programId: tokenProgram,
    keys: [key(src, false, true), key(mint, false, false), key(dst, false, true), key(owner, true, false)], data: concatBytes(Uint8Array.of(12), u64le(amount), Uint8Array.of(decimals)) }),
  cuLimit: (units) => ({ programId: PROGRAM.budget, keys: [], data: concatBytes(Uint8Array.of(2), u32le(units)) }),
  cuPrice: (microLamports) => ({ programId: PROGRAM.budget, keys: [], data: concatBytes(Uint8Array.of(3), u64le(microLamports)) }),
};

// ---------- legacy message ----------
export function compileMessage(feePayer, instructions, blockhash) {
  const metas = new Map([[feePayer, { s: true, w: true }]]);
  const add = (k, s, w) => { const m = metas.get(k); if (m) { m.s ||= s; m.w ||= w; } else metas.set(k, { s, w }); };
  for (const i of instructions) { for (const k of i.keys) add(k.pubkey, k.isSigner, k.isWritable); add(i.programId, false, false); }
  const all = [...metas.entries()];
  const group = (s, w) => all.filter(([k, m]) => m.s === s && m.w === w && k !== feePayer).map(([k]) => k);
  const order = [feePayer, ...group(true, true), ...group(true, false), ...group(false, true), ...group(false, false)];
  const idx = new Map(order.map((k, i) => [k, i]));
  const nSigned = 1 + group(true, true).length + group(true, false).length;
  const header = Uint8Array.of(nSigned, group(true, false).length, group(false, false).length);
  const ixBytes = instructions.map((i) => concatBytes(Uint8Array.of(idx.get(i.programId)), shortvec(i.keys.length), Uint8Array.from(i.keys.map((k) => idx.get(k.pubkey))), shortvec(i.data.length), i.data));
  return { bytes: concatBytes(header, shortvec(order.length), ...order.map((k) => base58.decode(k)), base58.decode(blockhash), shortvec(instructions.length), ...ixBytes), signers: order.slice(0, nSigned) };
}
export function signMessage(priv, msg) {
  if (msg.signers.length !== 1 || msg.signers[0] !== solAddress(priv)) throw new Error('only single-signer messages');
  const sig = ed25519.sign(msg.bytes, priv);
  return { tx: concatBytes(shortvec(1), sig, msg.bytes), signature: base58.encode(sig) };
}
// kept for the plain SOL path and its tests
export const transferMessage = (fromB58, toB58, lamports, bh) => { if (fromB58 === toB58) throw new Error('same address'); return compileMessage(fromB58, [ix.transfer(fromB58, toB58, lamports)], bh).bytes; };
export const signTransfer = (priv, toB58, lamports, bh) => signMessage(priv, compileMessage(solAddress(priv), [ix.transfer(solAddress(priv), toB58, lamports)], bh));

// The instructions for a send. SPL sends create the recipient's token account when it is missing.
export function sendInstructions(from, asset, to, amount) {
  if (asset.kind === 'native') return [ix.transfer(from, to, amount)];
  const prog = asset.program || PROGRAM.token;
  const src = ataOf(from, asset.mint, prog), dst = ataOf(to, asset.mint, prog);
  return [ix.createAtaIdempotent(from, dst, to, asset.mint, prog), ix.transferChecked(src, asset.mint, dst, from, amount, asset.decimals, prog)];
}

export function solRpc(url, fetchFn = (...a) => fetch(...a)) {
  let id = 0;
  const call = async (method, params = []) => {
    const r = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    if (!r.ok) throw new Error(`rpc ${r.status}`);
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || 'rpc error');
    return j.result;
  };
  return {
    call,
    balance: async (addr) => BigInt((await call('getBalance', [addr, { commitment: 'confirmed' }])).value),
    blockhash: async () => (await call('getLatestBlockhash', [{ commitment: 'confirmed' }])).value.blockhash,
    send: (tx) => call('sendTransaction', [base64.encode(tx), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 5 }]),
    simulate: async (tx) => (await call('simulateTransaction', [base64.encode(tx), { encoding: 'base64', sigVerify: false, commitment: 'confirmed' }])).value,
    status: async (sig) => (await call('getSignatureStatuses', [[sig]])).value[0],
    airdrop: (addr, lamports) => call('requestAirdrop', [addr, Number(lamports)]),
    genesis: () => call('getGenesisHash'),
    accountOwner: async (addr) => (await call('getAccountInfo', [addr, { encoding: 'base64', commitment: 'confirmed' }])).value?.owner ?? null,
    priorityFee: async () => {
      const r = await call('getRecentPrioritizationFees', []).catch(() => []);
      const v = r.map((x) => x.prioritizationFee).filter((x) => x > 0).sort((a, b) => a - b);
      return BigInt(Math.min(v.length ? v[Math.floor(v.length * 0.6)] : 0, 2_000_000)); // micro-lamports per CU, capped
    },
    tokens: async (owner) => {
      const out = [];
      for (const programId of [PROGRAM.token, PROGRAM.token2022]) {
        const r = await call('getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
        for (const a of r.value) {
          const info = a.account.data.parsed.info;
          out.push({ mint: info.mint, program: programId, decimals: info.tokenAmount.decimals, balance: BigInt(info.tokenAmount.amount), account: a.pubkey });
        }
      }
      return out;
    },
  };
}
