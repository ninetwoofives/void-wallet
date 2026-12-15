// Tokens and Bitcoin: run real SPL transfers on an in-process Solana VM (LiteSVM, with the real
// SPL Token / Token-2022 / ATA programs), check ERC-20 calldata with ethers, and verify every
// Bitcoin signature with bitcoinjs-lib + libsecp256k1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LiteSVM } from 'litesvm';
import { getTransactionDecoder, lamports } from '@solana/kit';
import { Transaction, TransactionInstruction, PublicKey, Message } from '@solana/web3.js';
import { Interface } from 'ethers';
import * as bitcoin from 'bitcoinjs-lib';
import * as ecc from 'tiny-secp256k1';
import { base58 } from '@scure/base';
import * as C from '../src/core.js';
import * as S from '../src/sol.js';
import * as E from '../src/eth.js';
import * as B from '../src/btc.js';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const seed = C.seedOf(ABOUT);

function packMint(decimals, supply) {
  const d = new Uint8Array(82), v = new DataView(d.buffer);
  v.setBigUint64(36, supply, true); d[44] = decimals; d[45] = 1; return d;
}
function packTokenAccount(mint, owner, amount) {
  const d = new Uint8Array(165), v = new DataView(d.buffer);
  d.set(base58.decode(mint), 0); d.set(base58.decode(owner), 32); v.setBigUint64(64, amount, true); d[108] = 1; return d;
}
const tokenAmount = (svm, addr) => { const a = svm.getAccount(addr); return a.exists ? new DataView(a.data.buffer, a.data.byteOffset).getBigUint64(64, true) : null; };

for (const program of [S.PROGRAM.token, S.PROGRAM.token2022]) {
  test(`SPL send runs on the real ${program === S.PROGRAM.token ? 'Token' : 'Token-2022'} program, creating the recipient account`, () => {
    const svm = new LiteSVM().withDefaultPrograms();
    const priv = C.solPriv(seed, 0), me = S.solAddress(priv);
    const to = S.solAddress(C.solPriv(seed, 1));
    const mint = base58.encode(C.randomBytes(32));
    svm.airdrop(me, lamports(2_000_000_000n));
    svm.setAccount({ address: mint, data: packMint(6, 1_000_000_000n), executable: false, lamports: lamports(10_000_000n), programAddress: program, space: 82n });
    const src = S.ataOf(me, mint, program);
    svm.setAccount({ address: src, data: packTokenAccount(mint, me, 50_000_000n), executable: false, lamports: lamports(3_000_000n), programAddress: program, space: 165n });
    const ixs = [S.ix.cuLimit(80_000), S.ix.cuPrice(1000n), ...S.sendInstructions(me, { kind: 'spl', mint, decimals: 6, program }, to, 12_345_678n)];
    const { tx } = S.signMessage(priv, S.compileMessage(me, ixs, svm.latestBlockhash()));
    const res = svm.sendTransaction(getTransactionDecoder().decode(tx));
    assert.ok(!('err' in res) || res.err() == null, 'tx failed: ' + (res.meta?.().logs?.().join('\n') ?? String(res.err?.())));
    assert.equal(tokenAmount(svm, S.ataOf(to, mint, program)), 12_345_678n);
    assert.equal(tokenAmount(svm, src), 50_000_000n - 12_345_678n);
    // a second send reuses the account (idempotent create)
    svm.expireBlockhash();
    const again = S.signMessage(priv, S.compileMessage(me, S.sendInstructions(me, { kind: 'spl', mint, decimals: 6, program }, to, 1n), svm.latestBlockhash())).tx;
    svm.sendTransaction(getTransactionDecoder().decode(again));
    assert.equal(tokenAmount(svm, S.ataOf(to, mint, program)), 12_345_679n);
  });
}

test('SOL send runs on the VM', () => {
  const svm = new LiteSVM().withDefaultPrograms();
  const priv = C.solPriv(seed, 0), me = S.solAddress(priv), to = base58.encode(C.randomBytes(32));
  svm.airdrop(me, lamports(2_000_000_000n));
  const { tx } = S.signMessage(priv, S.compileMessage(me, [S.ix.cuLimit(1000), S.ix.cuPrice(5000n), S.ix.transfer(me, to, 1_000_000n)], svm.latestBlockhash()));
  svm.sendTransaction(getTransactionDecoder().decode(tx));
  assert.equal(svm.getBalance(to), 1_000_000n);
});

test('message compiler: web3.js reads back the same instructions and flags', async () => {
  const priv = C.solPriv(seed, 0), me = S.solAddress(priv), to = S.solAddress(C.solPriv(seed, 2)), mint = base58.encode(C.randomBytes(32));
  const ixs = [S.ix.cuLimit(50_000), S.ix.cuPrice(7n), ...S.sendInstructions(me, { kind: 'spl', mint, decimals: 9 }, to, 5n)];
  const bh = base58.encode(new Uint8Array(32).fill(4));
  const ref = new Transaction({ feePayer: new PublicKey(me), recentBlockhash: bh });
  for (const i of ixs) ref.add(new TransactionInstruction({ programId: new PublicKey(i.programId), keys: i.keys.map((k) => ({ pubkey: new PublicKey(k.pubkey), isSigner: k.isSigner, isWritable: k.isWritable })), data: Buffer.from(i.data) }));
  // web3.js sorts accounts by key inside each group, we keep first-seen order; both are valid, so compare meaning
  const mine = await Transaction.populate(await Message.from(Buffer.from(S.compileMessage(me, ixs, bh).bytes)));
  const norm = (t) => t.instructions.map((i) => [i.programId.toBase58(), i.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.pubkey.toBase58() === me || k.isWritable]), Buffer.from(i.data).toString('hex')]);
  assert.deepEqual(norm(mine), norm(ref));
  assert.equal(mine.feePayer.toBase58(), me);
});

test('ATA address matches the known USDC account derivation', async () => {
  const owner = 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk', mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const ref = await PublicKey.findProgramAddress([new PublicKey(owner).toBytes(), new PublicKey(S.PROGRAM.token).toBytes(), new PublicKey(mint).toBytes()], new PublicKey(S.PROGRAM.ata));
  assert.equal(S.ataOf(owner, mint), (ref[0] ?? ref).toBase58());
});

test('ERC-20 transfer calldata matches ethers and decodes back', () => {
  const to = E.checksum('0x' + 'cd'.repeat(20));
  const data = E.erc20.transfer(to, 123456789n);
  assert.equal(data, new Interface(['function transfer(address,uint256)']).encodeFunctionData('transfer', [to, 123456789n]));
  assert.deepEqual(E.erc20.decodeTransfer(data), { to, amount: 123456789n });
  const enc = new Interface(['function symbol() view returns (string)']).encodeFunctionResult('symbol', ['USDC']);
  assert.equal(E.erc20.decodeString(enc), 'USDC');
  assert.equal(E.erc20.decodeString('0x' + Buffer.from('MKR'.padEnd(32, '\0')).toString('hex')), 'MKR');
  const priv = C.ethPriv(seed, 0);
  const { raw } = E.signTransfer(priv, { chainId: 1, nonce: 0, maxPriorityFeePerGas: 1n, maxFeePerGas: 2n, gas: 65000n, to: E.checksum('0x' + 'ab'.repeat(20)), data });
  assert.ok(raw.startsWith('0x02'));
});

test('BTC addresses follow BIP-84 test vectors', () => {
  // BIP-84 vector: "abandon ... about", m/84'/0'/0'/0/0
  assert.equal(B.btcKey(seed, 'main', 0, 0).address, 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
  assert.equal(B.btcKey(seed, 'main', 1, 0).address, 'bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el');
  assert.ok(B.btcKey(seed, 'test', 0, 0).address.startsWith('tb1q'));
  assert.ok(B.validBtcAddress('bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297', 'main'));
  assert.ok(!B.validBtcAddress('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyx', 'main'));
  assert.ok(!B.validBtcAddress('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu', 'test'));
});

test('BTC send: exposed coins first, change to a fresh address, every signature verifies', () => {
  const k0 = B.btcKey(seed, 'test', 0, 0), k1 = B.btcKey(seed, 'test', 0, 1), ch = B.btcKey(seed, 'test', 1, 3);
  const utxos = [
    { txid: 'aa'.repeat(32), vout: 0, value: 30_000n, key: k0, exposed: true },
    { txid: 'bb'.repeat(32), vout: 1, value: 90_000n, key: k1, exposed: false },
  ];
  const to = B.btcKey(seed, 'test', 0, 9).address;
  const r = B.buildSend({ utxos, to, amount: 50_000n, feeRate: 3, changeAddress: ch.address, net: 'test' });
  const tx = bitcoin.Transaction.fromHex(r.hex);
  assert.equal(tx.ins.length, 2); assert.equal(Buffer.from(tx.ins[0].hash).reverse().toString('hex'), 'aa'.repeat(32));
  const outs = tx.outs.map((o) => [bitcoin.address.fromOutputScript(o.script, bitcoin.networks.testnet), BigInt(o.value)]);
  assert.deepEqual(outs[0], [to, 50_000n]); assert.equal(outs[1][0], ch.address);
  assert.equal(120_000n - 50_000n - outs[1][1], r.fee);
  assert.ok(r.fee >= BigInt(r.vsize) * 3n, 'fee covers the real size');
  const prev = [utxos[0], utxos[1]];
  tx.ins.forEach((inp, i) => {
    const [sigDer, pub] = inp.witness;
    const script = bitcoin.payments.p2pkh({ pubkey: pub }).output;
    const h = tx.hashForWitnessV0(i, script, prev[i].value, bitcoin.Transaction.SIGHASH_ALL);
    const { signature } = bitcoin.script.signature.decode(sigDer);
    assert.ok(ecc.verify(h, pub, signature), 'input ' + i);
    assert.equal(Buffer.from(pub).toString('hex'), Buffer.from(prev[i].key.pub).toString('hex'));
  });
});

test('BTC sweep sends everything minus fee; tiny change goes to the fee', () => {
  const k = B.btcKey(seed, 'test', 0, 0);
  const r = B.buildSend({ utxos: [{ txid: 'cc'.repeat(32), vout: 0, value: 10_000n, key: k, exposed: true }], to: B.btcKey(seed, 'test', 1, 0).address, amount: 0n, feeRate: 2, changeAddress: '', net: 'test', sweep: true });
  const tx = bitcoin.Transaction.fromHex(r.hex);
  assert.equal(tx.outs.length, 1); assert.equal(BigInt(tx.outs[0].value) + r.fee, 10_000n);
  const r2 = B.buildSend({ utxos: [{ txid: 'dd'.repeat(32), vout: 0, value: 10_000n, key: k, exposed: false }], to: B.btcKey(seed, 'test', 0, 5).address, amount: 9_500n, feeRate: 1, changeAddress: B.btcKey(seed, 'test', 1, 1).address, net: 'test' });
  assert.equal(bitcoin.Transaction.fromHex(r2.hex).outs.length, 1, 'dust change dropped');
  assert.throws(() => B.buildSend({ utxos: [{ txid: 'ee'.repeat(32), vout: 0, value: 1000n, key: k }], to: B.btcKey(seed, 'test', 0, 5).address, amount: 900n, feeRate: 5, changeAddress: k.address, net: 'test' }));
});

for (const program of [S.PROGRAM.token, S.PROGRAM.token2022]) {
  test(`burn on the real ${program === S.PROGRAM.token ? 'Token' : 'Token-2022'} program: supply goes down; burning all closes the account and returns its rent`, () => {
    const svm = new LiteSVM().withDefaultPrograms();
    const priv = C.solPriv(seed, 0), me = S.solAddress(priv), mint = base58.encode(C.randomBytes(32));
    svm.airdrop(me, lamports(1_000_000_000n));
    svm.setAccount({ address: mint, data: packMint(6, 50_000_000n), executable: false, lamports: lamports(10_000_000n), programAddress: program, space: 82n });
    const acct = S.ataOf(me, mint, program);
    svm.setAccount({ address: acct, data: packTokenAccount(mint, me, 50_000_000n), executable: false, lamports: lamports(2_039_280n), programAddress: program, space: 165n });
    const asset = { kind: 'spl', mint, decimals: 6, program };
    const supply = () => new DataView(svm.getAccount(mint).data.buffer, svm.getAccount(mint).data.byteOffset).getBigUint64(36, true);
    const run = (ixs) => { svm.expireBlockhash(); const r = svm.sendTransaction(getTransactionDecoder().decode(S.signMessage(priv, S.compileMessage(me, ixs, svm.latestBlockhash())).tx)); assert.ok(!('err' in r) || r.err() == null, 'tx failed: ' + (r.meta?.().logs?.().join('\n') ?? String(r.err?.()))); };
    // part: tokens burned, account stays
    run(S.burnInstructions(me, asset, 20_000_000n, false));
    assert.equal(tokenAmount(svm, acct), 30_000_000n); assert.equal(supply(), 30_000_000n);
    // all + close: account gone, its rent back to the owner (minus the fee)
    const before = svm.getBalance(me);
    run(S.burnInstructions(me, asset, 30_000_000n, true));
    assert.equal(supply(), 0n);
    assert.equal(svm.getAccount(acct).exists, false);
    assert.equal(svm.getBalance(me), before + 2_039_280n - 5000n);
  });
}

test('SOL burn goes to the incinerator, which no key controls', () => {
  assert.equal(base58.decode(S.INCINERATOR).length, 32);
  assert.equal(S.onCurve(base58.decode(S.INCINERATOR)), false, 'off the curve: no private key can exist');
  assert.equal(E.DEAD.toLowerCase(), '0x000000000000000000000000000000000000dead');
});

test('BTC burn: value goes to an OP_RETURN output nobody can spend, change to a fresh address', () => {
  const k = B.btcKey(seed, 'test', 0, 0), ch = B.btcKey(seed, 'test', 1, 2);
  const r = B.buildSend({ utxos: [{ txid: 'ab'.repeat(32), vout: 0, value: 50_000n, key: k, exposed: false }], to: 'OP_RETURN', amount: 10_000n, feeRate: 2, changeAddress: ch.address, net: 'test', burn: true });
  const tx = bitcoin.Transaction.fromHex(r.hex);
  assert.equal(tx.outs.length, 2);
  const burnOut = tx.outs[0];
  assert.equal(burnOut.script[0], bitcoin.opcodes.OP_RETURN);
  assert.equal(BigInt(burnOut.value), 10_000n);
  assert.equal(Buffer.from(bitcoin.script.decompile(burnOut.script)[1]).toString(), 'void burn');
  assert.equal(bitcoin.address.fromOutputScript(tx.outs[1].script, bitcoin.networks.testnet), ch.address);
  assert.equal(50_000n - 10_000n - BigInt(tx.outs[1].value), r.fee);
  assert.ok(r.fee >= BigInt(r.vsize) * 2n, 'fee covers the real size');
  // small burns are fine: OP_RETURN has no dust floor
  assert.doesNotThrow(() => B.buildSend({ utxos: [{ txid: 'cd'.repeat(32), vout: 0, value: 5_000n, key: k }], to: 'OP_RETURN', amount: 100n, feeRate: 1, changeAddress: ch.address, net: 'test', burn: true }));
});
