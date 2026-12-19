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
  burnChecked: (account, mint, owner, amount, decimals, tokenProgram) => ({ programId: tokenProgram,
    keys: [key(account, false, true), key(mint, false, true), key(owner, true, false)], data: concatBytes(Uint8Array.of(15), u64le(amount), Uint8Array.of(decimals)) }),
  closeAccount: (account, dest, owner, tokenProgram) => ({ programId: tokenProgram, keys: [key(account, false, true), key(dest, false, true), key(owner, true, false)], data: Uint8Array.of(9) }),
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

// SOL sent here is gone: no key exists for this address.
export const INCINERATOR = '1nc1nerator11111111111111111111111111111111';
// Burns tokens with the token program (supply goes down). With close, the empty
// token account is closed too and its rent comes back to the owner.
export function burnInstructions(owner, asset, amount, close) {
  const prog = asset.program || PROGRAM.token, acct = ataOf(owner, asset.mint, prog);
  return [ix.burnChecked(acct, asset.mint, owner, amount, asset.decimals, prog), ...(close ? [ix.closeAccount(acct, owner, owner, prog)] : [])];
}

// ---------- wire transactions from websites (legacy and v0) ----------
export function readShortvec(b, o) { let n = 0, s = 0, x; do { x = b[o++]; n |= (x & 0x7f) << s; s += 7; } while (x & 0x80); return [n, o]; }
export function parseTx(bytes) {
  let [nSig, o] = readShortvec(bytes, 0);
  const sigOff = o, msgOff = o + 64 * nSig;
  if (nSig < 1 || nSig > 32 || msgOff >= bytes.length) throw new Error('not a solana transaction');
  const msg = bytes.slice(msgOff);
  let p = 0; const versioned = (msg[0] & 0x80) !== 0;
  const version = versioned ? msg[p++] & 0x7f : 'legacy';
  if (versioned && version !== 0) throw new Error('unsupported transaction version ' + version);
  const header = { required: msg[p], roSigned: msg[p + 1], roUnsigned: msg[p + 2] }; p += 3;
  if (header.required !== nSig) throw new Error('signature count does not match');
  let nk; [nk, p] = readShortvec(msg, p);
  const keys = []; for (let i = 0; i < nk; i++, p += 32) keys.push(base58.encode(msg.slice(p, p + 32)));
  const blockhash = base58.encode(msg.slice(p, p + 32)); p += 32;
  let ni; [ni, p] = readShortvec(msg, p);
  const ixs = [];
  for (let i = 0; i < ni; i++) {
    const prog = msg[p++]; let na; [na, p] = readShortvec(msg, p);
    const acc = Array.from(msg.slice(p, p + na)); p += na;
    let nd; [nd, p] = readShortvec(msg, p);
    ixs.push({ programIndex: prog, program: keys[prog] ?? null, accounts: acc.map((k) => keys[k] ?? null), data: msg.slice(p, p + nd) }); p += nd;
  }
  const lookups = [];
  if (versioned) {
    let nl; [nl, p] = readShortvec(msg, p);
    for (let i = 0; i < nl; i++) {
      const table = base58.encode(msg.slice(p, p + 32)); p += 32;
      let w; [w, p] = readShortvec(msg, p); const wIdx = Array.from(msg.slice(p, p + w)); p += w;
      let r; [r, p] = readShortvec(msg, p); const rIdx = Array.from(msg.slice(p, p + r)); p += r;
      lookups.push({ table, writable: w, readonly: r, wIdx, rIdx });
    }
  }
  if (p !== msg.length) throw new Error('transaction has trailing bytes');
  return { nSig, sigOff, msgOff, msg, version, header, keys, blockhash, ixs, lookups };
}
// Puts this wallet's signature in its slot. Other signers' slots are left as they are.
export function signWireTx(bytes, priv) {
  const t = parseTx(bytes), me = solAddress(priv), i = t.keys.indexOf(me);
  if (i < 0 || i >= t.header.required) throw new Error('this wallet is not a signer of the transaction');
  const sig = ed25519.sign(t.msg, priv), out = Uint8Array.from(bytes);
  out.set(sig, t.sigOff + 64 * i);
  return { tx: out, signature: sig, feePayer: t.keys[0] };
}
export const PROGRAM_NAMES = {
  [PROGRAM.system]: 'system', [PROGRAM.token]: 'token', [PROGRAM.token2022]: 'token-2022', [PROGRAM.ata]: 'token account', [PROGRAM.budget]: 'compute budget',
  MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr: 'memo', JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: 'jupiter',
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: 'orca', '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'raydium', CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: 'raydium clmm',
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: 'meteora', metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s: 'token metadata', Stake11111111111111111111111111111111111111: 'stake',
  ComputeBudget111111111111111111111111111111: 'compute budget', AddressLookupTab1e1111111111111111111111111: 'lookup table',
};
// Reads what a website's transaction asks for and flags the patterns wallet drainers use.
export function inspectTx(t, me) {
  const programs = [...new Set(t.ixs.map((i) => (i.program ? PROGRAM_NAMES[i.program] || i.program.slice(0, 4) + '…' : 'lookup')))];
  const block = [], warn = [];
  for (const i of t.ixs) {
    const d = i.data, mine = (k) => k === me;
    if (i.program === PROGRAM.system && d.length >= 4) {
      const n = new DataView(d.buffer, d.byteOffset).getUint32(0, true);
      if ((n === 1 || n === 10) && mine(i.accounts[0])) block.push('hands your account to a program (assign)');
    }
    if ((i.program === PROGRAM.token || i.program === PROGRAM.token2022) && d.length) {
      if (d[0] === 6 && mine(i.accounts[1])) block.push('gives away control of one of your token accounts');
      if ((d[0] === 4 || d[0] === 13) && mine(i.accounts[d[0] === 4 ? 2 : 3])) warn.push('lets someone else spend your tokens (approve)');
      if (d[0] === 9 && mine(i.accounts[2]) && i.accounts[1] !== me) warn.push('closes a token account and sends its rent elsewhere');
    }
  }
  if (t.keys[0] !== me) warn.push('someone else pays the fee');
  if (t.lookups.length) warn.push('uses lookup tables · some accounts not shown');
  return { programs, block: [...new Set(block)], warn: [...new Set(warn)] };
}
export const tokenAmountOf = (data) => (data && data.length >= 72 ? new DataView(data.buffer, data.byteOffset).getBigUint64(64, true) : 0n);

export const MULTI_MAX = 10;
// The addresses a lookup table holds: a 56-byte header, then 32 bytes each.
export function lookupAddresses(data) {
  if (!data || data.length < 56 || (data.length - 56) % 32) return null;
  const out = []; for (let p = 56; p < data.length; p += 32) out.push(base58.encode(data.slice(p, p + 32)));
  return out;
}
// Every account a parsed transaction touches, lookup-table ones included (tables = address → its data).
// null when a table is missing or too short: then nobody can say which accounts it pulls in.
export function txAccounts(t, tables) {
  const all = [...t.keys];
  for (const l of t.lookups) {
    const list = lookupAddresses(tables.get(l.table));
    if (!list) return null;
    for (const i of [...l.wIdx, ...l.rIdx]) { if (list[i] == null) return null; all.push(list[i]); }
  }
  return all;
}
export function solRpc(url, fetchFn = (...a) => fetch(...a)) {
  let id = 0;
  const call = async (method, params = []) => {
    const r = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    if (!r.ok) throw Object.assign(new Error(`rpc ${r.status}`), { status: r.status });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || 'rpc error');
    return j.result;
  };
  // getMultipleAccounts in groups of 10: free nodes (PublicNode) refuse more than 10 accounts per request.
  // A few groups at a time, so a long list doesn't trip the node's rate limit either.
  const many = async (addrs) => {
    const parts = []; for (let i = 0; i < addrs.length; i += MULTI_MAX) parts.push(addrs.slice(i, i + MULTI_MAX));
    const out = [];
    for (let i = 0; i < parts.length; i += 4) {
      const got = await Promise.all(parts.slice(i, i + 4).map((p) => call('getMultipleAccounts', [p, { encoding: 'base64', commitment: 'confirmed' }]).then((r) => r.value)));
      out.push(...got.flat());
    }
    return out;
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
    // lamports + raw data for several accounts (null when missing)
    multi: async (addrs) => (await many(addrs)).map((a) => (a ? { lamports: BigInt(a.lamports), data: base64.decode(a.data[0]), owner: a.owner } : null)),
    // simulates a website's transaction and returns the listed accounts as they would be afterwards
    simulateWith: async (tx, addrs) => {
      const v = (await call('simulateTransaction', [base64.encode(tx), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed', accounts: { encoding: 'base64', addresses: addrs } }])).value;
      return { ...v, after: (v.accounts || []).map((a) => (a ? { lamports: BigInt(a.lamports), data: base64.decode(a.data[0]), owner: a.owner } : null)) };
    },
    accountOwner: async (addr) => (await call('getAccountInfo', [addr, { encoding: 'base64', commitment: 'confirmed' }])).value?.owner ?? null,
    priorityFee: async () => {
      const r = await call('getRecentPrioritizationFees', []).catch(() => []);
      const v = r.map((x) => x.prioritizationFee).filter((x) => x > 0).sort((a, b) => a - b);
      return BigInt(Math.min(v.length ? v[Math.floor(v.length * 0.6)] : 0, 2_000_000)); // micro-lamports per CU, capped
    },
    // every token account the owner has. Free public nodes refuse this indexed call, so when `mints`
    // ([{ mint, decimals }]) is given, it falls back to reading the owner's token accounts for those mints directly.
    tokens: async (owner, mints = []) => {
      try {
        const out = [];
        for (const programId of [PROGRAM.token, PROGRAM.token2022]) {
          const r = await call('getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
          for (const a of r.value) {
            const info = a.account.data.parsed.info;
            out.push({ mint: info.mint, program: programId, decimals: info.tokenAmount.decimals, balance: BigInt(info.tokenAmount.amount), account: a.pubkey, frozen: info.state === 'frozen' });
          }
        }
        return out;
      } catch (e) {
        if (!mints.length) throw e;
        return Object.assign(await byAccount(), { partial: true }); // a free node: only the tokens we knew to ask for
      }
      async function byAccount() {
        const want = [...new Map(mints.map((m) => [m.mint, m])).values()].flatMap((m) => [PROGRAM.token, PROGRAM.token2022].map((program) => ({ ...m, program, account: ataOf(owner, m.mint, program) })));
        const got = await many(want.map((w) => w.account));
        return want.flatMap((w, i) => {
          const a = got[i];
          if (!a || a.owner !== w.program) return [];
          const d = base64.decode(a.data[0]);
          if (d.length < 165 || base58.encode(d.subarray(0, 32)) !== w.mint || base58.encode(d.subarray(32, 64)) !== owner) return [];
          const balance = new DataView(d.buffer, d.byteOffset + 64, 8).getBigUint64(0, true);
          return [{ mint: w.mint, program: w.program, decimals: w.decimals, balance, account: w.account, frozen: d[108] === 2 }];
        });
      }
    },
    // Tokens that reached `owner` in its recent transactions (newer than `until`): every swap it signed, and the first
    // time any token arrived (making its token account names the owner). How a free node finds tokens it won't list.
    // the newest transactions that touched an address (failed ones left out), and one transaction in full
    history: async (addr, until = null, limit = 25) => (await call('getSignaturesForAddress', [addr, { limit, commitment: 'confirmed', ...(until ? { until } : {}) }])).filter((s) => !s.err),
    tx: async (sig) => {
      for (const v of [1, 0]) { try { return await call('getTransaction', [sig, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: v }]); } catch { /* older format */ } }
      return null;
    },
    recentMints: async (owner, until = null, limit = 25) => {
      const sigs = (await call('getSignaturesForAddress', [owner, { limit, commitment: 'confirmed', ...(until ? { until } : {}) }])).filter((s) => !s.err);
      const seen = new Map();
      const one = async (sig) => {
        let t;
        for (const v of [1, 0]) { // newest transaction format first; older nodes only know version 0
          try { t = await call('getTransaction', [sig, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: v }]); break; } catch { /* try the older format */ }
        }
        for (const b of t?.meta?.postTokenBalances || []) if (b.owner === owner && !seen.has(b.mint)) seen.set(b.mint, { mint: b.mint, decimals: b.uiTokenAmount?.decimals });
      };
      for (let i = 0; i < sigs.length; i += 5) await Promise.all(sigs.slice(i, i + 5).map((s) => one(s.signature)));
      return { mints: [...seen.values()].filter((m) => m.decimals >= 0), newest: sigs[0]?.signature || until };
    },
  };
}
