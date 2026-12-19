// Bitcoin: BIP-84 native SegWit (P2WPKH). Each address shows only a hash of its key
// until it spends, so the wallet never reuses addresses and spends exposed coins first.
import * as btc from '@scure/btc-signer';
import { HDKey } from '@scure/bip32';
import { hex } from '@scure/base';

export const BTC = { sym: 'BTC', decimals: 8, dust: 546n };
export const NETWORKS = { main: btc.NETWORK, test: btc.TEST_NETWORK }; // test = signet (tb1…)
export const btcPath = (net, chain, i) => `m/84'/${net === 'main' ? 0 : 1}'/0'/${chain}/${i}`;

export function btcKey(seed, net, chain, i) {
  const k = HDKey.fromMasterSeed(seed).derive(btcPath(net, chain, i));
  return { priv: k.privateKey, pub: k.publicKey, address: btc.p2wpkh(k.publicKey, NETWORKS[net]).address, chain, i };
}
export function outScript(address, net) {
  try { return btc.OutScript.encode(btc.Address(NETWORKS[net]).decode(address)); } catch { return null; }
}
export const validBtcAddress = (a, net) => typeof a === 'string' && a.length < 100 && !!outScript(a.trim(), net);

// virtual size of each output type, for fee estimates
// A burn: OP_RETURN can never be spent, so coins put there are provably gone.
export const BURN_SCRIPT = btc.Script.encode(['RETURN', new TextEncoder().encode('void burn')]);
function outVsize(script) {
  if (script[0] === 0x6a) return 9 + script.length;
  const t = btc.OutScript.decode(script).type;
  return { wpkh: 31, tr: 43, wsh: 43, sh: 32, pkh: 34 }[t] ?? 43;
}
export const IN_VSIZE = 68, OVERHEAD = 11;

// Picks coins (already-exposed addresses first, then largest), builds and signs.
// utxos: [{ txid, vout, value(bigint), key: {priv, pub}, exposed }]
export function buildSend({ utxos, to, amount, feeRate, changeAddress, net, sweep = false, burn = false }) {
  const n = NETWORKS[net], toScript = burn ? BURN_SCRIPT : outScript(to, net);
  if (!toScript) throw new Error('bad address');
  const rate = BigInt(Math.max(1, Math.ceil(feeRate)));
  const pool = [...utxos].sort((a, b) => (b.exposed - a.exposed) || (b.value > a.value ? 1 : b.value < a.value ? -1 : 0));
  const chosen = []; let total = 0n;
  const fee = (ins, outs) => BigInt(OVERHEAD + ins * IN_VSIZE) * rate + outs * rate;
  const destV = BigInt(outVsize(toScript)), changeV = 31n;
  let send = amount, change = 0n, f = 0n;
  if (sweep) {
    chosen.push(...pool); total = pool.reduce((s, u) => s + u.value, 0n);
    f = fee(chosen.length, destV); send = total - f;
    if (send < (burn ? 1n : BTC.dust)) throw new Error('too small to cover the fee');
  } else {
    for (const u of pool) {
      chosen.push(u); total += u.value;
      f = fee(chosen.length, destV + changeV);
      if (total >= amount + f) break;
    }
    if (total < amount + f) throw new Error('not enough BTC (incl. fee)');
    change = total - amount - f;
    if (change < BTC.dust) { f += change; change = 0n; } // dust goes to the miner
    if (!burn && amount < BTC.dust) throw new Error('amount below dust (546 sats)');
  }
  const tx = new btc.Transaction({ allowUnknownOutputs: burn });
  for (const u of chosen) tx.addInput({ txid: u.txid, index: u.vout, witnessUtxo: { script: btc.p2wpkh(u.key.pub, n).script, amount: u.value } });
  tx.addOutput({ script: toScript, amount: send });
  if (change > 0n) tx.addOutputAddress(changeAddress, change, n);
  chosen.forEach((u, i) => tx.signIdx(u.key.priv, i));
  tx.finalize();
  return { hex: tx.hex, txid: tx.id, fee: f, vsize: tx.vsize, send, change, inputs: chosen.length };
}

// Esplora API (mempool.space and blockstream.info speak it)
// bases: one Esplora API address, or a list tried in order. A busy server ("too many requests",
// a 5xx, or no answer) is retried once, then the next one takes over for the rest of this client's life,
// so one hiccup on mempool.space doesn't make bitcoin "unreachable".
export function esplora(bases, fetchFn = (...a) => fetch(...a), wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const list = (Array.isArray(bases) ? bases : [bases]).filter(Boolean);
  let at = 0;
  const busy = (s) => s === 429 || s >= 500;
  const get = async (path, text) => {
    let last;
    for (let k = at; k < list.length; k++) {
      for (let tries = 0; tries < 2; tries++) {
        let r;
        try { r = await fetchFn(list[k] + path); } catch (e) { last = e; if (tries === 0) { await wait(700); continue; } break; }
        if (r.ok) { at = k; return text ? r.text() : r.json(); }
        last = new Error(`api ${r.status}`);
        if (!busy(r.status)) throw last; // a real answer (bad address, not found): don't ask elsewhere
        if (tries === 0) await wait(r.status === 429 ? 1500 : 700);
      }
    }
    throw last || new Error('no bitcoin api');
  };
  return {
    address: (a) => get(`/address/${a}`),
    utxos: (a) => get(`/address/${a}/utxo`),
    status: (txid) => get(`/tx/${txid}/status`),
    async feeRate() {
      let v;
      try { const f = await get('/v1/fees/recommended'); v = f.halfHourFee || f.fastestFee; }
      catch { const f = await get('/fee-estimates'); v = Math.ceil(f['3'] || f['6'] || 2); }
      // a broken or hostile fee API could make every send pay a fortune: refuse silly rates
      if (!(v > 0) || v > 1000) throw new Error(`bitcoin fee rate looks wrong (${v} sat/vB)`);
      return v;
    },
    // sent to one server; only if it can't be reached at all (or is busy) is the next one tried.
    // A refusal of the transaction itself is reported as is, never resent elsewhere.
    async broadcast(txHex) {
      let last;
      for (let k = at; k < list.length; k++) {
        let r;
        try { r = await fetchFn(list[k] + '/tx', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: txHex }); } catch (e) { last = e; continue; }
        const body = await r.text();
        if (r.ok) return body.trim();
        last = new Error(body.slice(0, 160) || `api ${r.status}`);
        if (!busy(r.status)) throw last;
      }
      throw last || new Error('no bitcoin api');
    },
  };
}

// Walks receive (0) and change (1) addresses until `gap` unused in a row.
export async function scan(seed, net, api, gap = 5) {
  const used = [], next = {};
  for (const chain of [0, 1]) {
    let empty = 0;
    for (let i = 0; empty < gap && i < 200; i++) {
      const k = btcKey(seed, net, chain, i), a = await api.address(k.address);
      const cs = a.chain_stats, ms = a.mempool_stats;
      const txs = cs.tx_count + ms.tx_count;
      if (!txs) { if (next[chain] == null) next[chain] = i; empty++; continue; }
      empty = 0;
      const balance = BigInt(cs.funded_txo_sum - cs.spent_txo_sum + ms.funded_txo_sum - ms.spent_txo_sum);
      used.push({ ...k, balance, exposed: cs.spent_txo_count + ms.spent_txo_count > 0 });
    }
  }
  return { used, nextReceive: next[0] ?? 0, nextChange: next[1] ?? 0, balance: used.reduce((s, u) => s + u.balance, 0n) };
}
export { hex };
