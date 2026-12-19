// Swaps: Jupiter on Solana, KyberSwap on the EVM chains. Both are mainnet-only aggregators.
import { base64 } from '@scure/base';

export const WSOL = 'So11111111111111111111111111111111111111112';
export const ETH_NATIVE = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE'; // the usual stand-in address for native ETH
export const SLIPPAGES = [50, 100, 300];
export const JUP_PROGRAM = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
// KyberSwap's MetaAggregationRouterV2 on Ethereum. A build that points anywhere else is refused.
export const KYBER_ROUTER = '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5';

async function json(r) {
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { throw new Error(`swap api ${r.status}`); }
  if (!r.ok) throw new Error(j.error || j.message || `swap api ${r.status}`);
  return j;
}

// Jupiter: the keyless lite host, or api.jup.ag with a free key from developers.jup.ag.
export function jupiter(key, fetchFn = (...a) => fetch(...a)) {
  const base = key ? 'https://api.jup.ag/swap/v1' : 'https://lite-api.jup.ag/swap/v1';
  const headers = { 'content-type': 'application/json', ...(key ? { 'x-api-key': key } : {}) };
  return {
    // feeBps > 0 asks Jupiter to keep that share of the output for the fee account given to transaction()
    async quote({ inputMint, outputMint, amount, slippageBps, feeBps = 0 }) {
      const q = new URLSearchParams({ inputMint, outputMint, amount: String(amount), slippageBps: String(slippageBps), restrictIntermediateTokens: 'true', ...(feeBps ? { platformFeeBps: String(feeBps) } : {}) });
      const j = await json(await fetchFn(`${base}/quote?${q}`, { headers }));
      if (!j.outAmount) throw new Error('no route');
      if (feeBps && (Number(j.platformFee?.feeBps) !== feeBps)) throw new Error('swap fee not applied');
      if (!feeBps && j.platformFee && Number(j.platformFee.feeBps)) throw new Error('unexpected swap fee');
      return { raw: j, feeBps, feeAmount: feeBps ? BigInt(j.platformFee.amount || 0) : 0n, inAmount: BigInt(j.inAmount), outAmount: BigInt(j.outAmount), minOut: BigInt(j.otherAmountThreshold), impact: Number(j.priceImpactPct || 0) * 100,
        route: [...new Set((j.routePlan || []).map((r) => r.swapInfo?.label).filter(Boolean))].join(' → ') || 'jupiter' };
    },
    async transaction(quote, user, feeAccount) {
      if (!!quote.feeBps !== !!feeAccount) throw new Error('fee account mismatch');
      const j = await json(await fetchFn(`${base}/swap`, { method: 'POST', headers, body: JSON.stringify({
        quoteResponse: quote.raw, userPublicKey: user, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true, ...(feeAccount ? { feeAccount } : {}),
        prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: 1_000_000, priorityLevel: 'medium' } },
      }) }));
      if (!j.swapTransaction) throw new Error('no swap transaction');
      return base64.decode(j.swapTransaction);
    },
  };
}

// KyberSwap aggregator on Ethereum mainnet. Sends no key, only a client name.
export function kyber(fetchFn = (...a) => fetch(...a), chain = 'ethereum') {
  if (!/^[a-z]+$/.test(chain)) throw new Error('bad chain');
  const base = `https://aggregator-api.kyberswap.com/${chain}/api/v1`, headers = { 'content-type': 'application/json', 'x-client-id': 'void-wallet' };
  return {
    // fee = { bps, receiver }: KyberSwap keeps bps of the input and sends it to receiver
    async quote({ tokenIn, tokenOut, amount, fee }) {
      const q = new URLSearchParams({ tokenIn, tokenOut, amountIn: String(amount),
        ...(fee ? { feeAmount: String(fee.bps), isInBps: 'true', chargeFeeBy: 'currency_in', feeReceiver: fee.receiver } : {}) });
      const j = await json(await fetchFn(`${base}/routes?${q}`, { headers }));
      if (j.code !== 0 || !j.data?.routeSummary) throw new Error(j.message || 'no route');
      const s = j.data.routeSummary, x = s.extraFee || {};
      // the route must carry exactly the fee asked for, or none at all
      const charged = !!(x.feeAmount && Number(x.feeAmount));
      if (fee ? !(charged && Number(x.feeAmount) === fee.bps && x.isInBps === true && x.chargeFeeBy === 'currency_in' && String(x.feeReceiver).toLowerCase() === fee.receiver.toLowerCase()) : charged) throw new Error('swap fee mismatch');
      if (BigInt(s.amountIn) !== BigInt(amount)) throw new Error('swap amount mismatch');
      const ins = Number(s.amountInUsd || 0), outs = Number(s.amountOutUsd || 0);
      return { raw: s, feeBps: fee ? fee.bps : 0, feeAmount: fee ? (BigInt(amount) * BigInt(fee.bps)) / 10000n : 0n, router: j.data.routerAddress, inAmount: BigInt(s.amountIn), outAmount: BigInt(s.amountOut), impact: ins > 0 ? Math.max(0, ((ins - outs) / ins) * 100) : 0,
        route: [...new Set((s.route || []).flat().map((h) => h.exchange).filter(Boolean))].join(' → ') || 'kyberswap' };
    },
    async transaction(quote, user, slippageBps) {
      const j = await json(await fetchFn(`${base}/route/build`, { method: 'POST', headers, body: JSON.stringify({
        routeSummary: quote.raw, sender: user, recipient: user, slippageTolerance: slippageBps, deadline: Math.floor(Date.now() / 1000) + 1200,
      }) }));
      if (j.code !== 0 || !j.data?.data) throw new Error(j.message || 'build failed');
      const d = j.data;
      return { to: d.routerAddress, data: d.data, value: BigInt(d.transactionValue || 0), gas: BigInt(d.gas || 0), outAmount: BigInt(d.amountOut) };
    },
  };
}

// ---------- market data: Jupiter's token list (Solana mainnet) ----------
// Prices, 24h change and safety facts for any Solana token. No key, no
// account. A token's picture is only its address here: the wallet decides whether to load it.
const TOK_BASE = 'https://lite-api.jup.ag/tokens/v2';
export function slimToken(t) {
  const a = t.audit || {};
  return {
    mint: t.id, sym: t.symbol || '?', name: t.name || '', decimals: t.decimals, program: t.tokenProgram,
    price: t.usdPrice ?? null, ch: { m5: t.stats5m?.priceChange ?? null, h1: t.stats1h?.priceChange ?? null, h6: t.stats6h?.priceChange ?? null, h24: t.stats24h?.priceChange ?? null },
    vol24: (t.stats24h?.buyVolume || 0) + (t.stats24h?.sellVolume || 0), mcap: t.mcap ?? null, liq: t.liquidity ?? null, holders: t.holderCount ?? null,
    verified: !!t.isVerified, organic: t.organicScoreLabel || '', mintOff: a.mintAuthorityDisabled, freezeOff: a.freezeAuthorityDisabled, top: a.topHoldersPercentage ?? null,
    created: t.createdAt || t.firstPool?.createdAt || null,
    icon: /^https:\/\/[^\s"'<>]+$/.test(t.icon || '') ? t.icon : '',
  };
}
export function jupTokens(fetchFn = (...a) => fetch(...a)) {
  const get = async (path) => { const r = await fetchFn(TOK_BASE + path); if (!r.ok) throw new Error('market ' + r.status); return (await r.json()).map(slimToken); };
  return {
    search: (q) => get('/search?query=' + encodeURIComponent(q.trim().slice(0, 64))),
    top: (kind = 'toporganicscore', limit = 25) => get(`/${kind}/24h?limit=${limit}`),
    byMints: (mints) => (mints.length ? get('/search?query=' + mints.slice(0, 50).join(',')) : Promise.resolve([])),
  };
}
/** Plain-words safety notes for a token: [ok, text]. */
export function tokenFlags(t) {
  const f = [];
  f.push(t.verified ? [true, 'verified by jupiter'] : [false, 'not verified · could be a copy']);
  if (t.mintOff === false) f.push([false, 'creator can still mint more']);
  else if (t.mintOff) f.push([true, 'supply is fixed']);
  if (t.freezeOff === false) f.push([false, 'creator can freeze your tokens']);
  else if (t.freezeOff) f.push([true, "can't be frozen"]);
  if (t.liq != null) f.push(t.liq >= 250_000 ? [true, 'deep liquidity'] : [false, `thin liquidity · $${Math.round(t.liq).toLocaleString('en-US')}`]);
  if (t.top != null && t.top > 50) f.push([false, `top holders own ${t.top.toFixed(0)}%`]);
  return f;
}
