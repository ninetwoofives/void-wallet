// Checks Void Wallet's own crypto against fixed vectors and against @solana/web3.js and ethers.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../src/core.js';
import * as S from '../src/sol.js';
import * as E from '../src/eth.js';
import { Transaction, SystemProgram, PublicKey, Keypair } from '@solana/web3.js';
import { HDNodeWallet, Transaction as EthTx, verifyMessage } from 'ethers';
import { base58 } from '@scure/base';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

test('vault: round trip, wrong password and tampering fail', async () => {
  const { blob, key } = await C.seal('correct horse 9!', { mnemonic: ABOUT });
  assert.equal((await C.open('correct horse 9!', blob)).secret.mnemonic, ABOUT);
  assert.equal(C.openWithKey(key, blob).mnemonic, ABOUT);
  await assert.rejects(C.open('wrong password', blob));
  const bad = { ...blob, ct: blob.ct.slice(0, -2) + (blob.ct.endsWith('00') ? '01' : '00') };
  assert.throws(() => C.openWithKey(key, bad));
  assert.equal(blob.kdf.alg, 'argon2id'); assert.equal(blob.kdf.m, 65536);
});

test('SLIP-10 ed25519 matches the published test vector', () => {
  const seed = C.hexToBytes('000102030405060708090a0b0c0d0e0f');
  assert.equal(C.bytesToHex(C.slip10Ed25519(seed, "m/0'").key), '68e0fe46dfb67e368c75379acec591dad19df3cde26e63b93a8e704f1dade7a3');
  assert.equal(C.bytesToHex(C.slip10Ed25519(seed, "m/0'/1'/2'/2'/1000000000'").key), '8f94d394a8e8fd6b1bc2f3f49f5c47e385281d5c17e65324b0f62483e37e8793');
});

test('Solana address matches Phantom-style derivation and web3.js', async () => {
  const priv = C.solPriv(C.seedOf(ABOUT), 0);
  const kp = await Keypair.fromSeed(priv);
  assert.equal(S.solAddress(priv), kp.publicKey.toBase58());
  assert.equal(S.solAddress(priv), 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk');
});

test('Solana transfer bytes equal web3.js and the signature verifies', async () => {
  const priv = C.solPriv(C.seedOf(ABOUT), 0), from = S.solAddress(priv);
  const to = (await Keypair.generate()).publicKey.toBase58(), bh = base58.encode(new Uint8Array(32).fill(7));
  const { tx, signature } = S.signTransfer(priv, to, 1234567n, bh);
  const ref = new Transaction({ feePayer: new PublicKey(from), recentBlockhash: bh }).add(SystemProgram.transfer({ fromPubkey: new PublicKey(from), toPubkey: new PublicKey(to), lamports: 1234567 }));
  assert.equal(Buffer.from(S.transferMessage(from, to, 1234567n, bh)).toString('hex'), Buffer.from(await ref.serializeMessage()).toString('hex'));
  const parsed = Transaction.from(Buffer.from(tx));
  assert.ok(await parsed.verifySignatures());
  assert.equal(base58.encode(parsed.signature), signature);
});

test('Ethereum address and EIP-1559 transfer match ethers', () => {
  const seed = C.seedOf(ABOUT);
  for (const i of [0, 1]) {
    const w = HDNodeWallet.fromPhrase(ABOUT, undefined, `m/44'/60'/0'/0/${i}`);
    assert.equal(E.ethAddress(C.ethPriv(seed, i)), w.address);
  }
  const priv = C.ethPriv(seed, 0);
  const to = '0x' + 'ab'.repeat(20);
  const { raw, hash } = E.signTransfer(priv, { chainId: 11155111, nonce: 5, maxPriorityFeePerGas: 1500000000n, maxFeePerGas: 30000000000n, to: E.checksum(to), value: 10n ** 16n });
  const t = EthTx.from(raw);
  assert.equal(t.from, E.ethAddress(priv)); assert.equal(t.hash, hash);
  assert.equal(t.chainId, 11155111n); assert.equal(t.nonce, 5); assert.equal(t.value, 10n ** 16n); assert.equal(t.to, E.checksum(to)); assert.equal(t.gasLimit, 21000n); assert.equal(t.type, 2);
  assert.equal(verifyMessage('hello void', E.personalSign(priv, 'hello void')), E.ethAddress(priv));
});

test('address checks', () => {
  assert.ok(E.validEthAddress('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'));
  assert.ok(!E.validEthAddress('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD'));
  assert.ok(S.validSolAddress('HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk'));
  assert.ok(!S.validSolAddress('HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpq0'));
});

test('post-quantum identity is deterministic and signs', () => {
  const seed = C.seedOf(ABOUT), a = C.pqKeys(seed), b = C.pqKeys(seed);
  assert.deepEqual(a.dsa.publicKey, b.dsa.publicKey);
  assert.equal(a.dsa.publicKey.length, 1952); assert.equal(a.kem.publicKey.length, 1184);
  const sig = C.pqSign('bind', a.dsa.secretKey);
  assert.equal(sig.length, 3309); assert.ok(C.pqVerify(sig, 'bind', a.dsa.publicKey)); assert.ok(!C.pqVerify(sig, 'bind!', a.dsa.publicKey));
});

test('shards: any 2 of 3 rebuild the phrase, 12 and 24 words', () => {
  for (const m of [ABOUT, C.newMnemonic()]) {
    const sh = C.makeShards(m);
    assert.equal(sh.length, 3);
    for (const [i, j] of [[0, 1], [0, 2], [1, 2], [2, 0]]) assert.equal(C.joinShards(sh[i], sh[j]), m);
    assert.equal(C.joinShards(sh[0], sh[0]), null);
    assert.notEqual(sh[0].split(' ').slice(1).join(' '), m);
  }
});

test('units', () => {
  assert.equal(C.parseUnits('1.5', 9), 1500000000n); assert.equal(C.parseUnits('.000000001', 9), 1n);
  assert.equal(C.parseUnits('1.0000000001', 9), null); assert.equal(C.parseUnits('abc', 9), null); assert.equal(C.parseUnits('', 9), null);
  assert.equal(C.formatUnits(1500000000n, 9), '1.5'); assert.equal(C.formatUnits(10n ** 18n, 18), '1'); assert.equal(C.formatUnits(1n, 18), '0');
});

test('free nodes: account reads go out 10 at a time', async () => {
  const S = await import('../src/sol.js');
  const sizes = [];
  const fetchFn = async (_u, o) => { const { params } = JSON.parse(o.body); sizes.push(params[0].length); if (params[0].length > 10) return { ok: false, status: 403, json: async () => ({}) }; return { ok: true, json: async () => ({ result: { value: params[0].map(() => null) } }) }; };
  const addrs = Array.from({ length: 23 }, (_, i) => S.solAddress(new Uint8Array(32).fill(i + 1)));
  const out = await S.solRpc('https://x', fetchFn).multi(addrs);
  assert.equal(out.length, 23);
  assert.deepEqual(sizes, [10, 10, 3]);
});

test('a transaction\'s accounts include the ones its lookup tables pull in', async () => {
  const S = await import('../src/sol.js');
  const { base58 } = await import('@scure/base');
  const a = (n) => S.solAddress(new Uint8Array(32).fill(n));
  const table = a(50), inTable = [a(60), a(61), a(62)];
  const data = new Uint8Array(56 + 32 * 3); inTable.forEach((x, i) => data.set(base58.decode(x), 56 + 32 * i));
  const t = { keys: [a(1), a(2)], lookups: [{ table, writable: 1, readonly: 1, wIdx: [2], rIdx: [0] }] };
  assert.deepEqual(S.txAccounts(t, new Map([[table, data]])), [a(1), a(2), a(62), a(60)]);
  assert.equal(S.txAccounts(t, new Map()), null); // table unreadable: nobody can say what it loads
  assert.equal(S.txAccounts({ ...t, lookups: [{ table, writable: 1, readonly: 0, wIdx: [9], rIdx: [] }] }, new Map([[table, data]])), null);
});

test('finds tokens a wallet received from its recent transactions', async () => {
  const S = await import('../src/sol.js');
  const owner = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', nvda = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh';
  const calls = [];
  const fetchFn = async (_u, o) => {
    const { method, params } = JSON.parse(o.body); calls.push([method, params[1]]);
    if (method === 'getSignaturesForAddress') return { ok: true, json: async () => ({ result: [{ signature: 's2', err: null }, { signature: 'bad', err: { x: 1 } }, { signature: 's1', err: null }] }) };
    if (params[1].maxSupportedTransactionVersion === 1 && params[0] === 's1') return { ok: true, json: async () => ({ error: { message: 'unsupported version' } }) };
    const post = params[0] === 's2'
      ? [{ owner, mint: nvda, uiTokenAmount: { decimals: 8 } }, { owner: 'someoneElse', mint: 'Other', uiTokenAmount: { decimals: 6 } }]
      : [{ owner, mint: nvda, uiTokenAmount: { decimals: 8 } }];
    return { ok: true, json: async () => ({ result: { meta: { postTokenBalances: post } } }) };
  };
  const r = await S.solRpc('https://x', fetchFn).recentMints(owner);
  assert.deepEqual(r, { mints: [{ mint: nvda, decimals: 8 }], newest: 's2' });
  assert.ok(!calls.some(([m, o]) => m === 'getTransaction' && o === undefined));
  assert.equal(calls.filter(([m]) => m === 'getTransaction').length, 3); // s2 once, s1 twice (falls back to version 0), the failed one never
});

test('token list falls back to direct reads when the node refuses to list token accounts', async () => {
  const S = await import('../src/sol.js');
  const { base58, base64 } = await import('@scure/base');
  const owner = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const ata = S.ataOf(owner, mint);
  const d = new Uint8Array(165); d.set(base58.decode(mint), 0); d.set(base58.decode(owner), 32);
  new DataView(d.buffer).setBigUint64(64, 1234567n, true); d[108] = 1;
  const fetchFn = async (_u, o) => {
    const { method, params } = JSON.parse(o.body);
    if (method === 'getTokenAccountsByOwner') return { ok: false, status: 403, json: async () => ({}) };
    const value = params[0].map((a) => (a === ata ? { lamports: 2039280, owner: S.PROGRAM.token, data: [base64.encode(d), 'base64'] } : null));
    return { ok: true, json: async () => ({ result: { value } }) };
  };
  const r = S.solRpc('https://x', fetchFn);
  const toks = await r.tokens(owner, [{ mint, decimals: 6 }]);
  assert.deepEqual(toks.map((t) => [t.mint, t.balance, t.account, t.decimals, t.frozen]), [[mint, 1234567n, ata, 6, false]]);
  await assert.rejects(r.tokens(owner), (e) => e.status === 403);
});

test('bitcoin api: retries a busy server, then uses the backup; a real refusal is not resent', async () => {
  const { esplora } = await import('../src/btc.js');
  const calls = [];
  const res = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  const plan = { 'https://a': [429, 429, 200], 'https://b': [200, 200] };
  const fetchFn = async (url) => {
    const host = url.match(/^https:\/\/[a-z]/)[0]; calls.push(host);
    const s = plan[host].shift(); if (s === undefined) throw new Error('no more');
    return res(s, { chain_stats: { tx_count: 0 }, mempool_stats: { tx_count: 0 } });
  };
  const api = esplora(['https://a', 'https://b'], fetchFn, async () => {});
  await api.address('x');
  assert.deepEqual(calls, ['https://a', 'https://a', 'https://b'], 'busy twice, then the backup');
  await api.address('y');
  assert.equal(calls.at(-1), 'https://b', 'stays on the backup');
  // a 400 (bad address) is a real answer: thrown at once, not retried or resent
  let n = 0;
  const one = esplora(['https://a', 'https://b'], async () => { n++; return res(400, {}); }, async () => {});
  await assert.rejects(one.address('bad'), /api 400/);
  assert.equal(n, 1);
  // a server that can't be reached at all: retried once, then the backup
  const seen = [];
  const down = esplora(['https://a', 'https://b'], async (u) => { seen.push(u[8]); if (u.startsWith('https://a')) throw new TypeError('Failed to fetch'); return res(200, 'ok'); }, async () => {});
  await down.address('z');
  assert.deepEqual(seen, ['a', 'a', 'b']);
});
