// Chainlink price feeds on Ethereum, read with eth_call through the wallet's own
// Ethereum node. Used only where Pyth's Solana feed is stale (DAI and BNB today).
export const FEEDS = {
  // DAI / USD aggregator proxy, 8 decimals, 1h heartbeat
  dai: '0xAed0c38402a5d19df6E4c03F4E2DceD6e29c1ee9',
  // BNB / USD aggregator proxy, 8 decimals (description() checked: "BNB / USD")
  binancecoin: '0x14e613AC84a31f709eadbdF89C6CC390fDc9540A',
};
export const LATEST_ROUND = '0xfeaf968c'; // latestRoundData()
export const DECIMALS = 8;
export const MAX_AGE = 3 * 3600; // three heartbeats

// latestRoundData -> (roundId, answer, startedAt, updatedAt, answeredInRound)
export function decode(hex, now = Date.now() / 1000) {
  const h = (hex || '').replace(/^0x/, '');
  if (h.length < 64 * 5) return null;
  const word = (i) => BigInt('0x' + h.slice(64 * i, 64 * i + 64));
  const round = word(0), answeredIn = word(4), updatedAt = Number(word(3));
  let answer = word(1);
  if (answer >> 255n) answer -= 1n << 256n; // int256
  if (answer <= 0n || answeredIn < round) return null;
  const age = now - updatedAt;
  if (age > MAX_AGE || age < -300) return null;
  return { usd: Number(answer) / 10 ** DECIMALS, time: updatedAt };
}

export async function prices(rpc, ids = Object.keys(FEEDS), now = Date.now() / 1000) {
  const out = {};
  await Promise.all(ids.filter((id) => FEEDS[id]).map(async (id) => {
    try {
      const r = decode(await rpc.call(FEEDS[id], LATEST_ROUND), now);
      if (r) out[id] = r.usd;
    } catch { /* no price */ }
  }));
  return out;
}
