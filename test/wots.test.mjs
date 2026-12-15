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

test('spend digest matches the program and spends parse back', async () => {
  const V2 = await import('../src/vault.js');
  const { base58 } = await import('@scure/base');
  const p = (b) => base58.encode(new Uint8Array(32).fill(b));
  assert.equal(bytesToHex(V2.spendDigest(p(1), p(2), p(3), p(4), 1234567890n)), V.spend.digest);
  const m = W.vaultMaster(new Uint8Array(64).fill(3));
  const from = V2.vaultAt(m, 0), next = V2.vaultAt(m, 1), prog = p(9);
  const payerPriv = new Uint8Array(32).fill(5);
  const { ed25519 } = await import('@noble/curves/ed25519.js');
  const payer = base58.encode(ed25519.getPublicKey(payerPriv));
  const t = V2.spendTx({ payer, payerPriv, program: prog, from, next, recipient: p(7), amount: 5n, blockhash: p(8), cuPrice: 1000n });
  assert.ok(t.tx.length <= 1232, 'fits: ' + t.tx.length);
  const f = V2.findSpendIn(t.tx, prog, from.address);
  assert.deepEqual([f.recipient, f.next, f.amount], [p(7), next.address, '5']);
  assert.ok(W.verify(from.vk, t.digest, Uint8Array.from(Buffer.from(f.sig, 'hex'))));
  console.log('# spend tx bytes', t.tx.length);
});
