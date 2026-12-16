import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hexToBytes, bytesToHex } from '@noble/hashes/utils.js';
import * as W from '../src/wots.js';

const V = JSON.parse(readFileSync(new URL('./vectors/wots.json', import.meta.url)));

test('verifying keys and signatures match the solana-winternitz 0.3.0 crate', () => {
  for (const c of V.cases) {
    const secrets = hexToBytes(c.secrets), parameter = hexToBytes(c.parameter), digest = hexToBytes(c.digest);
    assert.equal(bytesToHex(W.verifyingKey(secrets, parameter)), c.vk);
    const salt = new Uint8Array(21);
    new DataView(salt.buffer).setUint32(0, c.counter, true);
    salt[20] = V.cases.indexOf(c);
    const sig = W.signWithSalt(secrets, parameter, digest, salt);
    assert.equal(bytesToHex(sig), c.sig);
    assert.ok(W.verify(hexToBytes(c.vk), digest, sig));
  }
});

test('tampering breaks verification', () => {
  const c = V.cases[0];
  const vk = hexToBytes(c.vk), digest = hexToBytes(c.digest), sig = hexToBytes(c.sig);
  for (const at of [0, 25, 400, 848]) { const s = sig.slice(); s[at] ^= 1; assert.equal(W.verify(vk, digest, s), false); }
  const d = digest.slice(); d[0] ^= 1; assert.equal(W.verify(vk, d, sig), false);
});

test('derived vault keys sign deterministically and differ per vault', () => {
  const m = W.vaultMaster(new Uint8Array(64).fill(7));
  const a = W.vaultKey(m, 0), b = W.vaultKey(m, 1);
  assert.notEqual(bytesToHex(a.vk), bytesToHex(b.vk));
  const msg = new Uint8Array(32).fill(9);
  const s1 = W.signOnce(a, msg), s2 = W.signOnce(a, msg);
  assert.equal(bytesToHex(s1), bytesToHex(s2));
  assert.ok(W.verify(a.vk, msg, s1));
  assert.equal(W.verify(b.vk, msg, s1), false);
});

test('vault digests match the program and fit in one transaction', async () => {
  const QV = await import('../src/vault.js');
  const { base58 } = await import('@scure/base');
  const { ed25519 } = await import('@noble/curves/ed25519.js');
  const p = (b) => base58.encode(new Uint8Array(32).fill(b));
  const f = (n, b) => new Uint8Array(n).fill(b);
  assert.equal(bytesToHex(QV.spendDigest(p(1), p(2), 5n, 1, p(3), f(32, 4), 1234567890n, f(41, 7))), V.spend);
  assert.equal(bytesToHex(QV.cancelDigest(p(1), p(2), 5n, 2, f(41, 7))), V.cancel);
  assert.equal(bytesToHex(QV.recoverDigest(p(1), p(2), 3n, 1, 5n, f(41, 8), f(41, 7))), V.recover);
  assert.equal(bytesToHex(QV.vaultId(f(41, 9), Uint8Array.of(1, 2, 3))), V.id);
  assert.equal(QV.VAULT_LEN, V.vaultLen);
  const master = W.vaultMaster(f(64, 3)), payerPriv = f(32, 5), payer = base58.encode(ed25519.getPublicKey(payerPriv));
  const base = { payer, payerPriv, program: p(9), vault: p(10), master, blockhash: p(8) };
  const sol = QV.spendTx({ ...base, seq: 4n, mode: 0, dest: p(7), amount: 5n, cuPrice: 1000n });
  const tok = QV.spendTx({ ...base, seq: 4n, mode: 1, dest: p(7), amount: 5n, token: QV.vaultToken(p(10), p(11)) });
  console.log('# tx bytes: SOL spend', sol.tx.length, 'token spend', tok.tx.length);
  assert.deepEqual(QV.findPriorIn(tok.tx, p(9), p(10), QV.mainKey(master, 4n).vk, 4n), { kind: 'spend', mode: 1, dest: p(7), src: QV.vaultToken(p(10), p(11)).account, amount: 5n });
  assert.equal(QV.findPriorIn(tok.tx, p(9), p(10), QV.mainKey(master, 5n).vk, 5n), null);
});
