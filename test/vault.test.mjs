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

function setup() {
  const vm = new LiteSVM().withDefaultPrograms();
  vm.addProgramFromFile(PROG, SO);
  const payerPriv = new Uint8Array(32).fill(11), payer = S.solAddress(payerPriv);
  vm.airdrop(payer, lamports(10n * SOL));
  const master = QV.vaultMaster(new Uint8Array(64).fill(42));
  const rent = BigInt(vm.minimumBalanceForRentExemption(BigInt(QV.VAULT_LEN)));
  const acct = (a) => { const x = vm.getAccount(a); return x.exists ? { lamports: BigInt(x.lamports), owner: x.programAddress, data: Uint8Array.from(x.data) } : null; };
  const send = (t) => {
    const r = vm.sendTransaction(getTransactionDecoder().decode(t.tx));
    if (typeof r.err === 'function') { const e = new Error('tx failed: ' + r.meta().logs().join(' | ')); e.logs = r.meta().logs(); throw e; }
    vm.expireBlockhash();
    return r;
  };
  const bh = () => vm.latestBlockhash();
  return { vm, payer, payerPriv, master, rent, acct, send, bh };
}

test('open, deposit, spend to a recipient, change lands in the next vault', { skip }, () => {
  const { payer, payerPriv, master, rent, acct, send, bh } = setup();
  const v0 = QV.vaultAt(master, 0), v1 = QV.vaultAt(master, 1);
  send(QV.openTx(payer, payerPriv, PROG, v0, null, rent, bh(), 3n * SOL));
  let p = QV.parseVault(acct(v0.address), PROG);
  assert.equal(p.state, 'active'); assert.equal(p.lamports, rent + 3n * SOL);
  assert.deepEqual([...p.vk], [...v0.vk]);

  send(QV.openTx(payer, payerPriv, PROG, v1, null, rent, bh()));
  const bob = base58.encode(ed25519.getPublicKey(new Uint8Array(32).fill(5)));
  const t = QV.spendTx({ payer, payerPriv, program: PROG, from: v0, next: v1, recipient: bob, amount: SOL, blockhash: bh(), cuPrice: 1000n });
  const r = send(t);
  console.log('# spend compute units', r.computeUnitsConsumed());
  assert.equal(acct(bob).lamports, SOL);
  const after0 = QV.parseVault(acct(v0.address), PROG), after1 = QV.parseVault(acct(v1.address), PROG);
  assert.equal(after0.state, 'spent'); assert.equal(after0.lamports, rent); assert.equal(after0.next, v1.address);
  assert.equal(after1.state, 'active'); assert.equal(after1.lamports, rent + 2n * SOL);
  assert.equal(QV.findSpendIn(t.tx, PROG, v0.address).recipient, bob);
});

test('the one-time key cannot be redirected, reused or overdrawn', { skip }, () => {
  const { payer, payerPriv, master, rent, acct, send, bh } = setup();
  const v0 = QV.vaultAt(master, 0), v1 = QV.vaultAt(master, 1), v2 = QV.vaultAt(master, 2);
  send(QV.openTx(payer, payerPriv, PROG, v0, null, rent, bh(), 2n * SOL));
  send(QV.openTx(payer, payerPriv, PROG, v1, null, rent, bh()));
  send(QV.openTx(payer, payerPriv, PROG, v2, null, rent, bh()));
  const eve = base58.encode(ed25519.getPublicKey(new Uint8Array(32).fill(6)));
  const bob = base58.encode(ed25519.getPublicKey(new Uint8Array(32).fill(5)));
  const good = QV.spendTx({ payer, payerPriv, program: PROG, from: v0, next: v1, recipient: bob, amount: SOL, blockhash: bh() });
  // same signature, recipient swapped to eve: must fail (custom error 1)
  const sig = good.tx.slice(good.tx.length - 849);
  const forged = QV.signAll(S.compileMessage(payer, [QV.vix.spend(PROG, v0.address, eve, v1.address, SOL, sig)], bh()), { [payer]: payerPriv });
  assert.throws(() => send(forged), /custom program error: 0x1/);
  // more than the vault holds
  const big = QV.spendTx({ payer, payerPriv, program: PROG, from: v0, next: v1, recipient: bob, amount: 5n * SOL, blockhash: bh() });
  assert.throws(() => send(big), /custom program error: 0x4/);
  // next vault that is not open
  const v9 = QV.vaultAt(master, 9);
  assert.throws(() => send(QV.spendTx({ payer, payerPriv, program: PROG, from: v0, next: v9, recipient: bob, amount: SOL, blockhash: bh() })), /failed/);
  send(good);
  // replaying the spend: vault is spent (custom error 2)
  const again = QV.signAll(S.compileMessage(payer, [QV.vix.spend(PROG, v0.address, bob, v1.address, SOL, sig)], bh()), { [payer]: payerPriv });
  assert.throws(() => send(again), /custom program error: 0x2/);
  assert.equal(QV.parseVault(acct(v2.address), PROG).lamports, rent);
});

test('stray deposits to a spent vault forward down the chain; pre-funded addresses still open', { skip }, () => {
  const { vm, payer, payerPriv, master, rent, acct, send, bh } = setup();
  const v0 = QV.vaultAt(master, 0), v1 = QV.vaultAt(master, 1);
  // a griefer sends lamports to v0's address before it is opened
  vm.airdrop(v0.address, lamports(1000n));
  send(QV.openTx(payer, payerPriv, PROG, v0, acct(v0.address), rent, bh(), SOL));
  assert.equal(QV.parseVault(acct(v0.address), PROG).state, 'active');
  send(QV.openTx(payer, payerPriv, PROG, v1, null, rent, bh()));
  send(QV.spendTx({ payer, payerPriv, program: PROG, from: v0, next: v1, recipient: payer, amount: 1000n, blockhash: bh() }));
  vm.airdrop(v0.address, lamports(SOL / 2n));
  const before = acct(v1.address).lamports;
  const scan = { stray: [{ v: v0, next: v1.address }] };
  send(QV.signAll(S.compileMessage(payer, scan.stray.map((x) => QV.vix.forward(PROG, x.v.address, x.next)), bh()), { [payer]: payerPriv }));
  assert.equal(acct(v1.address).lamports, before + SOL / 2n);
  assert.equal(acct(v0.address).lamports, rent);
  // forwarding to anything but the recorded next fails
  const eveV = QV.vaultAt(master, 7);
  send(QV.openTx(payer, payerPriv, PROG, eveV, null, rent, bh()));
  vm.airdrop(v0.address, lamports(SOL));
  assert.throws(() => send(QV.signAll(S.compileMessage(payer, [QV.vix.forward(PROG, v0.address, eveV.address)], bh()), { [payer]: payerPriv })), /custom program error: 0x6/);
});

test('init needs the vault account to sign; a vault cannot be re-initialised', { skip }, () => {
  const { payer, payerPriv, master, rent, send, bh } = setup();
  const v0 = QV.vaultAt(master, 0);
  send(QV.openTx(payer, payerPriv, PROG, v0, null, rent, bh()));
  const other = QV.vaultAt(master, 3);
  const re = QV.signAll(S.compileMessage(payer, [QV.vix.init(PROG, v0.address, other.vk)], bh()), { [payer]: payerPriv, [v0.address]: v0.accountSeed });
  assert.throws(() => send(re), /already|failed/);
});
