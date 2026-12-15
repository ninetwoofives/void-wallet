// Prices from Pyth's price feed accounts on Solana mainnet, read through the
// wallet's own Solana node. No price company sees you: it's one
// getMultipleAccounts call for public accounts that everyone reads.
// Layout: pyth-crosschain target_chains/solana/pyth_solana_receiver_sdk (PriceUpdateV2).
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, hexToBytes, bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { base58 } from '@scure/base';
import { onCurve } from './sol.js';

export const PUSH_ORACLE = 'pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT';
export const RECEIVER = 'rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ';
// Pyth feed ids (hermes.pyth.network/v2/price_feeds), keyed by the wallet's price ids
export const FEEDS = {
  solana: 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d',
  ethereum: 'ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace',
  bitcoin: 'e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43',
  'usd-coin': 'eaa020c61cc479712813461ce153894a96a6c00b21ed0cfc2798d1f9a9e9c94a',
  tether: '2b89b9dc8fdf9f34709a5b106b472f0f39bb6ca9ce04b0fd7f2e971688e2e53b',
  dai: 'b0948a5e5313200c632b51bb5ca32f6de0d36e9950a942d19751e833f70dabfd',
  bonk: '72b021217ca3fe68922a19aaf990109cb9d84e9ad004b4d2025ad6f529314419',
  'jupiter-exchange-solana': '0a0408d619e9380abad35060f9192039ed5042fa6f82301d0e48bb52be830996',
  binancecoin: '2f95862b045670cd22bee3114c39763a4a08beeb663b145d283c31d7d1101c4f',
  hyperliquid: '4279e31cc369bbcc2faf022b382b080e32a8e689ff20fbc530d2a603eb6cd98b',
};
export const MAX_AGE = 300; // seconds: older prices count as missing
export const MAX_CONF = 0.02; // confidence wider than 2% of the price counts as missing

/** The shard-0 feed account for a feed id: PDA [shard u16 LE, feed id] of the push oracle. */
export function feedAccount(feedHex, shard = 0) {
  const pid = base58.decode(PUSH_ORACLE), id = hexToBytes(feedHex);
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(concatBytes(Uint8Array.of(shard & 255, shard >> 8), id, Uint8Array.of(bump), pid, utf8ToBytes('ProgramDerivedAddress')));
    if (!onCurve(h)) return base58.encode(h);
  }
  throw new Error('no pda');
}
export const ACCOUNTS = Object.fromEntries(Object.entries(FEEDS).map(([k, f]) => [k, feedAccount(f)]));

/** Decode a PriceUpdateV2 account. Returns null if it isn't one for this feed. */
export function decode(acct, feedHex) {
  if (!acct || acct.owner !== RECEIVER) return null;
  const d = acct.data, v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  let o = 8 + 32; // anchor discriminator, write authority
  const level = d[o]; o += level === 0 ? 2 : 1; // Partial{num_signatures} | Full
  if (d.length < o + 84 || bytesToHex(d.subarray(o, o + 32)) !== feedHex) return null;
  o += 32;
  const price = v.getBigInt64(o, true), conf = v.getBigUint64(o + 8, true), expo = v.getInt32(o + 16, true), time = Number(v.getBigInt64(o + 20, true));
  const usd = Number(price) * 10 ** expo, spread = Number(conf) * 10 ** expo;
  return { usd, conf: spread, time, full: level === 1 };
}

/** Prices in USD for the wallet's price ids ({ solana: 142.1, ... }), from one RPC call. */
export async function prices(rpc, ids = Object.keys(FEEDS), now = Date.now() / 1000) {
  const want = ids.filter((k) => FEEDS[k]);
  const accts = await rpc.multi(want.map((k) => ACCOUNTS[k]));
  const out = {};
  want.forEach((k, i) => {
    const p = decode(accts[i], FEEDS[k]);
    if (p && p.full && p.usd > 0 && now - p.time <= MAX_AGE && p.conf / p.usd <= MAX_CONF) out[k] = p.usd;
  });
  return out;
}
