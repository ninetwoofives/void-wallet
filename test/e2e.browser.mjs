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
import * as C from '../src/core.js';
import * as S from '../src/sol.js';
import * as E from '../src/eth.js';
import * as Bt from '../src/btc.js';

const { chromium } = createRequire(import.meta.url)('playwright'); // the browser preinstalled on this machine
const EXT = path.resolve('dist'), SHOTS = process.argv[2] || 'shots', PROFILE = '/tmp/void-e2e-profile';
rmSync(PROFILE, { recursive: true, force: true }); mkdirSync(SHOTS, { recursive: true });
const extId = [...createHash('sha256').update(EXT).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
const errors = [], seen = { sol: [], eth: [], btc: [] };
const step = (s) => console.log('·', s);
const fail = (m) => { throw new Error(m); };

// ---------------- Solana: LiteSVM per network ----------------
const USDC = { test: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', main: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' };
const GEN = { test: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG', main: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' };
const svm = { test: new LiteSVM().withDefaultPrograms(), main: new LiteSVM().withDefaultPrograms() };
const mints = { test: [USDC.test], main: [USDC.main] };
function packMint(decimals) { const d = new Uint8Array(82); new DataView(d.buffer).setBigUint64(36, 10n ** 15n, true); d[44] = decimals; d[45] = 1; return d; }
function packTok(mint, owner, amount) { const d = new Uint8Array(165), v = new DataView(d.buffer); d.set(base58.decode(mint), 0); d.set(base58.decode(owner), 32); v.setBigUint64(64, amount, true); d[108] = 1; return d; }
const tokAmount = (net, addr) => { const a = svm[net].getAccount(addr); return a.exists ? new DataView(a.data.buffer, a.data.byteOffset).getBigUint64(64, true) : null; };
for (const net of ['test', 'main']) svm[net].setAccount({ address: USDC[net], data: packMint(6), executable: false, lamports: lamports(10_000_000n), programAddress: S.PROGRAM.token, space: 82n });

function solHandler(net) {
  const vm = svm[net];
  return ({ method, params }) => {
    switch (method) {
      case 'getGenesisHash': return GEN[net];
      case 'getBalance': return { context: { slot: 1 }, value: Number(vm.getBalance(params[0]) ?? 0n) };
      case 'getLatestBlockhash': return { context: { slot: 1 }, value: { blockhash: vm.latestBlockhash(), lastValidBlockHeight: 1000 } };
      case 'getAccountInfo': { const a = vm.getAccount(params[0]); return { context: { slot: 1 }, value: a.exists ? { owner: a.programAddress, lamports: Number(a.lamports), data: ['', 'base64'], executable: false } : null }; }
      case 'getRecentPrioritizationFees': return [{ slot: 1, prioritizationFee: 0 }, { slot: 2, prioritizationFee: 1000 }, { slot: 3, prioritizationFee: 2000 }];
      case 'getTokenAccountsByOwner': {
        const owner = params[0], prog = params[1].programId;
        return { context: { slot: 1 }, value: mints[net].map((m) => [m, S.ataOf(owner, m, prog)]).filter(([, ata]) => vm.getAccount(ata).exists)
          .map(([m, ata]) => ({ pubkey: ata, account: { data: { parsed: { info: { mint: m, owner, tokenAmount: { amount: String(tokAmount(net, ata)), decimals: 6 } } } } } })) };
      }
      case 'simulateTransaction': {
        const r = vm.simulateTransaction(getTransactionDecoder().decode(base64.decode(params[0])));
        const failed = typeof r.err === 'function';
        const meta = r.meta();
        return { context: { slot: 1 }, value: { err: failed ? String(r.err()) : null, logs: meta.logs(), unitsConsumed: Number(meta.computeUnitsConsumed()) } };
      }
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
const CHAIN = { test: 11155111n, main: 1n };
const ERC_USDC = { test: '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238', main: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' };
const eth = { test: { bal: {}, nonce: {}, tok: {} }, main: { bal: {}, nonce: {}, tok: {} } };
const BASE = 1_000_000_000n, TIP = 1_500_000_000n;
function ethHandler(net) {
  const st = eth[net], lc = (a) => a.toLowerCase();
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
        if (data.startsWith('0x70a08231')) return '0x' + tokBal(to, '0x' + data.slice(34)).toString(16).padStart(64, '0');
        if (data === E.erc20.decimals) return '0x' + '6'.padStart(64, '0');
        if (data === E.erc20.symbol) return '0x' + Buffer.from('MOCK'.padEnd(32, '\0')).toString('hex');
        return '0x';
      }
      case 'eth_estimateGas': {
        const { from, to, value, data } = params[0];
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
        if (t.data && t.data !== '0x') {
          const x = E.erc20.decodeTransfer(t.data), tk = lc(t.to);
          if (!x || tokBal(tk, from) < x.amount) fail('token transfer would revert');
          st.tok[tk][from] -= x.amount; st.tok[tk][lc(x.to)] = tokBal(tk, x.to) + x.amount;
        } else st.bal[lc(t.to)] = (st.bal[lc(t.to)] ?? 0n) + t.value;
        seen.eth.push({ net, from: t.from, to: t.to, value: t.value, data: t.data });
        return t.hash;
      }
      case 'eth_getTransactionReceipt': return { status: '0x1' };
    }
    fail('unmocked eth ' + method);
  };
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
        const address = bitcoin.address.fromOutputScript(o.script, NETB[net]);
        st.utxos.push({ txid, vout, value: Number(o.value), address });
        const s = statOf(st, address); s.funded_txo_count++; s.funded_txo_sum += Number(o.value); s.tx_count++;
      });
      seen.btc.push({ net, txid, ins: tx.ins.length, outs: tx.outs.map((o) => [bitcoin.address.fromOutputScript(o.script, NETB[net]), Number(o.value)]), fee: inSum - outSum, vsize: tx.virtualSize() });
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
await ctx.route('https://api.devnet.solana.com/**', rpcRoute(solHandler('test')));
await ctx.route('https://api.mainnet-beta.solana.com/**', rpcRoute(solHandler('main')));
await ctx.route('https://ethereum-sepolia-rpc.publicnode.com/**', rpcRoute(ethHandler('test')));
await ctx.route('https://ethereum-rpc.publicnode.com/**', rpcRoute(ethHandler('main')));
await ctx.route('https://mempool.space/signet/api/**', (r) => btcRoute('test', r));
await ctx.route(/^https:\/\/mempool\.space\/api\//, (r) => btcRoute('main', r));
await ctx.route('https://api.coingecko.com/**', (r) => r.fulfill({ json: { solana: { usd: 100 }, ethereum: { usd: 3000 }, bitcoin: { usd: 90000 }, 'usd-coin': { usd: 1 }, tether: { usd: 1 }, dai: { usd: 1 }, bonk: { usd: 0.00002 }, 'jupiter-exchange-solana': { usd: 0.5 } } }));

const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && !/favicon/.test(m.text()) && errors.push('console: ' + m.text()));
let n = 0; const shot = async (name) => page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png` });
const click = (sel) => page.locator(sel).first().click();
const hold = async (sel) => { const b = page.locator(sel).first(); const box = await b.boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.waitForTimeout(1600); await page.mouse.up(); };
const holeMode = () => page.locator('#hole').getAttribute('class');
const review = async (asset, to, amount) => {
  await click('[data-go="send"]'); await page.waitForSelector('#as');
  await page.selectOption('#as', asset); await page.waitForTimeout(150);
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
btcFund('test', me.btc('test', 0, 0), 40_000, true);
btcFund('test', me.btc('test', 0, 1), 100_000);
step('wallet created, testnet funded');
await click('#done');
for (const lab of await page.locator('label.f').allTextContents()) { const i = +lab.match(/#(\d+)/)[1] - 1; await page.locator(`button[data-act="pick"][data-i="${i}"][data-w="${words[i]}"]`).click(); }
await click('#seal');
await page.waitForSelector('text=TESTNET · NO VALUE', { timeout: 20000 });
await page.waitForSelector('text=exposed coins', { timeout: 15000 }); await page.waitForTimeout(600); await shot('home-test');
const rows = await page.locator('.list .li').allTextContents();
for (const want of ['SOL', 'ETH', 'BTC', 'USDC']) if (!rows.some((r) => r.includes(want))) fail('missing row ' + want + ': ' + rows.join(' / '));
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
step(`shield: USDC + ETH moved off the exposed key (old key left ${eth.test.bal[me.eth0]} wei dust)`);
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
await click('text=[ HOME ]');

// ---------------- mainnet ----------------
svm.main.airdrop(me.sol, lamports(3_000_000_000n)); // $300 at the mock price
await click('[data-go="settings"]'); await click('[data-go="net"]'); await page.waitForTimeout(300); await shot('net-switch');
await hold('[data-hold="toMain"]'); await page.waitForSelector('text=tick the box first');
await page.check('#ack'); await hold('[data-hold="toMain"]');
await page.waitForSelector('text=MAINNET · REAL MONEY', { timeout: 15000 }); await page.waitForSelector('text=$300.00', { timeout: 15000 }); await page.waitForTimeout(500); await shot('home-main');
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
await click('[data-go="settings"]'); await click('[data-go="net"]'); await click('text=[ BACK TO TESTNET ]');
await page.waitForSelector('text=TESTNET · NO VALUE'); step('back to testnet');

await page.reload(); await page.waitForSelector('text=TESTNET · NO VALUE'); step('session survives reopen');
await click('text=[ lock ]'); await page.waitForSelector('#pw', { timeout: 5000 });
await page.fill('#pw', 'wrong-password'); await page.keyboard.press('Enter'); await page.waitForSelector('text=wrong password', { timeout: 10000 });
await page.fill('#pw', 'Void-test-password-1'); await page.keyboard.press('Enter');
await page.waitForSelector('text=TESTNET · NO VALUE', { timeout: 15000 }); step('lock / wrong password / unlock');

await ctx.close();
console.log(JSON.stringify({ sol: seen.sol.length, eth: seen.eth.length, btc: seen.btc.length, errors }));
if (errors.length) process.exit(1);
