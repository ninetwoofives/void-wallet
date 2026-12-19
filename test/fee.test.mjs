// The 0.5% swap fee: what gets asked of Jupiter and KyberSwap, and that a
// route carrying any other fee (or a fee nobody asked for) is refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as SW from '../src/swap.js';
import { FEE } from '../src/fee.js';

const reply = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body });
const RECV = '0x000000000000000000000000000000000000bEEF';
const kyberRoute = (extraFee, amountIn = '1000') => ({ code: 0, data: { routerAddress: SW.KYBER_ROUTER, routeSummary: { amountIn, amountOut: '995', amountInUsd: '1', amountOutUsd: '0.99', route: [], extraFee } } });

test('fee: 0.5%, paid to valid addresses', async () => {
  const { base58 } = await import('@scure/base');
  const E = await import('../src/eth.js');
  assert.equal(FEE.bps, 50);
  assert.equal(base58.decode(FEE.sol).length, 32);
  assert.equal(E.checksum(FEE.evm), FEE.evm); // written with its checksum, so a typo can't slip in
});

test('kyberswap: asks for 50 bps on the input, paid to the receiver', async () => {
  let url;
  const k = SW.kyber(async (u) => { url = new URL(u); return reply(kyberRoute({ feeAmount: '50', chargeFeeBy: 'currency_in', isInBps: true, feeReceiver: RECV.toLowerCase() })); }, 'base');
  const q = await k.quote({ tokenIn: SW.ETH_NATIVE, tokenOut: RECV, amount: 1000n, fee: { bps: 50, receiver: RECV } });
  assert.equal(url.searchParams.get('feeAmount'), '50');
  assert.equal(url.searchParams.get('isInBps'), 'true');
  assert.equal(url.searchParams.get('chargeFeeBy'), 'currency_in');
  assert.equal(url.searchParams.get('feeReceiver'), RECV);
  assert.equal(q.feeBps, 50);
  assert.equal(q.feeAmount, 5n);
});

test('kyberswap: a route with a different fee, receiver or amount is refused', async () => {
  const fee = { bps: 50, receiver: RECV };
  const bad = [
    { feeAmount: '500', chargeFeeBy: 'currency_in', isInBps: true, feeReceiver: RECV },
    { feeAmount: '50', chargeFeeBy: 'currency_in', isInBps: true, feeReceiver: '0x000000000000000000000000000000000000dead' },
    { feeAmount: '50', chargeFeeBy: 'currency_out', isInBps: true, feeReceiver: RECV },
    { feeAmount: '50', chargeFeeBy: 'currency_in', isInBps: false, feeReceiver: RECV },
    { feeAmount: '', chargeFeeBy: '', isInBps: false, feeReceiver: '' },
  ];
  for (const x of bad) await assert.rejects(SW.kyber(async () => reply(kyberRoute(x)), 'base').quote({ tokenIn: SW.ETH_NATIVE, tokenOut: RECV, amount: 1000n, fee }), /fee mismatch/);
  // a fee nobody asked for
  await assert.rejects(SW.kyber(async () => reply(kyberRoute({ feeAmount: '50', chargeFeeBy: 'currency_in', isInBps: true, feeReceiver: RECV })), 'base').quote({ tokenIn: SW.ETH_NATIVE, tokenOut: RECV, amount: 1000n }), /fee mismatch/);
  // the route must spend exactly the amount asked
  await assert.rejects(SW.kyber(async () => reply(kyberRoute({ feeAmount: '50', chargeFeeBy: 'currency_in', isInBps: true, feeReceiver: RECV }, '2000')), 'base').quote({ tokenIn: SW.ETH_NATIVE, tokenOut: RECV, amount: 1000n, fee }), /amount mismatch/);
  // no fee asked, none charged: fine
  const q = await SW.kyber(async () => reply(kyberRoute({ feeAmount: '', chargeFeeBy: '', isInBps: false, feeReceiver: '' })), 'base').quote({ tokenIn: SW.ETH_NATIVE, tokenOut: RECV, amount: 1000n });
  assert.equal(q.feeAmount, 0n);
});

test('jupiter: platformFeeBps on the quote, feeAccount on the swap, and they must match', async () => {
  const calls = [];
  const quote = { inAmount: '100', outAmount: '995', otherAmountThreshold: '990', priceImpactPct: '0', routePlan: [], platformFee: { amount: '5', feeBps: 50 } };
  const fetchFn = async (u, o) => { calls.push({ u: new URL(u), body: o?.body && JSON.parse(o.body) }); return reply(u.includes('/quote') ? quote : { swapTransaction: 'AA==' }); };
  const j = SW.jupiter(undefined, fetchFn);
  const q = await j.quote({ inputMint: 'a', outputMint: 'b', amount: 100n, slippageBps: 50, feeBps: 50 });
  assert.equal(calls[0].u.searchParams.get('platformFeeBps'), '50');
  assert.equal(q.feeAmount, 5n);
  await j.transaction(q, 'user', 'feeacct');
  assert.equal(calls[1].body.feeAccount, 'feeacct');
  await assert.rejects(j.transaction(q, 'user'), /fee account mismatch/);
  // quote that ignores the asked fee, or adds one unasked
  await assert.rejects(SW.jupiter(undefined, async () => reply({ ...quote, platformFee: null })).quote({ inputMint: 'a', outputMint: 'b', amount: 100n, slippageBps: 50, feeBps: 50 }), /not applied/);
  await assert.rejects(SW.jupiter(undefined, async () => reply(quote)).quote({ inputMint: 'a', outputMint: 'b', amount: 100n, slippageBps: 50 }), /unexpected swap fee/);
});
