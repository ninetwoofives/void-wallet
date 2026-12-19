// Entry price: average cost, and reading buys and sales out of Solana transactions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTrade, entryOf, pnl, tradeFromTx } from '../src/entry.js';

const ME = 'Me11111111111111111111111111111111111111111', POOL = 'Poo1111111111111111111111111111111111111111';
const COIN = 'Coin111111111111111111111111111111111111111', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const tb = (accountIndex, owner, mint, amount, decimals = 8) => ({ accountIndex, owner, mint, uiTokenAmount: { amount: String(amount), decimals } });

test('average cost: buys average, a partial sale keeps the entry, selling out clears it', () => {
  let p = applyTrade(null, { side: 'buy', qty: 100_000_000n, usd: 100, t: 1, sig: 'a', decimals: 8 }); // 1 coin for $100
  p = applyTrade(p, { side: 'buy', qty: 100_000_000n, usd: 200, t: 2, sig: 'b', decimals: 8 });     // 1 coin for $200
  assert.equal(entryOf(p).px, 150);
  p = applyTrade(p, { side: 'buy', qty: 100_000_000n, usd: 999, t: 2, sig: 'b', decimals: 8 });     // same transaction again: ignored
  assert.equal(entryOf(p).px, 150);
  p = applyTrade(p, { side: 'sell', qty: 50_000_000n, usd: 90, t: 3, sig: 'c', decimals: 8 });
  assert.equal(entryOf(p).px, 150); assert.equal(entryOf(p).qty, 1.5);
  assert.deepEqual(pnl(entryOf(p), 160, 1.5), { usd: 15, pct: (10 / 150) * 100, coins: 1.5 });
  p = applyTrade(p, { side: 'sell', qty: 900_000_000n, usd: 1, t: 4, sig: 'd', decimals: 8 });
  assert.equal(entryOf(p), null);
  assert.deepEqual(p.trades.map((x) => x.side), ['buy', 'buy', 'sell', 'sell']);
});

test('a SOL buy: price is the SOL that went into the pool, not the fee or the new accounts\' deposits', () => {
  // like a real Jupiter buy: SOL wrapped in a temporary account and closed, a USDC hop, two new token accounts opened
  const res = {
    blockTime: 1797640702, transaction: { signatures: ['buy1'], message: { accountKeys: [ME, 'Tmp', 'UsdcAcct', 'CoinAcct', POOL] } },
    meta: {
      err: null, fee: 9235,
      preBalances: [85_073_334 + 0, 0, 0, 0, 5e9], postBalances: [85_073_334 - 77_627_569, 0, 754_475, 790_525, 5e9 + 76_073_334],
      preTokenBalances: [tb(4, POOL, COIN, 1e9)],
      postTokenBalances: [tb(2, ME, USDC, 0, 6), tb(3, ME, COIN, 3_171_478), tb(4, POOL, COIN, 1e9 - 3_171_478)],
    },
  };
  assert.deepEqual(tradeFromTx(res, ME, COIN), { side: 'buy', qty: '3171478', paid: { sol: 0.076073334 }, t: 1797640702000, sig: 'buy1' });
});

test('a USDC sale, a plain transfer in, and a coin-for-coin swap', () => {
  const base = (pre, post, bal = [1e9, 1e9]) => ({ blockTime: 10, transaction: { signatures: ['s'], message: { accountKeys: [ME, POOL] } }, meta: { err: null, fee: 5000, preBalances: bal, postBalances: [bal[0] - 5000, bal[1]], preTokenBalances: pre, postTokenBalances: post } });
  const sale = base([tb(2, ME, COIN, 200), tb(3, ME, USDC, 0, 6)], [tb(2, ME, COIN, 50), tb(3, ME, USDC, 4_500_000, 6)]);
  assert.deepEqual(tradeFromTx(sale, ME, COIN), { side: 'sell', qty: '150', paid: { usd: 4.5 }, t: 10000, sig: 's' });
  const gift = base([tb(2, ME, COIN, 0)], [tb(2, ME, COIN, 500)]); // someone sent it: no price
  assert.equal(tradeFromTx(gift, ME, COIN), null);
  const c4c = base([tb(2, ME, COIN, 0), tb(3, ME, 'Other11111111111111111111111111111111111111', 900)], [tb(2, ME, COIN, 500), tb(3, ME, 'Other11111111111111111111111111111111111111', 0)]);
  assert.equal(tradeFromTx(c4c, ME, COIN), null);
  assert.equal(tradeFromTx({ ...sale, meta: { ...sale.meta, err: { x: 1 } } }, ME, COIN), null);
});
