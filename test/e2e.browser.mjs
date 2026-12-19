// Drives the built extension in Chromium. Nothing here is faked inside the wallet:
//  - Solana RPC is served by LiteSVM (the real runtime + SPL Token / ATA programs), so sends really execute.
//  - Ethereum RPC is a small stateful node: it parses each raw tx with ethers, checks the signer, nonce and
//    balance (value + gas), and applies ETH and ERC-20 transfers.
//  - Bitcoin is an Esplora mock that verifies every input signature with libsecp256k1 before accepting a tx.
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { LiteSVM } from 'litesvm';
import { getTransactionDecoder, lamports } from '@solana/kit';
import { Transaction as EthTx } from 'ethers';
import * as bitcoin from 'bitcoinjs-lib';
import * as ecc from 'tiny-secp256k1';
import { base58, base64 } from '@scure/base';
import { FEE } from '../src/fee.js';
import * as C from '../src/core.js';
import * as S from '../src/sol.js';
import * as E from '../src/eth.js';
import * as Bt from '../src/btc.js';
import * as NFT from '../src/nft.js';
import * as SW from '../src/swap.js';
import * as QV from '../src/vault.js';
import * as CL from '../src/chainlink.js';
let clAsked = 0;
import * as PY from '../src/pyth.js';
import { verifyMessage, verifyTypedData } from 'ethers';
import { ed25519 } from '@noble/curves/ed25519.js';
import { concatBytes } from '@noble/hashes/utils.js';

const { chromium } = createRequire(import.meta.url)('playwright'); // the browser preinstalled on this machine
const EXT = path.resolve('dist'), SHOTS = process.argv[2] || 'shots', PROFILE = '/tmp/void-e2e-profile';
rmSync(PROFILE, { recursive: true, force: true }); mkdirSync(SHOTS, { recursive: true });
const extId = [...createHash('sha256').update(EXT).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
const errors = [], seen = { sol: [], eth: [], btc: [], swap: [] };
const step = (s) => console.log('·', s);
const fail = (m) => { throw new Error(m); };

// ---------------- Solana: LiteSVM per network ----------------
const USDC = { test: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', main: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' };
const GEN = { test: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG', main: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' };
const svm = { test: new LiteSVM().withDefaultPrograms(), main: new LiteSVM().withDefaultPrograms() };
const VAULT_PROG = base58.encode(new Uint8Array(32).fill(88));
svm.test.addProgramFromFile(VAULT_PROG, new URL('../program/dist/void_vault.so', import.meta.url).pathname);
const mints = { test: [USDC.test], main: [USDC.main] };
// the free mainnet node: may refuse to list token accounts, and holds a recent buy of a token the wallet has never seen
const freeNode = { refuseList: false, recent: [] };
function packMint(decimals) { const d = new Uint8Array(82); new DataView(d.buffer).setBigUint64(36, 10n ** 15n, true); d[44] = decimals; d[45] = 1; return d; }
function packTok(mint, owner, amount) { const d = new Uint8Array(165), v = new DataView(d.buffer); d.set(base58.decode(mint), 0); d.set(base58.decode(owner), 32); v.setBigUint64(64, amount, true); d[108] = 1; return d; }
const tokAmount = (net, addr) => { const a = svm[net].getAccount(addr); return a.exists ? new DataView(a.data.buffer, a.data.byteOffset).getBigUint64(64, true) : null; };
for (const net of ['test', 'main']) svm[net].setAccount({ address: USDC[net], data: packMint(6), executable: false, lamports: lamports(10_000_000n), programAddress: S.PROGRAM.token, space: 82n });

const PYTH_USD = { solana: 100, ethereum: 3000, bitcoin: 90000, 'usd-coin': 1, tether: 1, 'jupiter-exchange-solana': 0.5 }; // bonk, dai: no fresh feed, as on mainnet
function pythData(feedHex, usd) {
  const d = new Uint8Array(134), v = new DataView(d.buffer), price = BigInt(Math.round(usd * 1e8)), now = BigInt(Math.floor(Date.now() / 1000));
  d[40] = 1; // verification level: Full
  d.set(Buffer.from(feedHex, 'hex'), 41);
  v.setBigInt64(73, price, true); v.setBigUint64(81, price / 1000n, true); v.setInt32(89, -8, true); v.setBigInt64(93, now, true); v.setBigInt64(101, now - 1n, true);
  return d;
}
function solHandler(net) {
  const vm = svm[net];
  return ({ method, params }) => {
    if (net === 'main' && method === 'getMultipleAccounts') for (const [k, usd] of Object.entries(PYTH_USD)) vm.setAccount({ address: PY.ACCOUNTS[k], data: pythData(PY.FEEDS[k], usd), executable: false, lamports: lamports(2_000_000n), programAddress: PY.RECEIVER, space: 134n });
    switch (method) {
      case 'getGenesisHash': return GEN[net];
      case 'getBalance': return { context: { slot: 1 }, value: Number(vm.getBalance(params[0]) ?? 0n) };
      case 'getLatestBlockhash': return { context: { slot: 1 }, value: { blockhash: vm.latestBlockhash(), lastValidBlockHeight: 1000 } };
      case 'getAccountInfo': { const a = vm.getAccount(params[0]); return { context: { slot: 1 }, value: a.exists ? { owner: a.programAddress, lamports: Number(a.lamports), data: ['', 'base64'], executable: !!a.executable } : null }; }
      case 'getMinimumBalanceForRentExemption': return Number(vm.minimumBalanceForRentExemption(BigInt(params[0])));
      case 'getSignaturesForAddress': return net === 'main' ? freeNode.recent.map((r) => ({ signature: r.sig, err: null })) : [];
      case 'getTransaction': {
        const r = freeNode.recent.find((x) => x.sig === params[0]);
        if (!r) return null;
        const bal = { owner: r.owner, mint: r.mint, accountIndex: 1, uiTokenAmount: { amount: String(r.amount), decimals: r.decimals } };
        return { blockTime: r.time, transaction: { signatures: [r.sig], message: { accountKeys: [r.owner, S.ataOf(r.owner, r.mint), POOL] } },
          meta: { err: null, fee: 5000, preBalances: [3_000_000_000, 0, 1e9], postBalances: [3_000_000_000 - r.paid - 5000 - 2_039_280, 2_039_280, 1e9 + r.paid], preTokenBalances: [], postTokenBalances: [bal] } };
      }
      case 'getRecentPrioritizationFees': return [{ slot: 1, prioritizationFee: 0 }, { slot: 2, prioritizationFee: 1000 }, { slot: 3, prioritizationFee: 2000 }];
      case 'getTokenAccountsByOwner': {
        if (net === 'main' && freeNode.refuseList) throw new Error('Indexed requests require a personal token');
        const owner = params[0], prog = params[1].programId;
        return { context: { slot: 1 }, value: mints[net].map((m) => [m, S.ataOf(owner, m, prog)]).filter(([, ata]) => vm.getAccount(ata).exists)
          .map(([m, ata]) => ({ pubkey: ata, account: { data: { parsed: { info: { mint: m, owner, state: 'initialized', tokenAmount: { amount: String(tokAmount(net, ata)), decimals: vm.getAccount(m).data[44] } } } } } })) };
      }
      case 'simulateTransaction': {
        // like a real node with sigVerify:false: unsigned slots get filler, signatures are not checked
        const raw = Uint8Array.from(base64.decode(params[0]));
        const pt = S.parseTx(raw);
        // like every real node: no more watched accounts than the transaction has
        const nAcc = pt.keys.length + pt.lookups.reduce((s, l) => s + l.writable + l.readonly, 0), asked = params[1]?.accounts?.addresses?.length || 0;
        if (asked > nAcc) throw new Error(`Too many accounts provided; max ${nAcc}`);
        for (let i = 0; i < pt.nSig; i++) { const o = pt.sigOff + 64 * i; if (raw.slice(o, o + 64).every((x) => x === 0)) raw.fill(7, o, o + 64); }
        vm.withSigverify(false);
        let r; try { r = vm.simulateTransaction(getTransactionDecoder().decode(raw)); } finally { vm.withSigverify(true); }
        const failed = typeof r.err === 'function';
        const meta = r.meta();
        let accounts = null;
        const want = params[1]?.accounts?.addresses;
        if (want && !failed) {
          const post = r.postAccounts();
          accounts = want.map((a) => {
            const x = post.find((y) => y.address === a) || (vm.getAccount(a).exists ? { ...vm.getAccount(a), address: a } : null);
            return x && x.lamports > 0n ? { lamports: Number(x.lamports), owner: x.programAddress, data: [base64.encode(x.data), 'base64'], executable: false } : null;
          });
        }
        return { context: { slot: 1 }, value: { err: failed ? String(r.err()) : null, logs: meta.logs(), unitsConsumed: Number(meta.computeUnitsConsumed()), accounts } };
      }
      case 'getMultipleAccounts': if (net === 'main' && params[0].length > 10) throw new Error('A maximum of 10 accounts is allowed'); // PublicNode's free limit
        return { context: { slot: 1 }, value: params[0].map((a) => { const x = vm.getAccount(a); return x.exists ? { lamports: Number(x.lamports), owner: x.programAddress, data: [base64.encode(x.data), 'base64'], executable: false } : null; }) };
      case 'sendTransaction': {
        const raw = base64.decode(params[0]);
        const r = vm.sendTransaction(getTransactionDecoder().decode(raw));
        if (typeof r.err === 'function') throw new Error('solana tx failed: ' + r.meta().logs().join(' | '));
        seen.sol.push({ net, sig: base58.encode(raw.slice(1, 65)) });
        return base58.encode(raw.slice(1, 65));
      }
      case 'getSignatureStatuses': return { context: { slot: 1 }, value: [{ confirmationStatus: 'confirmed', err: null }] };
      case 'requestAirdrop': vm.airdrop(params[0], lamports(BigInt(params[1]))); return base58.encode(new Uint8Array(64).fill(1));
    }
    fail('unmocked solana ' + method);
  };
}

// ---------------- Ethereum: stateful node ----------------
// one mock node per EVM chain; each checks the chain id signed into every transaction
const EVMC = { eth: { test: 11155111n, main: 1n }, base: { test: 84532n, main: 8453n }, bnb: { test: 97n, main: 56n }, hype: { test: 998n, main: 999n },
  hood: { test: 46630n, main: 4663n }, arc: { test: 5042002n, main: 5042n }, ink: { test: 763373n, main: 57073n } };
const ERC_USDC = { test: '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238', main: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' };
const BASE_USDC = { test: '0x036cbd53842c5426634e7929541ec2318f3dcf7e', main: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' };
const evm = Object.fromEntries(Object.keys(EVMC).map((c) => [c, { test: { bal: {}, nonce: {}, tok: {}, allow: {} }, main: { bal: {}, nonce: {}, tok: {}, allow: {} } }]));
const eth = evm.eth;
const ROUTER = SW.KYBER_ROUTER.toLowerCase(), NATIVE_E = SW.ETH_NATIVE.toLowerCase();
const word = (h) => h.replace(/^0x/, '').toLowerCase().padStart(64, '0');
const BASE = 1_000_000_000n, TIP = 1_500_000_000n;
function ethHandler(net, c = 'eth') {
  const st = evm[c][net], lc = (a) => a.toLowerCase(), CHAIN = { [net]: EVMC[c][net] };
  const tokBal = (t, o) => st.tok[lc(t)]?.[lc(o)] ?? 0n;
  return ({ method, params }) => {
    switch (method) {
      case 'eth_chainId': return '0x' + CHAIN[net].toString(16);
      case 'eth_getBalance': return '0x' + (st.bal[lc(params[0])] ?? 0n).toString(16);
      case 'eth_getTransactionCount': return '0x' + (st.nonce[lc(params[0])] ?? 0).toString(16);
      case 'eth_getBlockByNumber': return { baseFeePerGas: '0x' + BASE.toString(16) };
      case 'eth_maxPriorityFeePerGas': return '0x' + TIP.toString(16);
      case 'eth_call': {
        const { to, data } = params[0];
        if (lc(to) === lc(CL.FEEDS.dai) && data === CL.LATEST_ROUND) { // Chainlink DAI / USD, fresh
          clAsked++;
          const now = BigInt(Math.floor(Date.now() / 1000));
          return '0x' + [7n, 99_940_000n, now - 60n, now - 60n, 7n].map((w) => w.toString(16).padStart(64, '0')).join('');
        }
        if (lc(to) === '0x420000000000000000000000000000000000000f') { if (c !== 'base' && c !== 'ink') fail('l1 fee oracle asked on ' + c); return '0x' + (1000n).toString(16).padStart(64, '0'); }
        if (data.startsWith('0x70a08231')) return '0x' + tokBal(to, '0x' + data.slice(34)).toString(16).padStart(64, '0');
        if (data === E.erc20.decimals) return '0x' + '6'.padStart(64, '0');
        if (data === E.erc20.symbol) return '0x' + Buffer.from('MOCK'.padEnd(32, '\0')).toString('hex');
        if (data.startsWith('0xdd62ed3e')) return '0x' + (st.allow[lc(to)]?.['0x' + data.slice(34, 74)]?.['0x' + data.slice(98, 138)] ?? 0n).toString(16).padStart(64, '0');
        return '0x';
      }
      case 'eth_estimateGas': {
        const { from, to, value, data } = params[0];
        if (data?.startsWith('0x095ea7b3')) return '0xb000';
        if (lc(to) === ROUTER) { routerSwap(st, lc(from), BigInt(value || 0), data, true); return '0x30000'; }
        if (data && data !== '0x') { const t = E.erc20.decodeTransfer(data); if (!t || tokBal(to, from) < t.amount) fail('execution reverted: transfer amount exceeds balance'); return '0xd6d8'; }
        if (BigInt(value) > (st.bal[lc(from)] ?? 0n)) fail('insufficient funds for transfer');
        return '0x5208';
      }
      case 'eth_sendRawTransaction': {
        const t = EthTx.from(params[0]), from = lc(t.from);
        if (t.chainId !== CHAIN[net]) fail('wrong chain id');
        if (t.nonce !== (st.nonce[from] ?? 0)) fail(`nonce ${t.nonce} != ${st.nonce[from] ?? 0}`);
        const gasCost = t.gasLimit * (BASE + TIP < t.maxFeePerGas ? BASE + TIP : t.maxFeePerGas);
        const cost = t.value + gasCost;
        if ((st.bal[from] ?? 0n) < t.value + t.gasLimit * t.maxFeePerGas) fail('insufficient funds for gas * price + value');
        st.bal[from] -= cost; st.nonce[from] = t.nonce + 1;
        if (t.data?.startsWith('0x095ea7b3')) {
          const tk = lc(t.to), sp = '0x' + t.data.slice(34, 74);
          ((st.allow[tk] ||= {})[from] ||= {})[sp] = BigInt('0x' + t.data.slice(74));
        } else if (lc(t.to) === ROUTER) routerSwap(st, from, t.value, t.data, false);
        else if (t.data && t.data !== '0x') {
          const x = E.erc20.decodeTransfer(t.data), tk = lc(t.to);
          if (!x || tokBal(tk, from) < x.amount) fail('token transfer would revert');
          st.tok[tk][from] -= x.amount; st.tok[tk][lc(x.to)] = tokBal(tk, x.to) + x.amount;
        } else st.bal[lc(t.to)] = (st.bal[lc(t.to)] ?? 0n) + t.value;
        seen.eth.push({ net, chain: c, from: t.from, to: t.to, value: t.value, data: t.data });
        return t.hash;
      }
      case 'eth_getTransactionReceipt': return { status: '0x1' };
    }
    fail('unmocked eth ' + method);
  };
}

// The mock KyberSwap router: data = 0xdeadbeef | tokenIn | tokenOut | amountIn | amountOut
function routerSwap(st, from, value, data, dry) {
  const tin = '0x' + data.slice(34, 74), tout = '0x' + data.slice(98, 138), ain = BigInt('0x' + data.slice(138, 202)), aout = BigInt('0x' + data.slice(202, 266));
  if (!data.startsWith('0xdeadbeef')) fail('router: bad call');
  if (tin === NATIVE_E) { if (value !== ain) fail('router: value mismatch'); }
  else {
    const al = st.allow[tin]?.[from]?.[ROUTER] ?? 0n;
    if (al < ain) fail('router: allowance too low');
    if ((st.tok[tin]?.[from] ?? 0n) < ain) fail('router: balance too low');
    if (!dry) { st.allow[tin][from][ROUTER] = al - ain; st.tok[tin][from] -= ain; }
  }
  if (dry) return;
  const fee = data.length >= 330 ? BigInt('0x' + data.slice(266, 330)) : 0n, fr = FEE.evm.toLowerCase(); // Void's 0.5%, taken from the coin paid in
  if (fee) { if (tin === NATIVE_E) st.bal[fr] = (st.bal[fr] ?? 0n) + fee; else (st.tok[tin] ||= {})[fr] = (st.tok[tin][fr] ?? 0n) + fee; }
  if (tout === NATIVE_E) st.bal[from] = (st.bal[from] ?? 0n) + aout;
  else (st.tok[tout] ||= {})[from] = (st.tok[tout][from] ?? 0n) + aout;
  seen.swap.push({ tin, tout, ain, aout });
}

// ---------------- Bitcoin: Esplora with signature checks ----------------
const btcState = { test: { utxos: [], stats: {} }, main: { utxos: [], stats: {} } };
const NETB = { test: bitcoin.networks.testnet, main: bitcoin.networks.bitcoin };
function statOf(st, a) { return st.stats[a] ??= { funded_txo_count: 0, funded_txo_sum: 0, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 0 }; }
function btcFund(net, address, value, exposed = false) {
  const st = btcState[net], s = statOf(st, address);
  st.utxos.push({ txid: C.bytesToHex(C.randomBytes(32)), vout: 0, value, address });
  s.funded_txo_count++; s.funded_txo_sum += value; s.tx_count++;
  if (exposed) { s.funded_txo_count++; s.funded_txo_sum += 5000; s.spent_txo_count++; s.spent_txo_sum += 5000; s.tx_count += 2; }
}
async function btcRoute(net, route) {
  const st = btcState[net], u = new URL(route.request().url()), p = u.pathname.replace(/^\/(signet\/)?api/, '');
  const json = (j) => route.fulfill({ json: j });
  let m;
  if ((m = p.match(/^\/address\/(\w+)$/))) return json({ address: m[1], chain_stats: statOf(st, m[1]), mempool_stats: { funded_txo_count: 0, funded_txo_sum: 0, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 0 } });
  if ((m = p.match(/^\/address\/(\w+)\/utxo$/))) return json(st.utxos.filter((x) => x.address === m[1]).map((x) => ({ txid: x.txid, vout: x.vout, value: x.value, status: { confirmed: true } })));
  if (p === '/v1/fees/recommended') return json({ fastestFee: 4, halfHourFee: 3, hourFee: 2, minimumFee: 1 });
  if ((m = p.match(/^\/tx\/(\w+)\/status$/))) return json({ confirmed: false });
  if (p === '/tx' && route.request().method() === 'POST') {
    try {
      const tx = bitcoin.Transaction.fromHex(route.request().postData());
      tx.ins.forEach((inp, i) => {
        const txid = Buffer.from(inp.hash).reverse().toString('hex');
        const prev = st.utxos.find((x) => x.txid === txid && x.vout === inp.index) || fail('unknown input ' + txid);
        const [sigDer, pub] = inp.witness;
        if (bitcoin.payments.p2wpkh({ pubkey: pub, network: NETB[net] }).address !== prev.address) fail('key does not own input');
        const h = tx.hashForWitnessV0(i, bitcoin.payments.p2pkh({ pubkey: pub }).output, BigInt(prev.value), bitcoin.Transaction.SIGHASH_ALL);
        if (!ecc.verify(h, pub, bitcoin.script.signature.decode(sigDer).signature)) fail('bad signature on input ' + i);
      });
      const inSum = tx.ins.reduce((s, inp) => s + st.utxos.find((x) => x.txid === Buffer.from(inp.hash).reverse().toString('hex') && x.vout === inp.index).value, 0);
      const outSum = tx.outs.reduce((s, o) => s + Number(o.value), 0);
      if (outSum >= inSum) fail('no fee');
      const txid = tx.getId();
      tx.ins.forEach((inp) => {
        const k = st.utxos.findIndex((x) => x.txid === Buffer.from(inp.hash).reverse().toString('hex') && x.vout === inp.index);
        const [x] = st.utxos.splice(k, 1); const s = statOf(st, x.address); s.spent_txo_count++; s.spent_txo_sum += x.value; s.tx_count++;
      });
      tx.outs.forEach((o, vout) => {
        if (o.script[0] === bitcoin.opcodes.OP_RETURN) return; // a burn: never spendable
        const address = bitcoin.address.fromOutputScript(o.script, NETB[net]);
        st.utxos.push({ txid, vout, value: Number(o.value), address });
        const s = statOf(st, address); s.funded_txo_count++; s.funded_txo_sum += Number(o.value); s.tx_count++;
      });
      seen.btc.push({ net, txid, ins: tx.ins.length, outs: tx.outs.map((o) => [o.script[0] === bitcoin.opcodes.OP_RETURN ? 'OP_RETURN' : bitcoin.address.fromOutputScript(o.script, NETB[net]), Number(o.value)]), fee: inSum - outSum, vsize: tx.virtualSize() });
      return route.fulfill({ status: 200, body: txid });
    } catch (e) { errors.push('btc mock: ' + e.message); return route.fulfill({ status: 400, body: e.message }); }
  }
  errors.push('unmocked btc ' + p); return route.fulfill({ status: 404, body: 'not found' });
}

// ---------------- browser ----------------
const ctx = await chromium.launchPersistentContext(PROFILE, { channel: 'chromium', headless: true, viewport: { width: 360, height: 600 }, deviceScaleFactor: 2,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] });
const rpcRoute = (fn) => async (route) => {
  const body = JSON.parse(route.request().postData());
  try { route.fulfill({ json: { jsonrpc: '2.0', id: body.id, result: await fn(body) } }); }
  catch (e) { route.fulfill({ json: { jsonrpc: '2.0', id: body.id, error: { code: -32000, message: e.message } } }); }
};
// token pictures from Jupiter's list live on outside hosts: answer every outside picture with a stand-in
// (registered first, so every more specific route below wins over it)
const picHosts = new Set();
await ctx.route(/^https:\/\//, (r) => {
  if (r.request().resourceType() !== 'image') return r.fallback();
  picHosts.add(new URL(r.request().url()).host);
  return r.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DwHwyBNAMDA8N/BgB1fwX7WVhGQgAAAABJRU5ErkJggg==', 'base64') });
});
await ctx.route('https://api.devnet.solana.com/**', rpcRoute(solHandler('test')));
await ctx.route('https://solana-rpc.publicnode.com/**', rpcRoute(solHandler('main')));
await ctx.route('https://ethereum-sepolia-rpc.publicnode.com/**', rpcRoute(ethHandler('test')));
await ctx.route('https://ethereum-rpc.publicnode.com/**', rpcRoute(ethHandler('main')));
for (const [c, u] of [['base', 'base-sepolia-rpc.publicnode.com'], ['bnb', 'bsc-testnet-rpc.publicnode.com'], ['hype', 'rpc.hyperliquid-testnet.xyz'], ['hood', 'rpc.testnet.chain.robinhood.com'], ['arc', 'rpc.testnet.arc.io'], ['ink', 'rpc-gel-sepolia.inkonchain.com']]) await ctx.route(`https://${u}/**`, rpcRoute(ethHandler('test', c)));
for (const [c, u] of [['base', 'base-rpc.publicnode.com'], ['bnb', 'bsc-rpc.publicnode.com'], ['hype', 'rpc.hyperliquid.xyz'], ['hood', 'rpc.mainnet.chain.robinhood.com'], ['arc', 'rpc.mainnet.arc.io'], ['ink', 'rpc-gel.inkonchain.com']]) await ctx.route(`https://${u}/**`, rpcRoute(ethHandler('main', c)));
await ctx.route('https://mempool.space/signet/api/**', (r) => btcRoute('test', r));
await ctx.route(/^https:\/\/mempool\.space\/api\//, (r) => btcRoute('main', r));
// prices: Pyth feed accounts on the mainnet LiteSVM (written fresh on every read), Jupiter for the rest
await ctx.route('https://lite-api.jup.ag/price/v3**', (r) => r.fulfill({ json: Object.fromEntries(new URL(r.request().url()).searchParams.get('ids').split(',').map((m) => [m, { usdPrice: m === NVDA ? 100 : 0.00002 }])) }));

// Jupiter (mainnet): SOL -> USDC from a pool that pre-signs its side. The "jupiter" program is the memo program copied to Jupiter's address.
const pool = C.randomBytes(32), POOL = S.solAddress(pool);
{
  const memo = svm.main.getAccount('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
  svm.main.setAccount({ address: SW.JUP_PROGRAM, data: memo.data, executable: true, lamports: memo.lamports, programAddress: memo.programAddress, space: BigInt(memo.data.length) });
  svm.main.airdrop(POOL, lamports(1_000_000_000n));
  svm.main.setAccount({ address: S.ataOf(POOL, USDC.main), data: packTok(USDC.main, POOL, 1_000_000_000n), executable: false, lamports: lamports(2_039_280n), programAddress: S.PROGRAM.token, space: 165n });
  // the fee wallet's USDC account, so swaps into USDC carry Void's 0.5%
  svm.main.setAccount({ address: S.ataOf(FEE.sol, USDC.main), data: packTok(USDC.main, FEE.sol, 0n), executable: false, lamports: lamports(2_039_280n), programAddress: S.PROGRAM.token, space: 165n });
}
const feeSeen = { jup: 0, kyber: 0 };
// market: a real token-search response saved from lite-api.jup.ag, served for search and top lists
const JUP_TOKENS = readFileSync(new URL('./fixtures/jup-search-bonk.json', import.meta.url), 'utf8');
const NVDA = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh';
await ctx.route('https://lite-api.jup.ag/tokens/v2/**', (r) => r.request().url().includes(NVDA)
  ? r.fulfill({ json: [{ id: NVDA, name: 'NVIDIA xStock', symbol: 'NVDAx', decimals: 8, isVerified: true, tokenProgram: S.PROGRAM.token, icon: 'https://static.datapi.jup.ag/token-icons/nvdax.png' }] })
  : r.fulfill({ contentType: 'application/json', body: JUP_TOKENS }));
let chartCalls = 0; // the TRADE chart: one pool against USDC, then 80 hourly candles
await ctx.route('https://api.geckoterminal.com/**', (r) => {
  chartCalls++;
  const u = new URL(r.request().url()), m = u.pathname.match(/tokens\/([^/]+)\/pools/);
  if (m) return r.fulfill({ json: { data: [{ id: 'solana_POOL', attributes: { address: 'POOL', volume_usd: { h24: '1' } }, relationships: { base_token: { data: { id: 'solana_' + m[1] } }, quote_token: { data: { id: 'solana_EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' } } } }] } });
  const now = Math.floor(Date.now() / 3.6e6) * 3600;
  const tk = new URL(r.request().url()).searchParams.get('token') ; const k = ['So11111111111111111111111111111111111111112', 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'].includes(tk) ? 100 : 1;
  return r.fulfill({ json: { data: { attributes: { ohlcv_list: Array.from({ length: 80 }, (_, i) => [now - i * 3600, k, 1.02 * k, 0.98 * k, k * (1 + (i % 5) / 100), 1000]) } } } });
});
await ctx.route('https://lite-api.jup.ag/swap/v1/**', async (route) => {
  const u = new URL(route.request().url());
  if (u.pathname.endsWith('/quote')) {
    const sell = u.searchParams.get('inputMint') === NVDA; // 1 NVDAx = 1 SOL (8 → 9 decimals)
    const amount = BigInt(u.searchParams.get('amount')), bps = BigInt(u.searchParams.get('platformFeeBps') || 0), gross = sell ? amount * 10n : amount / 10n; // 1 SOL = 100 USDC
    const fee = (gross * bps) / 10000n, out = gross - fee;
    return route.fulfill({ json: { inputMint: u.searchParams.get('inputMint'), outputMint: u.searchParams.get('outputMint'), inAmount: String(amount), outAmount: String(out), otherAmountThreshold: String((out * 995n) / 1000n), priceImpactPct: '0.0004', routePlan: [{ swapInfo: { label: 'Mock AMM' } }], ...(bps ? { platformFee: { amount: String(fee), feeBps: Number(bps) } } : {}) } });
  }
  const body = JSON.parse(route.request().postData()), user = body.userPublicKey, q = body.quoteResponse;
  if (q.inputMint === NVDA) {
    const sixs = [S.ix.cuLimit(200_000), S.ix.createAtaIdempotent(user, S.ataOf(POOL, NVDA), POOL, NVDA, S.PROGRAM.token),
      S.ix.transferChecked(S.ataOf(user, NVDA), NVDA, S.ataOf(POOL, NVDA), user, BigInt(q.inAmount), 8, S.PROGRAM.token), S.ix.transfer(POOL, user, BigInt(q.outAmount)),
      { programId: SW.JUP_PROGRAM, keys: [], data: new TextEncoder().encode('route') }];
    const sm = S.compileMessage(user, sixs, svm.main.latestBlockhash());
    return route.fulfill({ json: { swapTransaction: base64.encode(concatBytes(Uint8Array.of(2), new Uint8Array(64), ed25519.sign(sm.bytes, pool), sm.bytes)), lastValidBlockHeight: 1000 } });
  }
  const ixs = [S.ix.cuLimit(200_000), S.ix.transfer(user, POOL, BigInt(q.inAmount)), S.ix.createAtaIdempotent(user, S.ataOf(user, USDC.main), user, USDC.main, S.PROGRAM.token),
    S.ix.transferChecked(S.ataOf(POOL, USDC.main), USDC.main, S.ataOf(user, USDC.main), POOL, BigInt(q.outAmount), 6, S.PROGRAM.token), { programId: SW.JUP_PROGRAM, keys: [], data: new TextEncoder().encode('route') }];
  if (body.feeAccount) { feeSeen.jup++; ixs.splice(4, 0, S.ix.transferChecked(S.ataOf(POOL, USDC.main), USDC.main, body.feeAccount, POOL, BigInt(q.platformFee.amount), 6, S.PROGRAM.token)); }
  const m = S.compileMessage(user, ixs, svm.main.latestBlockhash());
  if (m.signers.join() !== [user, POOL].join()) return route.fulfill({ status: 500, body: 'signers' });
  const tx = concatBytes(Uint8Array.of(2), new Uint8Array(64), ed25519.sign(m.bytes, pool), m.bytes);
  route.fulfill({ json: { swapTransaction: base64.encode(tx), lastValidBlockHeight: 1000 } });
});
// KyberSwap (mainnet): ETH <-> USDC at $3000
await ctx.route(/^https:\/\/aggregator-api\.kyberswap\.com\/(ethereum|base|bsc|hyperevm|robinhood|arc)\/api\/v1\//, async (route) => {
  const u = new URL(route.request().url());
  if (route.request().headers()['x-client-id'] !== 'void-wallet') errors.push('kyber: no client id');
  if (u.pathname.endsWith('/routes')) {
    const tin = u.searchParams.get('tokenIn').toLowerCase(), tout = u.searchParams.get('tokenOut').toLowerCase(), ain = BigInt(u.searchParams.get('amountIn'));
    const fr = u.searchParams.get('feeReceiver'), fbps = BigInt(u.searchParams.get('feeAmount') || 0), net = ain - (ain * fbps) / 10000n;
    if (fr) { feeSeen.kyber++; if (fr !== FEE.evm) errors.push('kyber: fee to the wrong address ' + fr); }
    const aout = tin === NATIVE_E ? (net * 3000n) / 10n ** 12n : (net * 10n ** 12n) / 3000n;
    const extraFee = fr ? { feeAmount: String(fbps), chargeFeeBy: u.searchParams.get('chargeFeeBy'), isInBps: u.searchParams.get('isInBps') === 'true', feeReceiver: fr.toLowerCase() } : { feeAmount: '', chargeFeeBy: '', isInBps: false, feeReceiver: '' };
    return route.fulfill({ json: { code: 0, data: { routerAddress: SW.KYBER_ROUTER, routeSummary: { tokenIn: tin, tokenOut: tout, amountIn: String(ain), amountOut: String(aout), amountInUsd: '1', amountOutUsd: '0.999', route: [[{ exchange: 'mock-pool' }]], extraFee } } } });
  }
  const b = JSON.parse(route.request().postData()), s = b.routeSummary;
  const fee = s.extraFee?.feeAmount ? (BigInt(s.amountIn) * BigInt(s.extraFee.feeAmount)) / 10000n : 0n;
  const data = '0xdeadbeef' + word(s.tokenIn) + word(s.tokenOut) + word(BigInt(s.amountIn).toString(16)) + word(BigInt(s.amountOut).toString(16)) + word(fee.toString(16));
  route.fulfill({ json: { code: 0, data: { amountIn: s.amountIn, amountOut: s.amountOut, routerAddress: SW.KYBER_ROUTER, data, transactionValue: s.tokenIn === NATIVE_E ? s.amountIn : '0', gas: '180000' } } });
});
await ctx.route('https://static.datapi.jup.ag/**', (r) => r.fulfill({ contentType: 'image/png', body: PNG }));
// an NFT's metadata and picture, and a test website
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DwHwyBNAMDA8N/BgB1fwX7WVhGQgAAAABJRU5ErkJggg==', 'base64');
await ctx.route('https://nft.test/**', (r) => (r.request().url().endsWith('.json') ? r.fulfill({ json: { name: 'Void #1', image: 'https://nft.test/1.png' } }) : r.fulfill({ contentType: 'image/png', body: PNG })));
await ctx.route('https://dapp.test/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>dapp</title><p>test dapp</p>' }));

const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && !/favicon/.test(m.text()) && errors.push('console: ' + m.text()));
let n = 0; const shot = async (name) => page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png` });
const click = (sel) => page.locator(sel).first().click();
// the send and burn screens list one chain's coins at a time: pick the chain card first
const chainFor = async (id) => { const g = id === 'sol' || id.startsWith('spl:') ? 'sol' : id === 'btc' ? 'btc' : 'evm'; const c = page.locator(`.cbar [data-c="${g}"]`); if (await c.count() && !(await c.first().getAttribute('class'))?.includes('on')) { await c.first().click(); await page.waitForTimeout(150); } };
const more = async (k) => { await click('nav [data-more]'); await click(`.sheet [data-go="${k}"]`); }; // NFTS, BURN, SETTINGS sit behind MORE
const toSettings = async () => { const b = page.locator('.top [data-go="settings"]'); if (await b.count()) await b.first().click(); else await more('settings'); };
const waitOr = async (sel) => { try { await page.waitForSelector(sel, { timeout: 15000 }); } catch (e) { await shot('FAILED'); throw new Error(`${sel} never showed; screen error: ${await page.locator('#err').textContent().catch(() => '?')}`); } };
const hold = async (sel, pg = page) => { const b = pg.locator(sel).first(); await b.waitFor(); const box = await b.boundingBox(); await pg.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await pg.mouse.down(); await pg.waitForTimeout(1600); await pg.mouse.up(); };
const holeMode = () => page.locator('#hole').getAttribute('class');
const review = async (asset, to, amount) => {
  await click('[data-go="send"]'); await page.waitForSelector('#as');
  await chainFor(asset); await page.selectOption('#as', asset); await page.waitForTimeout(150);
  await page.fill('#to', to); await page.fill('#amt', amount); await click('text=[ REVIEW ]');
  await page.waitForSelector('text=network:', { timeout: 15000 });
};

await page.goto(`chrome-extension://${extId}/popup.html`);
await page.waitForSelector('text=not a regular wallet'); await click('text=[ GOT IT ]');
await click('text=[ CREATE WALLET ]');
await page.fill('#pw1', 'Void-test-password-1'); await page.fill('#pw2', 'Void-test-password-1'); await page.check('#ack'); await click('#go');
await page.waitForSelector('text=recovery phrase', { timeout: 10000 }); await click('#rev');
const words = await page.locator('#words span').evaluateAll((els) => els.map((e) => e.lastChild.textContent));
const seed = C.seedOf(words.join(' '));
const me = {
  sol: S.solAddress(C.solPriv(seed, 0)), eth0: E.ethAddress(C.ethPriv(seed, 0)).toLowerCase(), eth1: E.ethAddress(C.ethPriv(seed, 1)).toLowerCase(),
  btc: (net, ch, i) => Bt.btcKey(seed, net, ch, i).address,
};
// fund testnet: 2 SOL + 25 USDC, 0.05 ETH + 10 USDC on an exposed ETH key, BTC on one exposed and one clean address
svm.test.airdrop(me.sol, lamports(2_000_000_000n));
svm.test.setAccount({ address: S.ataOf(me.sol, USDC.test), data: packTok(USDC.test, me.sol, 25_000_000n), executable: false, lamports: lamports(2_039_280n), programAddress: S.PROGRAM.token, space: 165n });
Object.assign(eth.test, { bal: { [me.eth0]: 5n * 10n ** 16n }, nonce: { [me.eth0]: 1 }, tok: { [ERC_USDC.test]: { [me.eth0]: 10_000_000n } } });
evm.base.test.bal[me.eth0] = 2n * 10n ** 16n; // the same exposed key also holds ETH on Base
btcFund('test', me.btc('test', 0, 0), 40_000, true);
btcFund('test', me.btc('test', 0, 1), 100_000);
const NFT_MINT = S.solAddress(C.randomBytes(32)); mints.test.push(NFT_MINT);
{
  const str = (s, pad) => { const b = new TextEncoder().encode(s.padEnd(pad, '\0')); const o = new Uint8Array(4 + b.length); new DataView(o.buffer).setUint32(0, b.length, true); o.set(b, 4); return o; };
  const md = Uint8Array.from([4, ...new Uint8Array(32), ...base58.decode(NFT_MINT), ...str('Void #1', 32), ...str('VOID', 10), ...str('https://nft.test/1.json', 200), 0, 0]);
  svm.test.setAccount({ address: NFT_MINT, data: packMint(0), executable: false, lamports: lamports(2_000_000n), programAddress: S.PROGRAM.token, space: 82n });
  svm.test.setAccount({ address: S.ataOf(me.sol, NFT_MINT), data: packTok(NFT_MINT, me.sol, 1n), executable: false, lamports: lamports(2_039_280n), programAddress: S.PROGRAM.token, space: 165n });
  svm.test.setAccount({ address: NFT.metadataPda(NFT_MINT), data: md, executable: false, lamports: lamports(5_000_000n), programAddress: NFT.METADATA_PROGRAM, space: BigInt(md.length) });
}
step('wallet created, testnet funded');
await click('#done');
for (const lab of await page.locator('label.f').allTextContents()) { const i = +lab.match(/#(\d+)/)[1] - 1; await page.locator(`button[data-act="pick"][data-i="${i}"][data-w="${words[i]}"]`).click(); }
await click('#seal');
await page.waitForSelector('text=NO VALUE · PRACTICE', { timeout: 20000 });
await page.waitForSelector('text=exposed coins', { timeout: 15000 }); await page.waitForTimeout(600); await shot('home-test');
const rows = await page.locator('.list .li:not(.evmmore)').allTextContents(); // .evmmore only points to the empty networks
for (const want of ['SOL', 'ETH', 'BTC', 'USDC']) if (!rows.some((r) => r.includes(want))) fail('missing row ' + want + ': ' + rows.join(' / '));
if (!rows.some((r) => r.includes('base sepolia · key on-chain') && r.includes('0.02'))) fail('no Base row: ' + rows.join(' / '));
if (rows.some((r) => r.includes('bnb testnet') || r.includes('hyperevm'))) fail('empty chains should stay hidden');
if (!/bnb.*hyperevm/.test(await page.locator('.evmmore').textContent())) fail('the home list should point to the empty networks');
if (!rows.some((r) => r.includes('BTC') && r.includes('0.0014'))) fail('btc balance wrong: ' + rows.join(' / '));
step('home: SOL, ETH, BTC, 2× USDC with balances');

// SPL token send on the real token program; recipient has no token account yet
const friend = S.solAddress(C.randomBytes(32));
svm.test.airdrop(friend, lamports(1_000_000n));
await review('spl:' + USDC.test, friend, '5'); await shot('review-spl');
if (!(await page.locator('text=opens their token account').count())) fail('no ATA notice');
await hold('[data-hold="sign"]'); await page.waitForSelector('text=SENT'); await page.waitForSelector('text=confirmed', { timeout: 10000 });
if (tokAmount('test', S.ataOf(friend, USDC.test)) !== 5_000_000n) fail('spl not received');
if (tokAmount('test', S.ataOf(me.sol, USDC.test)) !== 20_000_000n) fail('spl not debited');
step('USDC (SPL) sent: executed on the token program, recipient account created');
await click('text=[ HOME ]'); await page.waitForTimeout(400);

// shield: move exposed ETH + its USDC to a fresh key
await click('[data-go="shield"]'); await page.waitForSelector('text=funds at risk'); await page.waitForTimeout(400); await shot('shield');
await hold('[data-hold="moveEth"]'); await page.waitForSelector('text=SENT', { timeout: 15000 });
if ((eth.test.tok[ERC_USDC.test][me.eth1] ?? 0n) !== 10_000_000n) fail('usdc not moved');
if (!(eth.test.bal[me.eth1] > 4n * 10n ** 16n)) fail('eth not moved: ' + eth.test.bal[me.eth1]);
if (eth.test.tok[ERC_USDC.test][me.eth0] !== 0n) fail('usdc left behind');
if (!(evm.base.test.bal[me.eth1] > 19n * 10n ** 15n)) fail('base eth not moved: ' + evm.base.test.bal[me.eth1]);
if (!seen.eth.some((x) => x.chain === 'base' && x.to.toLowerCase() === me.eth1)) fail('no base move');
step(`shield: USDC + ETH moved off the exposed key on Ethereum AND Base (old key left ${eth.test.bal[me.eth0]} / ${evm.base.test.bal[me.eth0]} wei dust)`);
await click('text=[ HOME ]'); await page.waitForTimeout(800);

// shield: move exposed BTC
await click('[data-go="shield"]'); await page.waitForSelector('[data-hold="moveBtc"]', { timeout: 15000 });
await hold('[data-hold="moveBtc"]'); await page.waitForSelector('text=SENT', { timeout: 15000 }); await page.waitForTimeout(800); await shot('btc-moved');
const mv = seen.btc.at(-1);
if (mv.ins !== 1 || mv.outs.length !== 1 || mv.outs[0][0] !== me.btc('test', 1, 0)) fail('btc move wrong ' + JSON.stringify(mv));
step(`shield: exposed BTC swept to fresh change address (fee ${mv.fee} sats, ${mv.vsize} vB)`);
await click('text=[ HOME ]'); await page.waitForTimeout(800);

// BTC send with change to a fresh address
const btcFriend = Bt.btcKey(C.seedOf(C.newMnemonic()), 'test', 0, 0).address;
await review('btc', btcFriend, '0.0005'); await page.waitForTimeout(300); await shot('review-btc');
await hold('[data-hold="sign"]'); await page.waitForSelector('text=SENT', { timeout: 15000 });
await page.waitForSelector('text=in mempool', { timeout: 10000 }); await shot('sent-btc');
const bs = seen.btc.at(-1);
if (bs.outs[0][0] !== btcFriend || bs.outs[0][1] !== 50_000) fail('btc send wrong ' + JSON.stringify(bs));
if (!bs.outs[1] || !bs.outs[1][0].startsWith('tb1') || bs.outs[1][0] === me.btc('test', 1, 0)) fail('change not to a fresh address');
step('BTC sent: signatures verified, change to a new address');
await click('text=[ HOME ]'); await page.waitForTimeout(400);

// ERC-20 send from the fresh key
await review('erc20:' + ERC_USDC.test, '0x' + 'ab'.repeat(20), '2.5'); await shot('review-erc20');
await hold('[data-hold="sign"]'); await page.waitForSelector('text=SENT', { timeout: 15000 });
if (eth.test.tok[ERC_USDC.test]['0x' + 'ab'.repeat(20)] !== 2_500_000n) fail('erc20 not received');
step('USDC (ERC-20) sent');
await click('text=[ HOME ]'); await page.waitForTimeout(400);

// ETH on Base: same key, chain id 84532 signed in, Base's L1 data fee counted
await review('base', '0x' + 'cd'.repeat(20), '0.001'); await page.waitForTimeout(300); await shot('review-base');
if (!(await page.locator('text=base sepolia · chain id 84532').count())) fail('base chain check missing');
if (!(await page.locator('text=incl. ethereum data fee').count())) fail('base l1 fee missing');
await hold('[data-hold="sign"]'); await page.waitForSelector('text=SENT', { timeout: 15000 });
if (evm.base.test.bal['0x' + 'cd'.repeat(20)] !== 10n ** 15n || seen.eth.at(-1).chain !== 'base') fail('base send wrong');
if (eth.test.bal['0x' + 'cd'.repeat(20)]) fail('base send leaked to ethereum');
step('ETH on Base sent: chain id 84532, L1 data fee included, nothing touched on Ethereum');
// Arc: its own coin is USDC with 18 decimals, and gas is paid in it
evm.arc.test.bal[me.eth1] = 12n * 10n ** 18n; // 12 USDC
await click('text=[ HOME ]'); await page.waitForTimeout(2000);
{ const r = await page.locator('.list .li').allTextContents(); if (!r.some((x) => x.includes('USDC') && x.includes('arc testnet') && x.includes('12'))) fail('no Arc USDC row: ' + r.join(' / ')); }
await review('arc', '0x' + 'ef'.repeat(20), '2.5'); await page.waitForTimeout(300); await shot('review-arc');
if (!(await page.locator('text=arc testnet · chain id 5042002').count()) || !(await page.locator('text=USDC').count())) fail('arc review wrong');
await hold('[data-hold="sign"]'); await page.waitForSelector('text=SENT', { timeout: 15000 });
if (evm.arc.test.bal['0x' + 'ef'.repeat(20)] !== 25n * 10n ** 17n || seen.eth.at(-1).chain !== 'arc') fail('arc send wrong');
step('USDC on Arc sent as the chain\'s own coin (18 decimals, gas paid in USDC, chain id 5042002)');
await click('text=[ HOME ]');

// ---------------- burn ----------------
const burn = async (asset, amount, name) => {
  await more('burn'); await page.waitForSelector('text=COINS & TOKENS'); await shot('burn-tab');
  await click(`[data-go="burncoin"][data-arg="${asset}"]`); await page.waitForSelector('text=[ REVIEW BURN ]');
  if (await page.locator('#as').inputValue() !== asset) fail('burn tab opened the wrong asset'); await page.waitForSelector('text=[ REVIEW BURN ]'); await page.waitForTimeout(150);
  await page.fill('#amt', amount); await shot('burn-' + name); await click('text=[ REVIEW BURN ]');
  await page.waitForSelector('[data-hold="burn"]', { timeout: 15000 }); await page.waitForTimeout(300); await shot('burn-review-' + name);
  await page.fill('#cf', 'burn'); await hold('[data-hold="burn"]'); await page.waitForSelector('text=BURNED', { timeout: 15000 });
  await click('text=[ HOME ]'); await page.waitForTimeout(500);
};
{ // the confirm word is required
  if (await page.locator('[data-go="send"] ~ [data-go="burn"], form[data-form="send"] [data-go="burn"]').count()) fail('burn button still on the send screen');
  await more('burn'); await click(`[data-go="burncoin"][data-arg="spl:${USDC.test}"]`); await page.waitForSelector('text=[ REVIEW BURN ]'); await page.waitForTimeout(150);
  await page.fill('#amt', '1'); await click('text=[ REVIEW BURN ]'); await page.waitForSelector('[data-hold="burn"]', { timeout: 15000 });
  await hold('[data-hold="burn"]'); await page.waitForSelector('text=type burn to confirm');
  if (tokAmount('test', S.ataOf(me.sol, USDC.test)) !== 20_000_000n) fail('burned without the word');
  await click('.top [data-go="burncoin"]'); await page.waitForSelector('text=[ REVIEW BURN ]'); await click('.top [data-go="burn"]'); await page.waitForSelector('text=COINS & TOKENS'); await click('nav [data-go="home"]'); await page.waitForTimeout(300);
}
await burn('spl:' + USDC.test, '2', 'spl');
if (tokAmount('test', S.ataOf(me.sol, USDC.test)) !== 18_000_000n) fail('spl burn: ' + tokAmount('test', S.ataOf(me.sol, USDC.test)));
step('burn: 2 USDC burned by the token program (needs the word BURN and a hold)');
await burn('sol', '0.01', 'sol');
if (svm.test.getBalance(S.INCINERATOR) !== 10_000_000n) fail('sol burn: ' + svm.test.getBalance(S.INCINERATOR));
step('burn: 0.01 SOL to the incinerator');
await burn('erc20:' + ERC_USDC.test, '0.5', 'erc20');
if (eth.test.tok[ERC_USDC.test][E.DEAD.toLowerCase()] !== 500_000n) fail('erc20 burn');
step('burn: 0.5 USDC (ERC-20) to 0x…dEaD');
await burn('btc', '0.0001', 'btc');
{ const b = seen.btc.at(-1); if (b.outs[0][0] !== 'OP_RETURN' || b.outs[0][1] !== 10_000) fail('btc burn ' + JSON.stringify(b)); }
step('burn: 0.0001 BTC into an OP_RETURN output (signatures verified)');

// ---------------- quantum vault (devnet, real compiled program) ----------------
{
  const vm = svm.test, master = QV.vaultMaster(seed);
  { const c = vm.getClock(); c.unixTimestamp = BigInt(Math.floor(Date.now() / 1000)); vm.setClock(c); }
  const lam = (a) => { const x = vm.getAccount(a); return x.exists ? BigInt(x.lamports) : 0n; };
  const tokOf = (a) => { const x = vm.getAccount(a); return x.exists ? new DataView(Uint8Array.from(x.data).buffer).getBigUint64(64, true) : 0n; };
  const rent = BigInt(vm.minimumBalanceForRentExemption(BigInt(QV.VAULT_LEN)));
  await click('[data-go="qvault"]'); await page.waitForSelector("text=vault isn't live on testnet yet"); await click('[data-go="qvHow"]'); await page.waitForSelector('text=TIME LOCK'); await shot('vault-how'); await click('text=[ GOT IT ]'); await page.waitForSelector('[data-go="qvcfg"]'); await page.waitForTimeout(300); await shot('vault-none');
  await click('[data-go="qvcfg"]'); await page.fill('#pid', VAULT_PROG); await shot('vault-cfg'); await click('text=[ SAVE ]');
  await page.waitForSelector('text=[ CREATE VAULT ]', { timeout: 15000 }); await page.waitForTimeout(500); await shot('vault-empty');
  // settings: 1 SOL / 1 USDC instant per day, 24h lock, recovery code on
  await click('text=[ CREATE VAULT ]'); await click('[data-act="custom"]'); await click('[data-act="instant"][data-v="1"]'); await page.waitForTimeout(200); await shot('vault-new');
  await click('text=[ NEXT ]'); await page.waitForSelector('.words span');
  const code = await page.evaluate(() => [...document.querySelectorAll('.words span')].map((s) => s.lastChild.textContent).join(' '));
  const ask = +(await page.locator('label[for="w"]').innerText()).match(/#(\d+)/)[1];
  await shot('vault-code');
  await page.fill('#w', 'wrong'); await click('text=[ I WROTE IT DOWN ]'); await page.waitForSelector('text=doesn\'t match');
  await page.fill('#w', code.split(' ')[ask - 1]); await click('text=[ I WROTE IT DOWN ]');
  await page.waitForSelector('[data-hold="make"]'); await shot('vault-make');
  await hold('[data-hold="make"]');
  await page.waitForSelector('text=DEPOSIT · TESTNET', { timeout: 30000 });
  const rmaster = QV.recoveryMaster(C.seedOf(code));
  const settings = QV.settingsBytes({ rvk: QV.recoveryKey(rmaster, 0).vk, delay: QV.DAY, limits: [{ mint: QV.SOL_MINT, daily: 1_000_000_000n }, { mint: USDC.test, daily: 1_000_000n }] });
  const VA = QV.vaultAddress(VAULT_PROG, QV.mainKey(master, 0).vk, settings).address;
  const read = () => { const x = vm.getAccount(VA); return QV.parseVault({ lamports: BigInt(x.lamports), owner: x.programAddress, data: Uint8Array.from(x.data) }, VAULT_PROG); };
  if (!vm.getAccount(VA).exists || !QV.recoveryControls(read(), rmaster)) fail('vault not created with the shown settings/recovery code');
  step('vault: created with 1/day instant, 24h lock and a 12-word recovery code (address matches the settings)');

  await page.fill('#amt', '0.5'); await shot('vault-deposit');
  await hold('[data-hold="seal"]');
  await page.waitForSelector('.vd.s-open', { timeout: 30000 }); await page.waitForTimeout(500); await shot('vault-open-in');
  await page.waitForSelector('text=KEY #0 UNUSED', { timeout: 20000 }); await page.waitForTimeout(400); await shot('vault-sealed');
  if (lam(VA) !== rent + 500_000_000n) fail('vault balance ' + lam(VA));
  await click('[data-go="qvIn"]'); await click('[data-act="pick"][data-id="spl:' + USDC.test + '"]'); await page.fill('#amt', '5'); await hold('[data-hold="seal"]');
  await page.waitForSelector('text=KEY #0 UNUSED', { timeout: 30000 }); await page.waitForTimeout(400); await shot('vault-tokens');
  if (tokOf(S.ataOf(VA, USDC.test)) !== 5_000_000n) fail('USDC not in the vault');
  step('vault: 0.5 SOL and 5 USDC sealed');

  const bob = S.solAddress(C.randomBytes(32));
  await click('[data-go="qvOut"]'); await page.fill('#to', bob); await page.fill('#amt', '0.2'); await page.dispatchEvent('#amt', 'input'); await shot('vault-withdraw');
  await hold('[data-hold="open"]');
  await page.waitForSelector('.vd.moving', { timeout: 20000 }); await page.waitForTimeout(3600); await shot('vault-opening');
  await page.waitForSelector('text=KEY #1 UNUSED', { timeout: 30000 }); await page.waitForTimeout(400); await shot('vault-after');
  if (lam(bob) !== 200_000_000n) fail('bob got ' + lam(bob));
  if (read().seq !== 1n || !QV.controls(read(), master)) fail('key did not rotate');
  step('vault: 0.2 SOL out at once (within today\'s 1 SOL), signed by one-time key #0, key #1 took over');

  await click('[data-go="qvOut"]'); await click('[data-act="pick"][data-id="spl:' + USDC.test + '"]'); await page.fill('#to', bob); await page.fill('#amt', '0.5'); await page.dispatchEvent('#amt', 'input');
  await hold('[data-hold="open"]');
  await page.waitForSelector('text=KEY #2 UNUSED', { timeout: 30000 }); await page.waitForTimeout(400);
  if (tokOf(S.ataOf(bob, USDC.test)) !== 500_000n || read().pending.length) fail('instant USDC payout: ' + tokOf(S.ataOf(bob, USDC.test)));
  step('vault: 0.5 USDC out at once: key #1 signed the payout, then it was released with TransferChecked');

  await click('[data-go="qvOut"]'); await click('[data-act="pick"][data-id="spl:' + USDC.test + '"]'); await page.fill('#to', bob); await page.fill('#amt', '2'); await page.dispatchEvent('#amt', 'input');
  await page.waitForSelector('text=waits 24h'); await shot('vault-request');
  await hold('[data-hold="open"]');
  await page.waitForSelector('text=WAITING', { timeout: 30000 }); await page.waitForTimeout(400); await shot('vault-waiting');
  let p = read();
  if (p.pending.length !== 1 || p.pending[0].amount !== 2_000_000n || p.pending[0].dest !== S.ataOf(bob, USDC.test) || p.pending[0].ready < Date.now() / 1000 + 86000) fail('USDC request not time-locked');
  await click('[data-act="cancel"]'); await page.waitForFunction(() => !document.body.innerText.includes('WAITING'), null, { timeout: 30000 });
  if (read().pending.length || read().seq !== 4n) fail('cancel failed');
  step('vault: 2 USDC (over the 1/day instant) became a 24h request; cancelled with key #3');

  await click('[data-go="qvOut"]'); await click('[data-act="pick"][data-id="spl:' + USDC.test + '"]'); await page.fill('#to', bob); await page.fill('#amt', '3'); await hold('[data-hold="open"]');
  await page.waitForSelector('text=WAITING', { timeout: 30000 });
  await click('[data-go="qvRecover"]'); await page.fill('#rc', code); await shot('vault-recover'); await click('[data-act="go0"]');
  await page.waitForSelector('text=KEY #5 UNUSED', { timeout: 30000 });
  if (read().pending.length || read().rseq !== 1n) fail('recovery cancel failed');
  step('vault: recovery code cancelled a waiting request (as it would a thief\'s)');

  await more('settings'); await click('[data-go="sealcfg"]'); await click('[data-act="pick"][data-v="0.5"]'); await shot('autoseal-cfg');
  await toSettings(); await click('nav [data-go="home"]'); await page.waitForSelector('text=[ seal it ]', { timeout: 20000 }); await shot('autoseal-home');
  const before = lam(VA);
  await click('text=[ seal it ]'); await page.waitForSelector('text=AUTO-SEAL'); await shot('autoseal-in'); await hold('[data-hold="seal"]');
  await page.waitForSelector('text=KEY #5 UNUSED', { timeout: 30000 });
  const solLeft = lam(me.sol);
  if (lam(VA) <= before || solLeft > 520_000_000n + 20_000_000n || solLeft < 500_000_000n) fail(`auto-seal kept ${solLeft} outside`);
  await more('settings'); await click('[data-go="sealcfg"]'); await click('[data-act="pick"][data-v=""]'); await toSettings();
  step('auto-seal: one tap moved everything over 0.5 SOL into the vault');

  await click('nav [data-go="home"]'); await click('[data-go="receive"]'); await click('[data-arg="vault"]');
  await page.waitForSelector(`text=${VA}`); await shot('receive-vault');
  step('receive screen has a VAULT tab with the vault address');

  await click('[data-go="home"]'); await click('nav [data-go="market"]'); await click('[data-act="swap"]'); await click('[data-go="xchain"]'); await page.waitForSelector('text=swaps stay on one chain'); await shot('xchain');
  await click('text=[ GOT IT ]'); await click('nav [data-go="home"]'); await page.waitForTimeout(300);
  step('swap screen explains why there are no cross-chain swaps');
}

// ---------------- mainnet ----------------
svm.main.airdrop(me.sol, lamports(3_000_000_000n)); // $300 at the mock price
eth.main.bal[me.eth0] = 5n * 10n ** 16n; // 0.05 ETH = $150
evm.base.main.bal[me.eth0] = 2n * 10n ** 16n; // 0.02 ETH on Base
await toSettings(); await click('[data-go="net"]'); await page.waitForTimeout(300); await shot('net-switch');
await hold('[data-hold="toMain"]'); await page.waitForSelector('text=tick the box first');
await page.check('#ack'); await hold('[data-hold="toMain"]');
await page.waitForSelector('text=REAL MONEY · UNAUDITED', { timeout: 15000 }); await page.waitForSelector('text=$300.00', { timeout: 15000 }); await page.waitForTimeout(500); await shot('home-main');
step('mainnet: switch needs the box + a hold; total $300.00');
const dest = S.solAddress(C.randomBytes(32));
await review('sol', dest, '2'); await shot('review-over-limit');
if (!(await page.locator('text=OVER $100.00 LIMIT').count())) fail('limit not enforced');
step('mainnet: 2 SOL ($200) blocked by the $100 limit');
await click('[aria-label="Back"]'); await page.waitForTimeout(200); await click('[aria-label="Back"]');
await review('sol', dest, '0.5'); await shot('review-main');
if (!(await page.locator('text=HOLD TO SIGN · REAL').count())) fail('no real-money label');
await hold('[data-hold="sign"]'); await page.waitForSelector('text=SENT', { timeout: 15000 });
if (svm.main.getBalance(dest) !== 500_000_000n) fail('mainnet SOL not received');
const left = svm.main.getBalance(me.sol);
step(`mainnet: 0.5 SOL sent and executed (fee + priority ${3_000_000_000n - 500_000_000n - left} lamports)`);
await click('text=[ HOME ]'); await page.waitForTimeout(400);
await click('[data-go="log"]'); await page.waitForTimeout(200); await shot('log-main');

// ---- swaps (mainnet) ----
const toHome = async () => { await click('[data-go="home"]'); await page.waitForSelector('text=REAL MONEY · UNAUDITED'); await page.waitForTimeout(1200); };
await toHome();
await click('nav [data-go="market"]'); await page.waitForSelector('text=MOST TRADED'); await page.waitForSelector('[data-act="open"]', { timeout: 15000 }); await page.waitForTimeout(400);
if ((await page.locator('.li .coin img').count()) < 10) fail('market list without coin pictures');
 await page.waitForTimeout(300); await shot('market');
await page.fill('#q', 'bonk'); await page.press('#q', 'Enter'); await page.waitForSelector('[data-act="open"]'); await click('[data-act="open"]');
await page.waitForSelector('text=verified by jupiter'); for (const want of ['supply is fixed', "can't be frozen", 'deep liquidity']) if (!(await page.locator(`text=${want}`).count())) fail('token page missing ' + want);
await page.waitForSelector('#chart svg .cb', { timeout: 15000 }); if ((await page.locator('#chart .cb').count()) !== 80) fail('chart should draw 80 candles');
await click('[data-act="tf"][data-tf="1D"]'); await click('#cmode'); await page.waitForSelector('#chart svg .cl'); if (!chartCalls) fail('chart never asked for candles');
await click('#cmode'); await page.waitForSelector('#chart svg .cb');
await page.waitForTimeout(300); await shot('token');
await click('[data-act="buy"]'); await page.waitForSelector('text=[ GET QUOTE ]');
if ((await page.inputValue('#stt')) !== 'spl:DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263') fail('buy did not pick the token');
step('trade: market list, token search, safety facts, candle + line chart, BUY opens a SOL → BONK swap');
await click('nav [data-go="market"]'); await click('[data-act="swap"]'); await page.waitForSelector('text=[ GET QUOTE ]'); await page.waitForSelector('.quick button'); await page.waitForTimeout(300);
await click('.quick button >> text=$5');
if ((await page.inputValue('#amt')) !== '0.05') fail('quick $5 should fill 0.05 SOL, got ' + (await page.inputValue('#amt')));
await page.fill('#amt', '0.1'); await shot('swap');
await click('text=[ GET QUOTE ]'); await waitOr('text=SWAP · REVIEW'); await page.waitForTimeout(300); await shot('swap-review-sol');
for (const want of ['jupiter program only', '≈ 9.95 USDC', 'void fee 0.5% · 0.05 USDC']) if (!(await page.locator(`text=${want}`).count())) fail('swap review missing: ' + want);
await hold('[data-hold="swap"]'); await page.waitForSelector('text=SENT', { timeout: 15000 });
if (tokAmount('main', S.ataOf(me.sol, USDC.main)) !== 9_950_000n) fail('jupiter swap: USDC not received');
if (tokAmount('main', S.ataOf(FEE.sol, USDC.main)) !== 50_000n) fail('jupiter swap: 0.5% fee did not reach the fee wallet');
step('swap SOL → USDC via jupiter: checked, simulated, executed (9.95 USDC arrived, 0.05 USDC fee to the fee wallet)');
// a token bought somewhere the wallet never saw (another app, or an older version), on a node that refuses token lists
{
  const vm = svm.main, ata = S.ataOf(me.sol, NVDA);
  vm.setAccount({ address: NVDA, data: packMint(8), executable: false, lamports: lamports(10_000_000n), programAddress: S.PROGRAM.token, space: 82n });
  const d = new Uint8Array(165); d.set(base58.decode(NVDA), 0); d.set(base58.decode(me.sol), 32); new DataView(d.buffer).setBigUint64(64, 53_700_000n, true); d[108] = 1;
  vm.setAccount({ address: ata, data: d, executable: false, lamports: lamports(2_039_280n), programAddress: S.PROGRAM.token, space: 165n });
  freeNode.refuseList = true; freeNode.recent = [{ sig: 'nvdaBuy', owner: me.sol, mint: NVDA, decimals: 8, amount: 53_700_000, paid: 500_000_000, time: Math.floor(Date.now() / 3.6e6) * 3600 }];
  mints.main.push(NVDA); // a full node would list it
  await toHome(); await page.waitForSelector('text=NVDAx', { timeout: 20000 }); await shot('home-found-token');
  if (!(await page.locator('text=0.537').count())) fail('found token shows the wrong amount');
  await page.waitForSelector('.li:has-text("NVDAx") .coin img', { timeout: 10000 }).catch(() => fail('found token has no picture'));
  if ((await page.locator('.li .coin img').count()) < 4) fail('built-in coin pictures missing on home');
  step('free node refuses token lists: NVDAx bought elsewhere found from recent transactions, named by jupiter, 0.537 shown with its picture');
  freeNode.refuseList = false;
  // tap it on home: its own page, with where you entered (0.5 SOL at $100 for 0.537 = $93.11) and the profit at $100
  await click(`.li[data-go="coin"][data-arg="spl:${NVDA}"]`);
  await waitOr('text=$93.11');
  for (const want of ['+$3.70', '[ SELL ]', '[ BUY ]', '[ SEND ]', '[ RECEIVE ]']) if (!(await page.locator(`text=${want}`).count())) fail('coin page missing ' + want);
  await page.waitForSelector('#chart .ce', { state: 'attached', timeout: 15000 }).catch(() => fail('entry line not on the chart'));
  if (!(await page.locator('#chart .cmk.b').count())) fail('buy not marked on the chart');
  await shot('coin-page');
  step('coin page: entry $93.11 read from the buy transaction (SOL priced at that hour), profit +$3.70, entry line + buy mark on the chart');
  // sell half for SOL
  await click('[data-act="sell"]'); await waitOr('text=SELL NVDAX'); await click('[data-act="pct"][data-v="50"]');
  if ((await page.inputValue('#amt')) !== '0.2685') fail('50% should be 0.2685, got ' + (await page.inputValue('#amt')));
  if (!(await page.locator('#sest', { hasText: 'about 0.2685 SOL' }).count())) fail('sell estimate wrong: ' + (await page.locator('#sest').textContent()));
  await shot('sell'); await click('text=[ REVIEW SALE ]'); await waitOr('text=SELL · REVIEW'); await shot('sell-review');
  const lam0 = svm.main.getBalance(me.sol);
  await hold('[data-hold="swap"]'); await page.waitForSelector('text=SENT', { timeout: 15000 });
  if (tokAmount('main', S.ataOf(me.sol, NVDA)) !== 26_850_000n) fail('sale: NVDAx not taken');
  if (svm.main.getBalance(me.sol) <= lam0) fail('sale: SOL not received');
  await toHome(); await click(`.li[data-go="coin"][data-arg="spl:${NVDA}"]`); await waitOr('text=$93.11');
  if (!(await page.locator('#chart .cmk.s').count())) fail('sale not marked on the chart');
  step('sell 50% of NVDAx for SOL from its page: 0.2685 sold, SOL received, entry still $93.11, sale marked');
  await click('[aria-label="Back"]');
}
await toHome();
await click('nav [data-go="market"]'); await click('[data-act="swap"]'); await click('.cbar [data-c="eth"]'); await page.waitForSelector('text=kyberswap');
await page.fill('#amt', '0.01'); await click('text=[ GET QUOTE ]'); await waitOr('text=SWAP · REVIEW'); await shot('swap-review-eth');
if (!(await page.locator('text=kyberswap router').count())) fail('router not checked');
await hold('[data-hold="swap"]'); await page.waitForSelector('text=SENT', { timeout: 15000 });
if (eth.main.tok[ERC_USDC.main]?.[me.eth0] !== 29_850_000n) fail('kyber swap: USDC not received');
if (eth.main.bal[FEE.evm.toLowerCase()] !== 5n * 10n ** 13n) fail('kyber swap: 0.5% fee did not reach the fee address');
step('swap ETH → USDC via kyberswap (29.85 USDC arrived, 0.00005 ETH fee to the fee address)');
await toHome();
await click('nav [data-go="market"]'); await click('[data-act="swap"]'); await click('.cbar [data-c="eth"]'); await page.waitForSelector('text=kyberswap');
await page.selectOption('#sf', 'erc20:' + ERC_USDC.main); await page.waitForTimeout(200);
await page.fill('#amt', '5'); await click('text=[ GET QUOTE ]'); await waitOr('text=SWAP · REVIEW');
if (!(await page.locator('text=approves exactly 5 USDC, not unlimited').count())) fail('no exact approval');
await hold('[data-hold="swap"]'); await page.waitForSelector('text=SENT', { timeout: 15000 });
if (eth.main.tok[ERC_USDC.main][me.eth0] !== 24_850_000n || eth.main.tok[ERC_USDC.main][FEE.evm.toLowerCase()] !== 25_000n || eth.main.allow[ERC_USDC.main][me.eth0][ROUTER] !== 0n) fail('usdc → eth swap wrong');
step('swap USDC → ETH: exact approval, then swap (allowance back to 0)');
await toHome();
await click('nav [data-go="market"]'); await click('[data-act="swap"]'); await click('.cbar [data-c="base"]'); await page.waitForSelector('text=kyberswap');
await page.fill('#amt', '0.01'); await click('text=[ GET QUOTE ]'); await waitOr('text=SWAP · REVIEW'); await page.waitForTimeout(300); await shot('swap-review-base');
if (!(await page.locator('text=kyberswap router').count())) fail('base router not checked');
await hold('[data-hold="swap"]'); await page.waitForSelector('text=SENT', { timeout: 15000 });
if (evm.base.main.tok[BASE_USDC.main]?.[me.eth0] !== 29_850_000n || seen.eth.at(-1).chain !== 'base') fail('base swap: USDC not received on Base');
step('swap ETH → USDC on Base via kyberswap (29.85 USDC arrived on Base)');
if (!feeSeen.jup || feeSeen.kyber < 3) fail('fee not asked on every swap: ' + JSON.stringify(feeSeen));

// ---- send limit off + quick amounts on send ----
await toHome();
await more('settings'); await click('[data-act="limit"][data-m="0"]'); await page.waitForSelector('text=turn off the send limit'); await shot('limit-off');
await hold('[data-hold="off"]'); await page.waitForSelector('text=tick the box first');
await page.check('#ack'); await hold('[data-hold="off"]'); await page.waitForSelector('text=send limit');
await toHome();
await click('[data-go="send"]'); await page.waitForSelector('#as'); await chainFor('sol'); await page.selectOption('#as', 'sol'); await page.waitForTimeout(150);
await click('.quick button >> text=$100');
if ((await page.inputValue('#amt')) !== '1') fail('quick $100 should fill 1 SOL, got ' + (await page.inputValue('#amt')));
await shot('send-quick');
await page.fill('#to', dest); await page.fill('#amt', '2'); await click('text=[ REVIEW ]'); await page.waitForSelector('text=network:', { timeout: 15000 });
if (!(await page.locator('text=$200.00 · no send limit').count()) || !(await page.locator('text=HOLD TO SIGN · REAL').count())) fail('limit off not applied');
step('limit off: $200 send allowed after tick + hold; quick $5/$100 fill the right amounts');
await click('[aria-label="Back"]'); await page.waitForTimeout(200);
await click('[aria-label="Back"]'); await page.waitForSelector('text=REAL MONEY · UNAUDITED');
await toSettings(); await click('[data-go="net"]'); await click('text=[ BACK TO TESTNET ]');
await page.waitForSelector('text=NO VALUE · PRACTICE'); step('back to testnet');

// ---- NFTs (devnet) ----
await more('nfts'); await page.waitForSelector('.nft', { timeout: 15000 }); await page.waitForTimeout(300); await shot('nfts');
if (await page.locator('.nft img').count()) fail('pictures should be off by default');
await click('text=[ pics on ]'); await page.waitForSelector('.nft img', { timeout: 10000 }); await page.waitForTimeout(300); await shot('nfts-pictures');
await click('.nft'); await page.waitForSelector('text=SEND TO');
await page.fill('#to', friend); await click('text=[ REVIEW ]'); await page.waitForSelector('text=network:', { timeout: 15000 }); await shot('review-nft');
await hold('[data-hold="sign"]'); await page.waitForSelector('text=SENT', { timeout: 15000 });
if (tokAmount('test', S.ataOf(friend, NFT_MINT)) !== 1n || tokAmount('test', S.ataOf(me.sol, NFT_MINT)) !== 0n) fail('nft not moved');
step('NFT: listed from on-chain metadata, picture after opt-in, sent on the token program');
await click('text=[ HOME ]');

// ---- connecting a website (devnet / sepolia) ----
const dapp = await ctx.newPage();
dapp.on('pageerror', (e) => errors.push('dapp pageerror: ' + e.message));
await dapp.goto('https://dapp.test/');
await dapp.waitForFunction(() => window.__voidWallet && window.ethereum?.chainId === '0xaa36a7', null, { timeout: 10000 });
const announced = await dapp.evaluate(() => new Promise((res) => { const l = []; window.addEventListener('eip6963:announceProvider', (e) => l.push(e.detail.info.name)); window.dispatchEvent(new Event('eip6963:requestProvider')); setTimeout(() => res(l), 200); }));
if (!announced.includes('Void Wallet')) fail('EIP-6963 not announced');
// the icon websites show is today's logo (red spiral on a black disc), not an old copy
const wIcon = await dapp.evaluate(() => new Promise((res) => { window.addEventListener('eip6963:announceProvider', (e) => res(e.detail.info.icon)); window.dispatchEvent(new Event('eip6963:requestProvider')); }));
{ const { logoSvg } = await import('../src/logo.js'); if (wIcon !== 'data:image/svg+xml;base64,' + Buffer.from(logoSvg({ size: 128, badge: true, glow: false }).replace(/\n\s*/g, '')).toString('base64')) fail('websites get an old wallet icon'); }
const approval = async (run, act, name) => {
  const waitWin = ctx.waitForEvent('page', { predicate: (p) => p.url().includes('popup.html?req='), timeout: 15000 });
  const res = run();
  const win = await waitWin;
  win.on('pageerror', (e) => errors.push('approval pageerror: ' + e.message));
  await win.waitForSelector('.rowx', { timeout: 20000 }); await win.waitForTimeout(400);
  if (name) await win.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png` });
  const text = await win.locator('body').innerText();
  await act(win, text);
  return { res: await res, text };
};
const yes = async (w) => w.click('[data-act="yes"]');
const holdYes = async (w) => hold('[data-hold="yes"]', w);
const no = async (w) => w.click('[data-act="no"]').catch((e) => { if (!/closed/.test(e.message)) throw e; }); // reject closes the window mid-click
const meEth = me.eth1; // the shield moved ETH to index 1
let r = await approval(() => dapp.evaluate(() => window.ethereum.request({ method: 'eth_requestAccounts' })), yes, 'connect-eth');
if (r.res[0] !== meEth || !r.text.includes('dapp.test')) fail('eth connect: ' + JSON.stringify(r.res));
r = await approval(() => dapp.evaluate((a) => window.ethereum.request({ method: 'personal_sign', params: ['0x' + [...new TextEncoder().encode('hello void')].map((b) => b.toString(16).padStart(2, '0')).join(''), a] }), meEth), holdYes);
if (verifyMessage('hello void', r.res).toLowerCase() !== meEth) fail('personal_sign wrong');
const permit = { domain: { name: 'USDC', version: '2', chainId: 11155111, verifyingContract: E.checksum(ERC_USDC.test) }, primaryType: 'Permit',
  types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }], Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
  message: { owner: E.checksum(meEth), spender: '0x000000000022D473030F116dDEE9F6B43aC78BA3', value: '1000000', nonce: 0, deadline: 1900000000 } };
r = await approval(() => dapp.evaluate(([a, d]) => window.ethereum.request({ method: 'eth_signTypedData_v4', params: [a, d] }), [meEth, JSON.stringify(permit)]), holdYes, 'sign-permit');
if (!r.text.includes('spend your tokens')) fail('permit not flagged');
const { EIP712Domain, ...ptypes } = permit.types;
if (verifyTypedData(permit.domain, ptypes, permit.message, r.res).toLowerCase() !== meEth) fail('typed data signature wrong');
const sink = '0x' + 'cd'.repeat(20);
r = await approval(() => dapp.evaluate(([a, to]) => window.ethereum.request({ method: 'eth_sendTransaction', params: [{ from: a, to, value: '0x38d7ea4c68000' }] }), [meEth, sink]), holdYes, 'dapp-eth-tx');
if (eth.test.bal[sink] !== 10n ** 15n || !/^0x[0-9a-f]{64}$/.test(r.res)) fail('dapp eth tx not applied');
const siwe = `evil.test wants you to sign in with your Ethereum account:\n${E.checksum(meEth)}\n\nURI: https://evil.test\nVersion: 1\nChain ID: 11155111\nNonce: 12345678\nIssued At: 2026-12-15T00:00:00Z`;
r = await approval(() => dapp.evaluate(([a, m]) => window.ethereum.request({ method: 'personal_sign', params: [m, a] }).catch((e) => ({ code: e.code })), [meEth, siwe]), no, 'siwe-wrong-site');
if (!r.text.includes('WRONG SITE') || r.res.code !== 4001) fail('sign-in for another site not blocked');
step('ethereum site: EIP-6963, connect, personal_sign, permit flagged + signed, tx sent, other-site sign-in blocked');

await dapp.evaluate(() => { window.__w = []; window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: { register: (w) => { window.__w.push(w); return () => {}; } } })); });
r = await approval(() => dapp.evaluate(async () => (await window.__w[0].features['standard:connect'].connect()).accounts.map((a) => a.address)), yes);
if (r.res[0] !== me.sol) fail('solana connect');
r = await approval(() => dapp.evaluate(async () => { const w = window.__w[0]; const [o] = await w.features['solana:signMessage'].signMessage({ account: w.accounts[0], message: new TextEncoder().encode('sign in to dapp.test') }); return Array.from(o.signature); }), holdYes);
if (!ed25519.verify(Uint8Array.from(r.res), new TextEncoder().encode('sign in to dapp.test'), base58.decode(me.sol))) fail('solana signMessage wrong');
const friend2 = S.solAddress(C.randomBytes(32));
const unsigned = (ixs) => base64.encode(concatBytes(Uint8Array.of(1), new Uint8Array(64), S.compileMessage(me.sol, ixs, svm.test.latestBlockhash()).bytes));
const sendTx = (b64) => dapp.evaluate(async (b) => { const w = window.__w[0]; try { const [o] = await w.features['solana:signAndSendTransaction'].signAndSendTransaction({ account: w.accounts[0], transaction: Uint8Array.from(atob(b), (c) => c.charCodeAt(0)), chain: 'solana:devnet' }); return Array.from(o.signature); } catch (e) { return { code: e.code }; } }, b64);
r = await approval(() => sendTx(unsigned([S.ix.transfer(me.sol, friend2, 10_000_000n)])), holdYes, 'dapp-sol-tx');
if (!/SOL[\s\S]*−0\.010005/.test(r.text)) fail('balance change not shown: ' + r.text.slice(0, 300));
if (svm.test.getBalance(friend2) !== 10_000_000n) fail('dapp solana tx not executed');
const assign = { programId: S.PROGRAM.system, keys: [{ pubkey: me.sol, isSigner: true, isWritable: true }], data: Uint8Array.of(1, 0, 0, 0, ...base58.decode(S.PROGRAM.token)) };
r = await approval(() => sendTx(unsigned([assign])), no, 'drainer-blocked');
if (!r.text.includes('UNSAFE · BLOCKED') || r.res.code !== 4001) fail('assign drainer not blocked');
step('solana site: wallet standard connect, signMessage, tx with balance preview executed, drainer blocked');

await page.bringToFront();
await more('settings'); await click('[data-go="sites"]'); await page.waitForSelector('text=dapp.test'); await shot('sites');
await click('[data-act="rm"]'); await page.waitForSelector('text=none.');
await dapp.waitForFunction(() => window.ethereum.selectedAddress === null && window.__w[0].accounts.length === 0, null, { timeout: 5000 });
if ((await dapp.evaluate(() => window.ethereum.request({ method: 'eth_accounts' }))).length) fail('still connected');
step('disconnect from settings: the site loses both accounts at once');
await click('[aria-label="Back"]'); await click('nav [data-go="home"]'); await page.waitForSelector('text=NO VALUE · PRACTICE');

await page.reload(); await page.waitForSelector('text=NO VALUE · PRACTICE'); step('session survives reopen');
await click('text=[ lock ]'); await page.waitForSelector('#pw', { timeout: 5000 });
await page.fill('#pw', 'wrong-password'); await page.keyboard.press('Enter'); await page.waitForSelector('text=wrong password', { timeout: 10000 });
await page.fill('#pw', 'Void-test-password-1'); await page.keyboard.press('Enter');
await page.waitForSelector('text=NO VALUE · PRACTICE', { timeout: 15000 }); step('lock / wrong password / unlock');

await ctx.close();
if (!clAsked) errors.push("DAI price never asked from Chainlink");
console.log(JSON.stringify({ sol: seen.sol.length, eth: seen.eth.length, btc: seen.btc.length, errors }));
if (errors.length) process.exit(1);
