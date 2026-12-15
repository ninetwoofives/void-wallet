// Pyth price feed accounts: address derivation and decoding, checked against
// real accounts read from Solana mainnet (test/fixtures/pyth-mainnet-sol-bonk.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { base64 } from '@scure/base';
import * as P from '../src/pyth.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/pyth-mainnet-sol-bonk.json', import.meta.url)));
const acct = (a) => ({ lamports: BigInt(a.lamports), owner: a.owner, data: base64.decode(a.data[0]) });
const [sol, bonk] = fx.value.map(acct);

test('feed accounts derive to the live mainnet addresses', () => {
  assert.equal(P.ACCOUNTS.solana, '7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE');
  assert.deepEqual(fx.accounts, [P.ACCOUNTS.solana, P.ACCOUNTS.bonk]);
});

test('decodes a real PriceUpdateV2 and rejects the wrong feed or owner', () => {
  const p = P.decode(sol, P.FEEDS.solana);
  assert.ok(p.full); assert.ok(p.usd > 1 && p.usd < 10000, String(p.usd)); assert.ok(p.conf / p.usd < 0.01);
  assert.equal(P.decode(sol, P.FEEDS.ethereum), null);
  assert.equal(P.decode({ ...sol, owner: '11111111111111111111111111111111' }, P.FEEDS.solana), null);
});

test('prices() keeps fresh, tight prices and drops stale ones', async () => {
  const solTime = P.decode(sol, P.FEEDS.solana).time;
  const rpc = { multi: async (addrs) => addrs.map((a) => (a === P.ACCOUNTS.solana ? sol : a === P.ACCOUNTS.bonk ? bonk : null)) };
  const fresh = await P.prices(rpc, ['solana', 'bonk', 'ethereum'], solTime + 10);
  assert.ok(fresh.solana > 0);
  assert.equal(fresh.bonk, undefined, 'the bonk feed was weeks old on mainnet');
  assert.equal(fresh.ethereum, undefined);
  assert.deepEqual(await P.prices(rpc, ['solana'], solTime + P.MAX_AGE + 1), {});
});
