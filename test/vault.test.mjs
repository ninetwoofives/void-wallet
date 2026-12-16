// The compiled vault program (program/dist/void_vault.so) in LiteSVM,
// driven by the wallet's own transaction builders in src/vault.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { LiteSVM } from 'litesvm';
import { getTransactionDecoder, lamports } from '@solana/kit';
import { ed25519 } from '@noble/curves/ed25519.js';
import { base58 } from '@scure/base';
import * as S from '../src/sol.js';
import * as QV from '../src/vault.js';

const SO = new URL('../program/dist/void_vault.so', import.meta.url).pathname;
const skip = !existsSync(SO) && 'missing program/dist/void_vault.so';
const PROG = base58.encode(new Uint8Array(32).fill(77));
const SOL = 1_000_000_000n;
const USDC = base58.encode(new Uint8Array(32).fill(66));
const who = (b) => base58.encode(ed25519.getPublicKey(new Uint8Array(32).fill(b)));

function packMint(decimals) { const d = new Uint8Array(82); new DataView(d.buffer).setBigUint64(36, 10n ** 15n, true); d[44] = decimals; d[45] = 1; return d; }
function packTok(mint, owner, amount) { const d = new Uint8Array(165), v = new DataView(d.buffer); d.set(base58.decode(mint), 0); d.set(base58.decode(owner), 32); v.setBigUint64(64, amount, true); d[108] = 1; return d; }

function setup({ recovery = true, limits = [{ mint: QV.SOL_MINT, daily: SOL }, { mint: USDC, daily: 100_000_000n }], deposit = 5n * SOL } = {}) {
  const vm = new LiteSVM().withDefaultPrograms();
  vm.addProgramFromFile(PROG, SO);
  const payerPriv = new Uint8Array(32).fill(11), payer = S.solAddress(payerPriv);
  vm.airdrop(payer, lamports(20n * SOL));
  vm.setAccount({ address: USDC, data: packMint(6), executable: false, lamports: lamports(10_000_000n), programAddress: S.PROGRAM.token, space: 82n });
  const master = QV.vaultMaster(new Uint8Array(64).fill(42));
  const rmaster = QV.recoveryMaster(new Uint8Array(64).fill(43));
  const acct = (a) => { const x = vm.getAccount(a); return x.exists ? { lamports: BigInt(x.lamports), owner: x.programAddress, data: Uint8Array.from(x.data) } : null; };
  const send = (t) => {
    const r = vm.sendTransaction(getTransactionDecoder().decode(t.tx));
    vm.expireBlockhash();
    if (typeof r.err === 'function') { const e = new Error('tx failed: ' + String(r.err()?.constructor?.name) + ' ' + JSON.stringify(r.err(), (k, v) => typeof v === 'bigint' ? String(v) : v) + ' ' + r.meta().logs().join(' | ')); throw e; }
    return r;
  };
  const bh = () => vm.latestBlockhash();
  const now = () => Number(vm.getClock().unixTimestamp);
  const warp = (secs) => { const c = vm.getClock(); c.unixTimestamp += BigInt(secs); vm.setClock(c); };
  const created = QV.createTx({ payer, payerPriv, program: PROG, master, rvk: recovery ? QV.recoveryKey(rmaster, 0).vk : null, limits, blockhash: bh(), deposit });
  send(created);
  const vault = created.address;
  const read = () => QV.parseVault(acct(vault), PROG);
  const base = { payer, payerPriv, program: PROG, vault, master };
  const tok = QV.vaultToken(vault, USDC);
  // put 500 USDC in the vault's token account, as a deposit would
  vm.setAccount({ address: tok.account, data: packTok(USDC, vault, 500_000_000n), executable: false, lamports: lamports(2_039_280n), programAddress: S.PROGRAM.token, space: 165n });
  const tokBal = (a) => new DataView(Uint8Array.from(vm.getAccount(a).data).buffer).getBigUint64(64, true);
  const tokenAcct = (owner) => { const a = S.ataOf(owner, USDC); vm.setAccount({ address: a, data: packTok(USDC, owner, 0n), executable: false, lamports: lamports(2_039_280n), programAddress: S.PROGRAM.token, space: 165n }); return a; };
  return { vm, send, bh, now, warp, acct, read, vault, base, master, rmaster, tok, tokBal, tokenAcct, payer, payerPriv };
}

test('create: address is bound to the first key and the settings', { skip }, () => {
  const t = setup();
  const p = t.read();
  assert.equal(p.state, 'active'); assert.equal(p.seq, 0n); assert.equal(p.delay, 86400); assert.equal(p.hasRecovery, true);
  assert.equal(p.limits.length, 2); assert.equal(p.limits[0].mint, QV.SOL_MINT); assert.equal(p.limits[1].daily, 100_000_000n);
  assert.ok(QV.controls(p, t.master)); assert.ok(QV.recoveryControls(p, t.rmaster));
  assert.ok(p.lamports >= 5n * SOL);
  // front-running with looser settings lands at a different address
  const loose = QV.vaultAddress(PROG, QV.mainKey(t.master, 0).vk, QV.settingsBytes({ delay: 0, limits: [] }));
  assert.notEqual(loose.address, t.vault);
  // and the program refuses a bump/address that does not match the settings
  const bad = QV.vix.create(PROG, t.payer, t.vault, QV.mainKey(t.master, 0).vk, loose.bump, QV.settingsBytes({ delay: 0, limits: [] }));
  assert.throws(() => t.send(QV.signAll(S.compileMessage(t.payer, [bad], t.bh()), { [t.payer]: t.payerPriv })), /failed/);
});

test('instant SOL within the daily amount, key rotates, over-limit refused', { skip }, () => {
  const t = setup();
  const bob = who(5);
  const r = t.send(QV.spendTx({ ...t.base, seq: 0n, mode: 0, dest: bob, amount: SOL / 2n, blockhash: t.bh(), cuPrice: 1000n }));
  console.log('# instant SOL compute units', r.computeUnitsConsumed());
  assert.equal(t.acct(bob).lamports, SOL / 2n);
  let p = t.read(); assert.equal(p.seq, 1n); assert.ok(QV.controls(p, t.master));
  assert.equal(QV.instantLeft(p, QV.SOL_MINT, t.now()), SOL / 2n);
  // 0.6 SOL more would pass today's 1 SOL
  assert.throws(() => t.send(QV.spendTx({ ...t.base, seq: 1n, mode: 0, dest: bob, amount: (SOL * 6n) / 10n, blockhash: t.bh() })), /custom program error: 0x7/);
  // replaying key #0's signature fails: key has moved on
  const old = QV.spendTx({ ...t.base, seq: 0n, mode: 0, dest: bob, amount: SOL / 2n, blockhash: t.bh() });
  assert.throws(() => t.send(old), /custom program error: 0x1/);
  // a day later the allowance is back
  t.warp(86400);
  t.send(QV.spendTx({ ...t.base, seq: 1n, mode: 0, dest: bob, amount: SOL, blockhash: t.bh() }));
  assert.equal(t.acct(bob).lamports, SOL + SOL / 2n);
});

test('signature binds the destination and amount', { skip }, () => {
  const t = setup();
  const good = QV.spendTx({ ...t.base, seq: 0n, mode: 0, dest: who(5), amount: SOL / 4n, blockhash: t.bh() });
  const d = QV.programIxs(good.tx, PROG).ixs[0].data;
  const x = QV.decodeMain({ keys: [t.vault, who(5)], data: d });
  const forged = QV.vix.spend(PROG, t.vault, who(6), 0, SOL / 4n, x.next, x.sig, null);
  assert.throws(() => t.send(QV.signAll(S.compileMessage(t.payer, [forged], t.bh()), { [t.payer]: t.payerPriv })), /custom program error: 0x1/);
  const more = QV.vix.spend(PROG, t.vault, who(5), 0, SOL / 2n, x.next, x.sig, null);
  assert.throws(() => t.send(QV.signAll(S.compileMessage(t.payer, [more], t.bh()), { [t.payer]: t.payerPriv })), /custom program error: 0x1/);
  // the failed tries never moved the key, and the wallet can find the message key #0 signed
  assert.equal(t.read().seq, 0n);
  assert.deepEqual(QV.findPriorIn(good.tx, PROG, t.vault, QV.mainKey(t.master, 0).vk, 0n), x.m);
  // resending the same message gives the very same one-time signature
  const again = QV.spendTx({ ...t.base, seq: 0n, mode: 0, dest: who(5), amount: SOL / 4n, blockhash: t.bh() });
  assert.deepEqual(QV.decodeMain({ keys: [t.vault, who(5)], data: QV.programIxs(again.tx, PROG).ixs[0].data }).sig, x.sig);
  assert.ok(QV.sameMessage(x.m, again.intent));
  t.send(again);
});

test('big withdrawals wait 24h and can be cancelled', { skip }, () => {
  const t = setup();
  const bob = who(5);
  t.send(QV.spendTx({ ...t.base, seq: 0n, mode: 1, dest: bob, amount: 3n * SOL, blockhash: t.bh() }));
  let p = t.read();
  assert.equal(p.pending.length, 1); assert.equal(p.pending[0].amount, 3n * SOL); assert.equal(p.pending[0].dest, bob);
  assert.ok(p.pending[0].ready >= t.now() + 86400 - 1);
  // too early, by anyone
  const exec = () => QV.executeTx({ payer: t.payer, payerPriv: t.payerPriv, program: PROG, vault: t.vault, dest: bob, slot: 0, blockhash: t.bh() });
  assert.throws(() => t.send(exec()), /custom program error: 0x9/);
  // wrong destination
  assert.throws(() => t.send(QV.executeTx({ payer: t.payer, payerPriv: t.payerPriv, program: PROG, vault: t.vault, dest: who(6), slot: 0, blockhash: t.bh() })), /custom program error: 0xa/);
  t.warp(86400);
  t.send(exec());
  assert.equal(t.acct(bob).lamports, 3n * SOL);
  assert.equal(t.read().pending.length, 0);
  // a second request, cancelled by the owner
  t.send(QV.spendTx({ ...t.base, seq: 1n, mode: 1, dest: bob, amount: SOL, blockhash: t.bh() }));
  t.send(QV.cancelTx({ ...t.base, seq: 2n, slot: 0, blockhash: t.bh() }));
  p = t.read(); assert.equal(p.pending.length, 0); assert.equal(p.seq, 3n);
  t.warp(86400);
  assert.throws(() => t.send(exec()), /custom program error: 0xd/);
  // cancelling a slot that's already empty still lands and rotates the key, so a
  // cancel that was signed but lost can never lock the main key
  t.send(QV.cancelTx({ ...t.base, seq: 3n, slot: 0, blockhash: t.bh() }));
  p = t.read(); assert.equal(p.pending.length, 0); assert.equal(p.seq, 4n);
  // only four payouts can wait at once
  for (let i = 0; i < 4; i++) t.send(QV.spendTx({ ...t.base, seq: 4n + BigInt(i), mode: 1, dest: bob, amount: 1000n + BigInt(i), blockhash: t.bh() }));
  assert.throws(() => t.send(QV.spendTx({ ...t.base, seq: 8n, mode: 1, dest: bob, amount: 1000n, blockhash: t.bh() })), /custom program error: 0x8/);
});

test('tokens: instant within limit (record + release), request above it, foreign accounts refused', { skip }, () => {
  const t = setup();
  const bob = who(5), bobUsdc = t.tokenAcct(bob);
  const exec = (slot) => QV.executeTx({ payer: t.payer, payerPriv: t.payerPriv, program: PROG, vault: t.vault, dest: bobUsdc, slot, token: t.tok, blockhash: t.bh() });
  const sp = QV.spendTx({ ...t.base, seq: 0n, mode: 0, dest: bobUsdc, amount: 60_000_000n, token: t.tok, blockhash: t.bh() });
  console.log('# token spend tx bytes', sp.tx.length);
  t.send(sp);
  let p = t.read();
  const slot = QV.readySlot(p, sp.intent, t.now());
  assert.equal(slot, 0); assert.equal(t.tokBal(bobUsdc), 0n);
  const r = t.send(exec(slot));
  console.log('# token release compute units', r.computeUnitsConsumed());
  assert.equal(t.tokBal(bobUsdc), 60_000_000n); assert.equal(t.tokBal(t.tok.account), 440_000_000n); assert.equal(t.read().pending.length, 0);
  assert.throws(() => t.send(QV.spendTx({ ...t.base, seq: 1n, mode: 0, dest: bobUsdc, amount: 50_000_000n, token: t.tok, blockhash: t.bh() })), /custom program error: 0x7/);
  t.send(QV.spendTx({ ...t.base, seq: 1n, mode: 1, dest: bobUsdc, amount: 300_000_000n, token: t.tok, blockhash: t.bh() }));
  p = t.read(); assert.equal(p.pending[0].token, true); assert.equal(p.pending[0].src, t.tok.account);
  assert.throws(() => t.send(exec(0)), /custom program error: 0x9/);
  t.warp(86401);
  // a mint that doesn't match the vault's token account is refused
  const wrongMint = QV.vix.execute(PROG, t.vault, bobUsdc, 0, { ...t.tok, mint: S.PROGRAM.token });
  assert.throws(() => t.send(QV.signAll(S.compileMessage(t.payer, [wrongMint], t.bh()), { [t.payer]: t.payerPriv })), /failed/);
  t.send(exec(0));
  assert.equal(t.tokBal(bobUsdc), 360_000_000n);
  // a token account that is not the vault's is refused
  const fake = { account: bobUsdc, program: S.PROGRAM.token, mint: USDC };
  assert.throws(() => t.send(QV.spendTx({ ...t.base, seq: 2n, mode: 0, dest: who(7), amount: 1n, token: fake, blockhash: t.bh() })), /custom program error: 0xc/);
});

test('Token-2022 with a transfer fee pays out of the vault', { skip }, () => {
  const t = setup();
  const T22 = S.PROGRAM.token2022;
  const authPriv = new Uint8Array(32).fill(21), auth = S.solAddress(authPriv);
  const mintPriv = new Uint8Array(32).fill(22), mint = S.solAddress(mintPriv);
  t.vm.airdrop(auth, lamports(SOL));
  const u16 = (v) => Uint8Array.of(v & 255, v >> 8);
  const u64 = (v) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), true); return b; };
  const cat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
  const key = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });
  const SPACE = 278n; // mint + TransferFeeConfig
  const rent = BigInt(t.vm.minimumBalanceForRentExemption(SPACE));
  const ixs = [
    { programId: S.PROGRAM.system, keys: [key(auth, true, true), key(mint, true, true)], data: cat(Uint8Array.of(0, 0, 0, 0), u64(rent), u64(SPACE), base58.decode(T22)) },
    // InitializeTransferFeeConfig: 1% fee, max 1,000,000
    { programId: T22, keys: [key(mint, false, true)], data: cat(Uint8Array.of(26, 0, 1), base58.decode(auth), Uint8Array.of(1), base58.decode(auth), u16(100), u64(1_000_000n)) },
    // InitializeMint2: 6 decimals, no freeze authority
    { programId: T22, keys: [key(mint, false, true)], data: cat(Uint8Array.of(20, 6), base58.decode(auth), Uint8Array.of(0)) },
  ];
  t.send(QV.signAll(S.compileMessage(auth, ixs, t.bh()), { [auth]: authPriv, [mint]: mintPriv }));
  const tok = QV.vaultToken(t.vault, mint, T22), bob = who(5), bobAta = S.ataOf(bob, mint, T22);
  t.send(QV.signAll(S.compileMessage(auth, [
    S.ix.createAtaIdempotent(auth, tok.account, t.vault, mint, T22),
    S.ix.createAtaIdempotent(auth, bobAta, bob, mint, T22),
    { programId: T22, keys: [key(mint, false, true), key(tok.account, false, true), key(auth, true, false)], data: cat(Uint8Array.of(14), u64(100_000_000n), Uint8Array.of(6)) }, // MintToChecked
  ], t.bh()), { [auth]: authPriv }));
  assert.equal(t.tokBal(tok.account), 100_000_000n);
  // no instant limit for this mint: a request, then release after the lock
  t.send(QV.spendTx({ ...t.base, seq: 0n, mode: 1, dest: bobAta, amount: 10_000_000n, token: tok, blockhash: t.bh() }));
  t.warp(86401);
  t.send(QV.executeTx({ payer: t.payer, payerPriv: t.payerPriv, program: PROG, vault: t.vault, dest: bobAta, slot: 0, token: tok, blockhash: t.bh() }));
  assert.equal(t.tokBal(tok.account), 90_000_000n);
  assert.equal(t.tokBal(bobAta), 9_900_000n); // 1% fee withheld
});

test('recovery code cancels a thief and hands the vault to a new phrase', { skip }, () => {
  const t = setup();
  // a thief with the phrase files a request to themselves and takes the key
  const thief = who(9);
  t.send(QV.spendTx({ ...t.base, seq: 0n, mode: 1, dest: thief, amount: 4n * SOL, blockhash: t.bh() }));
  assert.equal(t.read().pending.length, 1);
  const newMaster = QV.vaultMaster(new Uint8Array(64).fill(99));
  const p = t.read();
  const rec = QV.recoverTx({ payer: t.payer, payerPriv: t.payerPriv, program: PROG, vault: t.vault, rmaster: t.rmaster, rseq: p.rseq, action: 1, newMaster, newSeq: p.seq, blockhash: t.bh() });
  // the thief spends again before the recovery lands: the move still works, because it
  // names the counter it hands over instead of depending on the vault's current one
  t.send(QV.spendTx({ ...t.base, seq: p.seq, mode: 1, dest: thief, amount: SOL, blockhash: t.bh() }));
  assert.equal(t.read().seq, p.seq + 1n);
  // a retry signs the very same message: same one-time signature
  const again = QV.recoverTx({ payer: t.payer, payerPriv: t.payerPriv, program: PROG, vault: t.vault, rmaster: t.rmaster, rseq: p.rseq, action: 1, newMaster, newSeq: p.seq, blockhash: t.bh() });
  assert.deepEqual(QV.programIxs(again.tx, PROG).ixs[0].data, QV.programIxs(rec.tx, PROG).ixs[0].data);
  t.send(again); // the retry lands (the first copy's blockhash is gone by now)
  const q = t.read();
  assert.equal(q.pending.length, 0); assert.equal(q.rseq, 1n); assert.equal(q.seq, p.seq);
  assert.ok(!QV.controls(q, t.master)); assert.ok(QV.controls(q, newMaster)); assert.ok(QV.recoveryControls(q, t.rmaster));
  t.warp(2 * 86400);
  assert.throws(() => t.send(QV.executeTx({ payer: t.payer, payerPriv: t.payerPriv, program: PROG, vault: t.vault, dest: thief, slot: 0, blockhash: t.bh() })), /custom program error: 0xd/);
  // the old phrase is now useless, the new one works
  assert.throws(() => t.send(QV.spendTx({ ...t.base, seq: q.seq, mode: 0, dest: thief, amount: 1000n, blockhash: t.bh() })), /custom program error: 0x1/);
  t.send(QV.spendTx({ ...t.base, master: newMaster, seq: q.seq, mode: 0, dest: who(5), amount: SOL / 10n, blockhash: t.bh() }));
  // a vault made without a recovery code refuses recovery
  const u = setup({ recovery: false });
  assert.throws(() => u.send(QV.recoverTx({ payer: u.payer, payerPriv: u.payerPriv, program: PROG, vault: u.vault, rmaster: u.rmaster, rseq: 0n, action: 0, blockhash: u.bh() })), /custom program error: 0xb/);
});

test('vault keeps its rent; a pre-funded address can still be created', { skip }, () => {
  const t = setup({ deposit: SOL });
  const all = t.read().lamports;
  assert.throws(() => t.send(QV.spendTx({ ...t.base, seq: 0n, mode: 1, dest: who(5), amount: all, blockhash: t.bh() })).length || (t.warp(86401), t.send(QV.executeTx({ payer: t.payer, payerPriv: t.payerPriv, program: PROG, vault: t.vault, dest: who(5), slot: 0, blockhash: t.bh() }))), /custom program error: 0x4/);
  // someone sends SOL to a vault address before it exists
  const vm = new LiteSVM().withDefaultPrograms(); vm.addProgramFromFile(PROG, SO);
  const payerPriv = new Uint8Array(32).fill(12), payer = S.solAddress(payerPriv); vm.airdrop(payer, lamports(5n * SOL));
  const master = QV.vaultMaster(new Uint8Array(64).fill(1));
  const pre = QV.createTx({ payer, payerPriv, program: PROG, master, blockhash: vm.latestBlockhash() });
  vm.airdrop(pre.address, lamports(1000n));
  const r = vm.sendTransaction(getTransactionDecoder().decode(QV.createTx({ payer, payerPriv, program: PROG, master, blockhash: vm.latestBlockhash() }).tx));
  assert.equal(typeof r.err, 'undefined', typeof r.err === 'function' ? r.meta().logs().join(' | ') : '');
  const x = vm.getAccount(pre.address);
  assert.equal(QV.parseVault({ lamports: BigInt(x.lamports), owner: x.programAddress, data: Uint8Array.from(x.data) }, PROG).state, 'active');
});
