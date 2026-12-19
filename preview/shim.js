// Preview build only: runs the real popup inside a web page with pretend
// networks. Nothing leaves the page. Keys and balances live in memory and are
// gone on reload. The vault program is emulated in JS: it keeps the real
// account layout and rules, but does NOT check the one-time signatures.
import { base58, base64, hex } from '@scure/base';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { sha256 } from '@noble/hashes/sha2.js';
import * as btc from '@scure/btc-signer';
import * as S from '../src/sol.js';
import * as QV from '../src/vault.js';
import * as PY from '../src/pyth.js';
import * as CL from '../src/chainlink.js';
import * as E from '../src/eth.js';

const now = () => Math.floor(Date.now() / 1000);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const PREVIEW_PROGRAM = base58.encode(sha256(new TextEncoder().encode('void-vault-preview-program')));

// ---------- chrome.* stand-ins ----------
const mem = (seed = {}) => {
  const m = new Map(Object.entries(seed));
  return {
    get: async (k) => (k == null ? Object.fromEntries(m) : Object.fromEntries([].concat(k).filter((x) => m.has(x)).map((x) => [x, structuredClone(m.get(x))]))),
    set: async (o) => { for (const [k, v] of Object.entries(o)) m.set(k, structuredClone(v)); },
    remove: async (k) => { for (const x of [].concat(k)) m.delete(x); },
  };
};
globalThis.VOID_PREVIEW = true;
globalThis.chrome = {
  storage: { local: mem({ seenWhy: 1, settings: { vaultProgram: { test: PREVIEW_PROGRAM, main: PREVIEW_PROGRAM } } }), session: mem() },
  runtime: { sendMessage: async () => null, id: 'preview' },
  permissions: { request: async () => true },
};
for (const k of ['localStorage', 'sessionStorage']) {
  try { void globalThis[k]; } catch { Object.defineProperty(globalThis, k, { value: { getItem: () => null, setItem() {}, removeItem() {} } }); }
}

// ---------- Solana ----------
const SYS = '11111111111111111111111111111111';
const TOKEN = S.PROGRAM.token, TOKEN22 = S.PROGRAM.token2022;
const ATA_PROG = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111';
const rent = (n) => 890880n + BigInt(n) * 6960n;
const USDC_TEST = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
const PYTH_USD = { solana: 142, ethereum: 3150, bitcoin: 97000, 'usd-coin': 1, tether: 1, 'jupiter-exchange-solana': 0.62 };

function pythData(feedHex, usd) {
  const d = new Uint8Array(134), v = new DataView(d.buffer), price = BigInt(Math.round(usd * 1e8)), t = BigInt(now());
  d[40] = 1; d.set(hex.decode(feedHex), 41);
  v.setBigInt64(73, price, true); v.setBigUint64(81, price / 1000n, true); v.setInt32(89, -8, true); v.setBigInt64(93, t, true); v.setBigInt64(101, t - 1n, true);
  return d;
}
const mintData = (decimals) => { const d = new Uint8Array(82); d[44] = decimals; d[45] = 1; return d; };
function tokenAcct(mint, owner, amount) {
  const d = new Uint8Array(165); d.set(base58.decode(mint), 0); d.set(base58.decode(owner), 32);
  new DataView(d.buffer).setBigUint64(64, amount, true); d[108] = 1; return d;
}
const tokAmt = (d) => new DataView(d.buffer, d.byteOffset).getBigUint64(64, true);
const setTokAmt = (d, a) => new DataView(d.buffer, d.byteOffset).setBigUint64(64, a, true);

function solWorld(net) {
  const accts = new Map(), txs = new Map(), byAddr = new Map();
  let granted = false;
  accts.set('1nc1nerator11111111111111111111111111111111', { lamports: 1_000_000_000n, data: new Uint8Array(0), owner: SYS });
  accts.set(PREVIEW_PROGRAM, { lamports: 1_141_440n, data: new Uint8Array(36), owner: LOADER, executable: true });
  if (net === 'test') accts.set(USDC_TEST, { lamports: rent(82), data: mintData(6), owner: TOKEN });
  for (const m of Object.keys({ EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 1 })) if (net === 'main') accts.set(m, { lamports: rent(82), data: mintData(6), owner: TOKEN });
  const get = (a) => accts.get(a) || null;
  const grant = (addr) => {
    if (granted) return; granted = true;
    accts.set(addr, { lamports: 2_500_000_000n, data: new Uint8Array(0), owner: SYS });
    const mint = net === 'test' ? USDC_TEST : 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    accts.set(S.ataOf(addr, mint), { lamports: rent(165), data: tokenAcct(mint, addr, 25_000_000n), owner: TOKEN });
    if (net === 'main') accts.set(addr, { lamports: 400_000_000n, data: new Uint8Array(0), owner: SYS });
  };
  const fail = (m) => { throw new Error(m); };
  const clone = () => new Map([...accts].map(([k, v]) => [k, { ...v, data: v.data.slice() }]));

  // runs a parsed transaction against a copy of the accounts; returns the copy
  function run(t) {
    const A = clone();
    const acc = (a) => A.get(a) || null;
    const lam = (a, d) => { const x = A.get(a) || { lamports: 0n, data: new Uint8Array(0), owner: SYS }; x.lamports += d; if (x.lamports < 0n) fail('insufficient lamports'); A.set(a, x); };
    lam(t.keys[0], -5000n * BigInt(t.nSig));
    for (const ix of t.ixs) {
      const d = ix.data, v = new DataView(d.buffer, d.byteOffset, d.byteLength);
      if (ix.program === 'ComputeBudget111111111111111111111111111111' || ix.program?.startsWith('Memo')) continue;
      if (ix.program === SYS) {
        const tag = v.getUint32(0, true);
        if (tag === 2) { const n = v.getBigUint64(4, true); lam(ix.accounts[0], -n); lam(ix.accounts[1], n); }
        else if (tag === 0) {
          const n = v.getBigUint64(4, true), space = Number(v.getBigUint64(12, true)), owner = base58.encode(d.slice(20, 52));
          if (acc(ix.accounts[1])?.data.length) fail('account in use');
          lam(ix.accounts[0], -n); A.set(ix.accounts[1], { lamports: (acc(ix.accounts[1])?.lamports || 0n) + n, data: new Uint8Array(space), owner });
        }
        continue;
      }
      if (ix.program === ATA_PROG) {
        const [payer, ata, owner, mint, , prog] = ix.accounts;
        if (acc(ata)) { if (d[0] === 1) continue; fail('account exists'); }
        lam(payer, -rent(165)); A.set(ata, { lamports: rent(165), data: tokenAcct(mint, owner, 0n), owner: prog || TOKEN });
        continue;
      }
      if (ix.program === TOKEN || ix.program === TOKEN22) {
        let src, dst, amt;
        if (d[0] === 15 || d[0] === 8) { // burn: tokens and supply go down
          const [acct, mint] = ix.accounts, s = acc(acct), m = acc(mint); amt = v.getBigUint64(1, true);
          if (!s || tokAmt(s.data) < amt) fail('insufficient token balance');
          setTokAmt(s.data, tokAmt(s.data) - amt);
          if (m) { const mv = new DataView(m.data.buffer, m.data.byteOffset); mv.setBigUint64(36, mv.getBigUint64(36, true) - (mv.getBigUint64(36, true) >= amt ? amt : mv.getBigUint64(36, true)), true); }
          continue;
        }
        if (d[0] === 9) { // close an empty account, rent to dest
          const [acct, dest] = ix.accounts, s = acc(acct);
          if (!s || tokAmt(s.data) !== 0n) fail('non-native account can only be closed if its balance is zero');
          lam(dest, s.lamports); A.delete(acct);
          continue;
        }
        if (d[0] === 3) { [src, dst] = ix.accounts; amt = v.getBigUint64(1, true); }
        else if (d[0] === 12) { [src, , dst] = ix.accounts; amt = v.getBigUint64(1, true); }
        else continue;
        const s = acc(src), t2 = acc(dst);
        if (!s || !t2) fail('token account missing');
        if (tokAmt(s.data) < amt) fail('insufficient token balance');
        setTokAmt(s.data, tokAmt(s.data) - amt); setTokAmt(t2.data, tokAmt(t2.data) + amt);
        continue;
      }
      if (ix.program === PREVIEW_PROGRAM) { vaultIx(A, ix, lam); continue; }
      fail('the preview does not run program ' + ix.program);
    }
    return A;
  }

  // ---- the vault program, emulated (same layout and rules, no signature check) ----
  const OFF = { BUMP: 1, ID: 2, VK: 34, SEQ: 75, HAS_REC: 83, RVK: 84, RSEQ: 125, DELAY: 133, NLIM: 141, LIMITS: 142, PENDING: 366 };
  const verr = (n) => fail(`custom program error: 0x${n.toString(16)}`);
  function vaultIx(A, ix, lam) {
    const d = ix.data, tag = d[0];
    if (tag === 0) {
      const [payer, vault] = ix.accounts, vk0 = d.slice(1, 42), bump = d[42], settings = d.slice(43);
      if (A.get(vault)?.data.length) verr(5);
      const x = new Uint8Array(QV.VAULT_LEN), v = new DataView(x.buffer);
      x[0] = 2; x[OFF.BUMP] = bump; x.set(QV.vaultId(vk0, settings), OFF.ID); x.set(vk0, OFF.VK);
      x[OFF.HAS_REC] = settings[0]; x.set(settings.slice(1, 42), OFF.RVK);
      x.set(settings.slice(42, 50), OFF.DELAY); const n = settings[50]; x[OFF.NLIM] = n;
      for (let i = 0; i < n; i++) { x.set(settings.slice(51 + i * 40, 51 + i * 40 + 40), OFF.LIMITS + i * 56); }
      void v;
      const need = rent(QV.VAULT_LEN), had = A.get(vault)?.lamports || 0n;
      if (had < need) lam(payer, -(need - had));
      A.set(vault, { lamports: had > need ? had : need, data: x, owner: PREVIEW_PROGRAM });
      return;
    }
    const vault = ix.accounts[0], va = A.get(vault);
    if (!va || va.owner !== PREVIEW_PROGRAM) verr(5);
    const x = va.data, v = new DataView(x.buffer, x.byteOffset);
    const bumpSeq = (next) => { v.setBigUint64(OFF.SEQ, v.getBigUint64(OFF.SEQ, true) + 1n, true); x.set(next, OFF.VK); };
    const slotAt = (i) => OFF.PENDING + i * 82;
    const limitFor = (mint) => { for (let i = 0; i < x[OFF.NLIM]; i++) { const o = OFF.LIMITS + i * 56; if (base58.encode(x.slice(o, o + 32)) === mint) return o; } return -1; };
    const useInstant = (mint, amount) => {
      const o = limitFor(mint); if (o < 0) verr(7);
      const daily = v.getBigUint64(o + 32, true); let spent = v.getBigUint64(o + 40, true); const win = Number(v.getBigInt64(o + 48, true));
      if (now() - win >= QV.DAY) { spent = 0n; v.setBigInt64(o + 48, BigInt(now()), true); }
      if (spent + amount > daily) verr(7);
      v.setBigUint64(o + 40, spent + amount, true);
    };
    const record = (token, dest, src, amount, ready) => {
      let i = 0; for (; i < QV.MAX_PENDING; i++) if (x[slotAt(i)] !== 1) break;
      if (i === QV.MAX_PENDING) verr(8);
      const o = slotAt(i); x[o] = 1; x[o + 1] = token ? 1 : 0; x.set(base58.decode(dest), o + 2); x.set(base58.decode(src), o + 34);
      v.setBigUint64(o + 66, amount, true); v.setBigInt64(o + 74, BigInt(ready), true);
    };
    const free = () => va.lamports - rent(QV.VAULT_LEN);
    if (tag === 1) {
      const mode = d[1], amount = new DataView(d.buffer, d.byteOffset).getBigUint64(2, true), next = d.slice(10, 51);
      const dest = ix.accounts[1], token = ix.accounts.length > 2;
      bumpSeq(next);
      const delay = Number(v.getBigInt64(OFF.DELAY, true));
      if (!token) {
        if (mode === 0) { useInstant(SYS, amount); if (free() < amount) verr(4); lam(vault, -amount); lam(dest, amount); }
        else { if (free() < amount) verr(4); record(false, dest, SYS, amount, now() + delay); }
      } else {
        const ta = A.get(ix.accounts[2]); if (!ta) verr(12);
        const mint = base58.encode(ta.data.slice(0, 32));
        if (base58.encode(ta.data.slice(32, 64)) !== vault) verr(12);
        if (tokAmt(ta.data) < amount) verr(4);
        if (mode === 0) { useInstant(mint, amount); record(true, dest, ix.accounts[2], amount, now()); }
        else record(true, dest, ix.accounts[2], amount, now() + delay);
      }
      return;
    }
    if (tag === 2) {
      const o = slotAt(d[1]); if (x[o] !== 1) verr(13);
      if (Number(v.getBigInt64(o + 74, true)) > now()) verr(9);
      const dest = base58.encode(x.slice(o + 2, o + 34)); if (dest !== ix.accounts[1]) verr(10);
      const amount = v.getBigUint64(o + 66, true);
      if (x[o + 1] === 1) {
        const src = A.get(ix.accounts[2]), dst = A.get(dest);
        if (!src || !dst) verr(12);
        if (tokAmt(src.data) < amount) verr(4);
        setTokAmt(src.data, tokAmt(src.data) - amount); setTokAmt(dst.data, tokAmt(dst.data) + amount);
      } else { if (free() < amount) verr(4); lam(vault, -amount); lam(dest, amount); }
      x.fill(0, o, o + 82);
      return;
    }
    if (tag === 3) { const o = slotAt(d[1]); if (x[o] !== 1) verr(13); x.fill(0, o, o + 82); bumpSeq(d.slice(2, 43)); return; }
    if (tag === 4) {
      if (x[OFF.HAS_REC] !== 1) verr(11);
      for (let i = 0; i < QV.MAX_PENDING; i++) x.fill(0, slotAt(i), slotAt(i) + 82);
      if (d[1] === 1) x.set(d.slice(2, 43), OFF.VK);
      x.set(d.slice(43, 84), OFF.RVK); v.setBigUint64(OFF.RSEQ, v.getBigUint64(OFF.RSEQ, true) + 1n, true);
      return;
    }
    verr(14);
  }

  const out = (a) => (a ? { lamports: Number(a.lamports), owner: a.owner, data: [base64.encode(a.data), 'base64'], executable: !!a.executable, space: a.data.length } : null);
  return async ({ method, params }) => {
    if (net === 'main' && method === 'getMultipleAccounts') for (const [k, usd] of Object.entries(PYTH_USD)) accts.set(PY.ACCOUNTS[k], { lamports: 2_000_000n, data: pythData(PY.FEEDS[k], usd), owner: PY.RECEIVER });
    switch (method) {
      case 'getGenesisHash': return net === 'test' ? 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' : '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
      case 'getBalance': grant(params[0]); return { context: { slot: 1 }, value: Number(get(params[0])?.lamports ?? 0n) };
      case 'getLatestBlockhash': return { context: { slot: 1 }, value: { blockhash: base58.encode(crypto.getRandomValues(new Uint8Array(32))), lastValidBlockHeight: 1000 } };
      case 'getAccountInfo': return { context: { slot: 1 }, value: out(get(params[0])) };
      case 'getMultipleAccounts': return { context: { slot: 1 }, value: params[0].map((a) => out(get(a))) };
      case 'getMinimumBalanceForRentExemption': return Number(rent(params[0]));
      case 'getRecentPrioritizationFees': return [{ slot: 1, prioritizationFee: 1000 }];
      case 'getTokenAccountsByOwner': {
        const owner = params[0], prog = params[1].programId; grant(owner);
        return { context: { slot: 1 }, value: [...accts].filter(([, a]) => a.owner === prog && a.data.length === 165 && base58.encode(a.data.slice(32, 64)) === owner)
          .map(([k, a]) => { const mint = base58.encode(a.data.slice(0, 32)); return { pubkey: k, account: { data: { parsed: { info: { mint, owner, state: 'initialized', tokenAmount: { amount: String(tokAmt(a.data)), decimals: get(mint)?.data[44] ?? 6 } } } } } }; }) };
      }
      case 'getSignaturesForAddress': return (byAddr.get(params[0]) || []).slice().reverse().map((s) => ({ signature: s, err: txs.get(s).err, blockTime: txs.get(s).t, slot: 1 }));
      case 'getTransaction': { const t = txs.get(params[0]); return t ? { transaction: [t.b64, 'base64'], meta: { err: t.err }, blockTime: t.t, slot: 1 } : null; }
      case 'simulateTransaction': {
        const t = S.parseTx(base64.decode(params[0]));
        try {
          const A = run(t), want = params[1]?.accounts?.addresses;
          return { context: { slot: 1 }, value: { err: null, logs: ['preview: simulated'], unitsConsumed: 40000, accounts: want ? want.map((a) => out(A.get(a))) : null } };
        } catch (e) { return { context: { slot: 1 }, value: { err: { InstructionError: [0, e.message] }, logs: [e.message], unitsConsumed: 0, accounts: null } }; }
      }
      case 'sendTransaction': {
        const raw = base64.decode(params[0]), t = S.parseTx(raw), sig = base58.encode(raw.slice(t.sigOff, t.sigOff + 64));
        const A = run(t);
        accts.clear(); for (const [k, v] of A) accts.set(k, v);
        txs.set(sig, { b64: params[0], err: null, t: now() });
        for (const k of t.keys) byAddr.set(k, [...(byAddr.get(k) || []), sig]);
        return sig;
      }
      case 'getSignatureStatuses': return { context: { slot: 1 }, value: params[0].map((s) => ({ confirmationStatus: 'confirmed', confirmations: null, err: txs.get(s)?.err ?? null })) };
      case 'requestAirdrop': { const a = get(params[0]) || { lamports: 0n, data: new Uint8Array(0), owner: SYS }; a.lamports += BigInt(params[1]); accts.set(params[0], a); return base58.encode(crypto.getRandomValues(new Uint8Array(64))); }
      case 'getAssetsByOwner': return { items: [], total: 0 };
    }
    throw new Error('the preview has no ' + method);
  };
}

// ---------- Ethereum ----------
function rlpDecode(b) {
  const item = (o) => {
    const p = b[o];
    if (p < 0x80) return [b.slice(o, o + 1), o + 1];
    if (p < 0xb8) return [b.slice(o + 1, o + 1 + p - 0x80), o + 1 + p - 0x80];
    if (p < 0xc0) { const ll = p - 0xb7, l = Number(BigInt('0x' + hex.encode(b.slice(o + 1, o + 1 + ll)))); return [b.slice(o + 1 + ll, o + 1 + ll + l), o + 1 + ll + l]; }
    let l, s; if (p < 0xf8) { l = p - 0xc0; s = o + 1; } else { const ll = p - 0xf7; l = Number(BigInt('0x' + hex.encode(b.slice(o + 1, o + 1 + ll)))); s = o + 1 + ll; }
    const out = []; let q = s; while (q < s + l) { const [x, n] = item(q); out.push(x); q = n; }
    return [out, s + l];
  };
  return item(0)[0];
}
const big = (u) => (u.length ? BigInt('0x' + hex.encode(u)) : 0n);
function ethWorld(net, chainId = net === 'test' ? 11155111n : 1n, grant = net === 'test' ? 400_000_000_000_000_000n : 20_000_000_000_000_000n) {
  const bal = {}, nonce = {}; let me = null;
  const lc = (a) => a.toLowerCase();
  const BASE = 800_000_000n, TIP = 1_000_000_000n;
  return async ({ method, params }) => {
    switch (method) {
      case 'eth_chainId': return '0x' + chainId.toString(16);
      case 'eth_getBalance': { const a = lc(params[0]); if (!me) { me = a; bal[a] = grant; } return '0x' + (bal[a] ?? 0n).toString(16); }
      case 'eth_getTransactionCount': return '0x' + (nonce[lc(params[0])] ?? 0).toString(16);
      case 'eth_getBlockByNumber': return { baseFeePerGas: '0x' + BASE.toString(16), number: '0x1312d00' };
      case 'eth_maxPriorityFeePerGas': return '0x' + TIP.toString(16);
      case 'eth_getCode': return '0x';
      case 'eth_call': {
        const { to, data } = params[0];
        if (lc(to) === lc(CL.FEEDS.dai) && data === CL.LATEST_ROUND) { const t = BigInt(now() - 600); return '0x' + [9n, 99_960_000n, t, t, 9n].map((w) => w.toString(16).padStart(64, '0')).join(''); }
        if (data === E.erc20.decimals) return '0x' + '6'.padStart(64, '0');
        if (lc(to) === '0x420000000000000000000000000000000000000f') return '0x' + (2000n).toString(16).padStart(64, '0'); // Base L1 fee oracle
        return '0x' + '0'.padStart(64, '0');
      }
      case 'eth_estimateGas': { const { value, data } = params[0]; if (data && data !== '0x') throw new Error('execution reverted: no tokens in the preview'); if (BigInt(value || 0) > (bal[me] ?? 0n)) throw new Error('insufficient funds'); return '0x5208'; }
      case 'eth_sendRawTransaction': {
        const raw = hex.decode(params[0].slice(2));
        if (raw[0] !== 2) throw new Error('preview takes type-2 transactions');
        const f = rlpDecode(raw.slice(1));
        const n = Number(big(f[1])), gas = big(f[4]), maxFee = big(f[3]), to = '0x' + hex.encode(f[5]), value = big(f[6]);
        if (n !== (nonce[me] ?? 0)) throw new Error('nonce too low');
        const cost = value + gas * (BASE + TIP < maxFee ? BASE + TIP : maxFee);
        if ((bal[me] ?? 0n) < value + gas * maxFee) throw new Error('insufficient funds for gas * price + value');
        bal[me] -= cost; nonce[me] = n + 1; bal[lc(to)] = (bal[lc(to)] ?? 0n) + value;
        return '0x' + hex.encode(keccak_256(raw));
      }
      case 'eth_getTransactionReceipt': return { status: '0x1' };
    }
    throw new Error('the preview has no ' + method);
  };
}

// ---------- Bitcoin (Esplora) ----------
function btcWorld(net) {
  const NET = net === 'test' ? btc.TEST_NETWORK : btc.NETWORK;
  const utxos = [], stats = {}; let granted = false;
  const st = (a) => (stats[a] ??= { funded_txo_count: 0, funded_txo_sum: 0, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 0 });
  const fund = (address, value, txid = hex.encode(crypto.getRandomValues(new Uint8Array(32))), vout = 0) => {
    utxos.push({ txid, vout, value, address }); const s = st(address); s.funded_txo_count++; s.funded_txo_sum += value; s.tx_count++;
  };
  const empty = { funded_txo_count: 0, funded_txo_sum: 0, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 0 };
  return async (path, opts) => {
    let m;
    if ((m = path.match(/^\/address\/(\w+)$/))) { if (!granted) { granted = true; fund(m[1], net === 'test' ? 180_000 : 30_000); } return { json: { address: m[1], chain_stats: st(m[1]), mempool_stats: empty } }; }
    if ((m = path.match(/^\/address\/(\w+)\/utxo$/))) return { json: utxos.filter((x) => x.address === m[1]).map((x) => ({ txid: x.txid, vout: x.vout, value: x.value, status: { confirmed: true } })) };
    if (path === '/v1/fees/recommended') return { json: { fastestFee: 6, halfHourFee: 4, hourFee: 3, minimumFee: 1 } };
    if (path === '/blocks/tip/height' || /^\/block-height\//.test(path)) return { text: '00000000000000000000preview' };
    if ((m = path.match(/^\/tx\/(\w+)\/status$/))) return { json: { confirmed: true } };
    if (path === '/tx' && opts?.method === 'POST') {
      const tx = btc.Transaction.fromRaw(hex.decode(opts.body.trim()), { allowUnknownOutputs: true });
      const txid = tx.id;
      for (let i = 0; i < tx.inputsLength; i++) {
        const inp = tx.getInput(i), id = hex.encode(inp.txid);
        const k = utxos.findIndex((x) => x.txid === id && x.vout === inp.index);
        if (k < 0) return { status: 400, text: 'bad-txns-inputs-missingorspent' };
        const [x] = utxos.splice(k, 1); const s = st(x.address); s.spent_txo_count++; s.spent_txo_sum += x.value; s.tx_count++;
      }
      for (let i = 0; i < tx.outputsLength; i++) {
        const o = tx.getOutput(i);
        let address; try { address = btc.Address(NET).encode(btc.OutScript.decode(o.script)); } catch { continue; }
        fund(address, Number(o.amount), txid, i);
      }
      return { text: txid };
    }
    return { status: 404, text: 'not found' };
  };
}

// ---------- routing ----------
const W = { sol: { test: solWorld('test'), main: solWorld('main') }, eth: { test: ethWorld('test'), main: ethWorld('main') }, btc: { test: btcWorld('test'), main: btcWorld('main') },
  base: { test: ethWorld('test', 84532n, 50_000_000_000_000_000n), main: ethWorld('main', 8453n, 0n) },
  bnb: { test: ethWorld('test', 97n, 500_000_000_000_000_000n), main: ethWorld('main', 56n, 0n) },
  hype: { test: ethWorld('test', 998n, 2_000_000_000_000_000_000n), main: ethWorld('main', 999n, 0n) },
  hood: { test: ethWorld('test', 46630n, 30_000_000_000_000_000n), main: ethWorld('main', 4663n, 0n) },
  arc: { test: ethWorld('test', 5042002n, 40_000_000_000_000_000_000n), main: ethWorld('main', 5042n, 0n) }, // 40 USDC: Arc's own coin
  ink: { test: ethWorld('test', 763373n, 20_000_000_000_000_000n), main: ethWorld('main', 57073n, 0n) } };
const ROUTES = [
  ['https://api.devnet.solana.com', 'rpc', W.sol.test], ['https://api.mainnet-beta.solana.com', 'rpc', W.sol.main],
  ['https://solana-rpc.publicnode.com', 'rpc', W.sol.main],
  ['https://ethereum-sepolia-rpc.publicnode.com', 'rpc', W.eth.test], ['https://ethereum-rpc.publicnode.com', 'rpc', W.eth.main],
  ['https://base-sepolia-rpc.publicnode.com', 'rpc', W.base.test], ['https://base-rpc.publicnode.com', 'rpc', W.base.main],
  ['https://bsc-testnet-rpc.publicnode.com', 'rpc', W.bnb.test], ['https://bsc-rpc.publicnode.com', 'rpc', W.bnb.main],
  ['https://rpc.hyperliquid-testnet.xyz', 'rpc', W.hype.test], ['https://rpc.hyperliquid.xyz', 'rpc', W.hype.main],
  ['https://rpc.testnet.chain.robinhood.com', 'rpc', W.hood.test], ['https://rpc.mainnet.chain.robinhood.com', 'rpc', W.hood.main],
  ['https://rpc.testnet.arc.io', 'rpc', W.arc.test], ['https://rpc.mainnet.arc.io', 'rpc', W.arc.main],
  ['https://rpc-gel-sepolia.inkonchain.com', 'rpc', W.ink.test], ['https://rpc-gel.inkonchain.com', 'rpc', W.ink.main],
  ['https://mempool.space/signet/api', 'esplora', W.btc.test], ['https://mempool.space/api', 'esplora', W.btc.main],
];
const reply = (body, status = 200, type = 'application/json') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } });
const TOKENS = [
  ['JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', 'JUP', 'Jupiter', 6, 0.62, 2.1, 840e6, 31e6], ['DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', 'BONK', 'Bonk', 5, 0.0000214, -3.4, 1.6e9, 12e6],
  ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'USDC', 'USD Coin', 6, 1, 0, 9e9, 400e6], ['So11111111111111111111111111111111111111112', 'SOL', 'Wrapped SOL', 9, 142, 1.2, 70e9, 900e6],
].map(([id, symbol, name, decimals, usdPrice, ch, mcap, liquidity]) => ({ id, symbol, name, decimals, tokenProgram: TOKEN, usdPrice, mcap, liquidity, holderCount: 800000, isVerified: true, organicScoreLabel: 'high',
  stats5m: { priceChange: ch / 12 }, stats1h: { priceChange: ch / 4 }, stats6h: { priceChange: ch / 2 }, stats24h: { priceChange: ch, buyVolume: liquidity / 3, sellVolume: liquidity / 3 },
  audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 18 } }));

const realFetch = globalThis.fetch?.bind(globalThis);
globalThis.fetch = async (input, opts = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  await wait(60 + Math.random() * 90);
  for (const [base, kind, h] of ROUTES) {
    if (!url.startsWith(base)) continue;
    if (kind === 'rpc') {
      const body = JSON.parse(opts.body);
      try { return reply({ jsonrpc: '2.0', id: body.id, result: await h(body) }); }
      catch (e) { return reply({ jsonrpc: '2.0', id: body.id, error: { code: -32000, message: e.message } }); }
    }
    const r = await h(url.slice(base.length), opts).catch((e) => ({ status: 400, text: e.message }));
    return r.json !== undefined ? reply(r.json, r.status || 200) : reply(r.text, r.status || 200, 'text/plain');
  }
  if (url.startsWith('https://lite-api.jup.ag/price/v3')) {
    const ids = new URL(url).searchParams.get('ids').split(',');
    return reply(Object.fromEntries(ids.map((m) => [m, { usdPrice: TOKENS.find((t) => t.id === m)?.usdPrice ?? 0.00002 }])));
  }
  if (url.startsWith('https://lite-api.jup.ag/tokens/v2/')) {
    const q = new URL(url).searchParams.get('query');
    return reply(q ? TOKENS.filter((t) => (t.symbol + t.name + t.id).toLowerCase().includes(q.toLowerCase())) : TOKENS);
  }
  if (url.startsWith('https://api.geckoterminal.com/api/v2/networks/solana/')) { // made-up candles, steady per token
    const u = new URL(url), m = u.pathname.match(/tokens\/([^/]+)\/pools/);
    if (m) return reply({ data: [{ id: 'solana_POOL' + m[1], attributes: { address: 'POOL' + m[1], volume_usd: { h24: '1000000' } },
      relationships: { base_token: { data: { id: 'solana_' + m[1] } }, quote_token: { data: { id: 'solana_EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' } } } }] });
    const mint = u.searchParams.get('token'), per = { minute: 60, hour: 3600, day: 86400 }[u.pathname.split('/').pop()] * (+u.searchParams.get('aggregate') || 1);
    const tok = TOKENS.find((x) => x.id === mint), n = +u.searchParams.get('limit') || 80, end = Math.floor(Date.now() / 1000 / per) * per;
    let seed = [...mint].reduce((s, c) => s * 31 + c.charCodeAt(0) >>> 0, per), px = tok?.usdPrice ?? 0.00002;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    const vol = tok?.symbol === 'USDC' ? 0.0004 : 0.018, out = [];
    for (let i = 0; i < n; i++) { // walk back from today's price
      const c = px, o = c / (1 + (rnd() - 0.5) * vol * 2), h = Math.max(o, c) * (1 + rnd() * vol), l = Math.min(o, c) * (1 - rnd() * vol);
      out.push([end - i * per, o, h, l, c, 2e4 + rnd() * 1e5]); px = o;
    }
    return reply({ data: { attributes: { ohlcv_list: out } } });
  }
  if (/jup\.ag|kyberswap/.test(url)) return reply({ error: 'swaps need the real network: try them in the extension' }, 503);
  if (url.startsWith('data:') || url.startsWith('blob:')) return realFetch(input, opts);
  throw new TypeError('preview: offline');
};
