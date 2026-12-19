// Where you entered a coin: your average buy price, from your own trades.
// Average cost: a buy adds its amount and its dollar cost; a sale takes away its share of both,
// so the entry price stays the same after a partial sale. Network fees and the deposits that open
// token accounts are not part of the price.

// Trades are kept per coin: { d: decimals, qty: raw units (string), cost: USD, trades: [{ t, side, px, sig }], seen: [sig] }
export function applyTrade(pos, { side, qty, usd, t, sig, decimals }) {
  const p = pos ? { ...pos, trades: [...(pos.trades || [])], seen: [...(pos.seen || [])] } : { d: decimals, qty: '0', cost: 0, trades: [], seen: [] };
  if (sig && p.seen.includes(sig)) return p;
  const q = BigInt(p.qty), n = BigInt(qty);
  if (n <= 0n || !(usd >= 0)) return p;
  const units = Number(n) / 10 ** p.d;
  if (side === 'buy') { p.qty = String(q + n); p.cost += usd; }
  else if (q > 0n) { const sold = n > q ? q : n; p.cost -= p.cost * (Number(sold) / Number(q)); p.qty = String(q - sold); if (p.qty === '0') p.cost = 0; }
  else return p; // a sale of coins with no known buy: nothing to average
  p.trades.push({ t, side, px: units ? usd / units : 0, sig: sig || '' });
  if (p.trades.length > 30) p.trades.splice(0, p.trades.length - 30);
  if (sig) { p.seen.push(sig); if (p.seen.length > 200) p.seen.splice(0, p.seen.length - 200); }
  return p;
}

// { px, qty (whole coins), cost } or null when there's nothing bought left
export function entryOf(pos) {
  if (!pos || BigInt(pos.qty || 0) <= 0n || !(pos.cost > 0)) return null;
  const qty = Number(BigInt(pos.qty)) / 10 ** pos.d;
  return { px: pos.cost / qty, qty, cost: pos.cost };
}

// profit or loss on the coins the entry covers, at today's price
export function pnl(e, price, balanceCoins) {
  if (!e || !(price > 0)) return null;
  const q = Math.min(e.qty, balanceCoins ?? e.qty);
  const usd = (price - e.px) * q;
  return { usd, pct: ((price - e.px) / e.px) * 100, coins: q };
}

const WSOL = 'So11111111111111111111111111111111111111112';
const STABLE = new Set(['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']); // USDC, USDT

// One Solana transaction (getTransaction, json or jsonParsed) → the trade it made for `mint`, seen from `owner`:
// { side, qty (raw, string), paid: { sol } | { usd }, t, sig } or null when it wasn't a buy or sale of that coin
// against SOL, USDC or USDT (a transfer in or out, or a swap for another coin).
export function tradeFromTx(res, owner, mint) {
  const m = res?.meta, msg = res?.transaction?.message;
  if (!m || m.err || !msg) return null;
  const keys = (msg.accountKeys || []).map((k) => (typeof k === 'string' ? k : k.pubkey)).concat(m.loadedAddresses?.writable || [], m.loadedAddresses?.readonly || []);
  const mine = (list) => (list || []).filter((b) => b.owner === owner);
  const pre = mine(m.preTokenBalances), post = mine(m.postTokenBalances);
  const delta = new Map(), opened = new Set();
  for (const b of post) delta.set(b.mint, (delta.get(b.mint) || 0n) + BigInt(b.uiTokenAmount.amount));
  for (const b of pre) delta.set(b.mint, (delta.get(b.mint) || 0n) - BigInt(b.uiTokenAmount.amount));
  for (const b of post) if (!pre.some((x) => x.accountIndex === b.accountIndex)) opened.add(b.accountIndex);
  const d = delta.get(mint) || 0n;
  if (d === 0n) return null;
  const others = [...delta.entries()].filter(([k, v]) => v !== 0n && k !== mint && k !== WSOL && !STABLE.has(k));
  if (others.length) return null; // coin for coin: no dollar price in it
  const side = d > 0n ? 'buy' : 'sell', qty = (d > 0n ? d : -d).toString();
  const t = (res.blockTime || 0) * 1000, sig = res.transaction.signatures?.[0] || '';
  const stable = [...delta.entries()].filter(([k, v]) => STABLE.has(k) && v !== 0n);
  if (stable.length) { // paid or received in dollars (6 decimals for both)
    const usd = Number(stable.reduce((s, [, v]) => s + v, 0n)) / 1e6;
    if ((side === 'buy' && usd < 0) || (side === 'sell' && usd > 0)) return { side, qty, paid: { usd: Math.abs(usd) }, t, sig };
  }
  // in SOL: the owner's SOL change, less the network fee, less deposits into token accounts it opened here
  const oi = keys.indexOf(owner);
  if (oi < 0) return null;
  let lam = BigInt(m.postBalances[oi]) - BigInt(m.preBalances[oi]);
  if (oi === 0) lam += BigInt(m.fee || 0);
  for (const i of opened) lam += BigInt(m.postBalances[i] || 0);
  lam += delta.get(WSOL) || 0n; // SOL left wrapped in a token account
  if ((side === 'buy' && lam >= 0n) || (side === 'sell' && lam <= 0n)) return null;
  return { side, qty, paid: { sol: Number(lam < 0n ? -lam : lam) / 1e9 }, t, sig };
}
