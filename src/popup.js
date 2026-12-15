// Void Wallet popup. Real keys, real vault. Testnet by default; mainnet behind a switch with a send limit.
import * as C from './core.js';
import * as S from './sol.js';
import * as E from './eth.js';
import * as Bt from './btc.js';
import { NETS, NATIVE, KNOWN_SPL, KNOWN_ERC20, PRICE_URL, LIMITS } from './net.js';
import qrcode from 'qrcode-generator';
import { base58 } from '@scure/base';
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';

const VERSION = '0.3.0';
const MODES = ['idle', 'calm', 'alert', 'forge', 'swallow', 'jet', 'collapse', 'bloom', 'ripple', 'glitch', 'scan', 'lens', 'hawking', 'tidal', 'nova', 'eclipse', 'orbit', 'pulsar', 'quake', 'dormant'];
const MEANS = ['home, nothing happening', 'every key hidden', 'a key is exposed', 'forging keys', 'sending / moving funds', 'receiving', 'locking', 'unlocking', 'confirmed', 'wrong password', 'checking addresses', 'thinking', 'own node on', 'holding to sign', 'sent', 'loading', 'assets in orbit', 'showing address', 'check this first', 'locked, asleep'];
const DEFAULT_RPC = (net) => ({ sol: NETS[net].sol.rpc, eth: NETS[net].eth.rpc, btc: NETS[net].btc.api });
const ATA_RENT = 2039280n;
const GENESIS_BTC = { main: '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f', test: '00000008819873e925422c1ff0f99f7cc9bbb232af63a077a480a3633bee1ef6' };

// ---------- storage (chrome.storage, with a web fallback for previews) ----------
const ext = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
const area = (name, web) => ({
  get: async (k) => (ext ? (await chrome.storage[name].get(k))[k] : JSON.parse(web.getItem(k) ?? 'null')) ?? null,
  set: async (k, v) => (ext ? chrome.storage[name].set({ [k]: v }) : web.setItem(k, JSON.stringify(v))),
  del: async (k) => (ext ? chrome.storage[name].remove(k) : web.removeItem(k)),
});
const local = area('local', localStorage), session = area('session', sessionStorage);

// ---------- state ----------
let vault = null, meta = null, settings = null;   // stored
let KEY = null, W = null;                          // unlocked only: vault key + derived keys
let F = null;                                      // onboarding scratch
let B = { loading: false, assets: [] };            // balances for the current network
let screen = 'welcome', arg = null, acts = {}, hideBal = false;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (a) => (a.length > 14 ? a.slice(0, 6) + '…' + a.slice(-4) : a);
const $ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const net = () => settings.net;
const N = () => NETS[settings.net];
const M = () => meta[settings.net];
const isMain = () => settings.net === 'main';
const R = {
  sol: () => S.solRpc(settings.rpc[net()].sol),
  eth: () => E.ethRpc(settings.rpc[net()].eth),
  btc: () => Bt.esplora(settings.rpc[net()].btc),
};
const FEE_SYM = { sol: 'SOL', eth: 'ETH', btc: 'BTC' };
const fmtA = (a, v, frac) => C.formatUnits(v, a.decimals, frac ?? (a.decimals > 8 ? 5 : a.decimals));
const fmtC = (chain, v, frac) => C.formatUnits(v, NATIVE[chain].decimals, frac ?? NATIVE[chain].decimals);
const usd = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const saveMeta = () => local.set('meta', meta);
const freshMeta = () => ({ v: 2, test: { ethIndex: 0, book: [], log: [] }, main: { ethIndex: 0, book: [], log: [] } });
const assetById = (id) => B.assets.find((a) => a.id === id);
function usdOf(a, amount = a.balance) {
  const p = a.cg && B.px?.[a.cg];
  return p != null && amount != null ? (Number(amount) / 10 ** a.decimals) * p : null;
}

function makeWallet(mnemonic) {
  const seed = C.seedOf(mnemonic), solPriv = C.solPriv(seed, 0);
  const w = { mnemonic, seed, solPriv, sol: S.solAddress(solPriv), _pq: null, get pq() { return this._pq || (this._pq = C.pqKeys(this.seed)); } };
  setEth(w);
  return w;
}
function setEth(w = W) { w.ethIndex = M().ethIndex; w.ethPriv = C.ethPriv(w.seed, w.ethIndex); w.eth = E.ethAddress(w.ethPriv); }
const btcReceive = () => Bt.btcKey(W.seed, net(), 0, B.btc?.nextReceive ?? 0).address;

async function startSession(key) {
  KEY = key;
  await session.set('s', { key: C.bytesToHex(key), until: Date.now() + settings.lockMin * 60000 });
}
let lastTouch = 0;
async function touch() {
  if (!KEY || Date.now() - lastTouch < 15000) return;
  lastTouch = Date.now();
  await session.set('s', { key: C.bytesToHex(KEY), until: Date.now() + settings.lockMin * 60000 });
}
async function lock() {
  KEY = null; W = null; B = { loading: false, assets: [] };
  await session.del('s');
}

// ---------- black hole ----------
const INNER = '<div class="g"></div><div class="r"></div><div class="p"><div class="d"></div></div><div class="bm"></div><div class="j"></div><div class="h"></div><div class="p f"><div class="d"></div></div><div class="o"><div class="oi"><i></i><i></i><i></i><i></i><i></i><i></i></div></div><div class="o o2"><div class="oi"><i></i><i></i><i></i><i></i></div></div><div class="w"><i></i><i></i><i></i></div><div class="s"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div><div class="k"></div><div class="t"></div><div class="n"></div>';
const bhDiv = (mode, size, id = '') => `<div ${id ? `id="${id}"` : ''} class="bh m-${mode}" aria-hidden="true" style="width:${size}px;height:${size}px">${INNER}</div>`;
const hole = (mode, size) => `<button type="button" class="bh-tap" data-act="tapHole" aria-label="Black hole: tap for the next animation" title="tap: next animation">${bhDiv(mode, size, 'hole')}</button>`;
function setHole(mode) { const h = $('#hole'); if (h) h.className = 'bh m-' + mode; }
function holeMode() { const h = $('#hole'); return h ? h.className.replace(/.*m-(\w+).*/, '$1') : 'idle'; }

let toastT = null;
function toast(msg) {
  let t = $('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 1400);
}

// ---------- shell ----------
function render(html, a = {}) {
  acts = a;
  $('#app').innerHTML = html;
  const f = $('[autofocus]'); if (f) f.focus();
}
const top = (back, label, size = 28) => `<div class="top"><button type="button" class="lnk" data-go="${back}" aria-label="Back">[ &lt; ]</button><span class="sm">${label}</span>${size ? hole('idle', size) : '<span style="width:28px"></span>'}</div>`;
const nav = (on) => `<nav class="nav">${[['home', 'HOME'], ['log', 'LOG'], ['shield', 'SHIELD'], ['settings', 'SET']].map(([k, t]) => `<button type="button" data-go="${k}" class="${on === k ? 'on' : ''}">${t}</button>`).join('')}</nav>`;
const err = (id = 'err') => `<div class="err" id="${id}" role="alert"></div>`;
const setErr = (msg, id = 'err') => { const e = document.getElementById(id); if (e) e.textContent = msg || ''; };

function go(name, a) {
  if (!['welcome', 'why', 'pw', 'forge', 'phrase', 'confirm', 'import', 'sealing', 'lock', 'forgot', 'lab'].includes(name) && !W) name = vault ? 'lock' : 'welcome';
  screen = name; arg = a;
  window.scrollTo(0, 0);
  SCREENS[name](a);
}

// ---------- holding a button (sign, move, wipe) ----------
let holdT = null;
function holdStart(btn) {
  if (btn.disabled) return;
  const fill = btn.querySelector('.fill'); let p = 0;
  const before = holeMode(); setHole('tidal');
  clearInterval(holdT);
  holdT = setInterval(() => {
    p += 5; fill.style.width = p + '%';
    if (p >= 100) { clearInterval(holdT); holdT = null; fill.style.width = '0'; acts[btn.dataset.hold]?.(btn); }
  }, 60);
  btn.dataset.before = before;
}
function holdStop(btn) {
  if (!holdT) return;
  clearInterval(holdT); holdT = null;
  btn.querySelector('.fill').style.width = '0';
  setHole(btn.dataset.before || 'idle');
}
const holdBtn = (act, label) => `<button type="button" class="btn hot hold" data-hold="${act}"><i class="fill"></i><span>[ ${label} ]</span></button>`;

// ---------- the "why void" sheet ----------
const WHY = [
  ['quantum', 'others: curve keys a quantum computer can break.', 'void: adds ML-DSA-65 + ML-KEM-768 keys (NIST), bound to your addresses now.'],
  ['exposure', 'others: reuse an address after its key is on-chain.', 'void: spots exposed keys, moves funds to a fresh one.'],
  ['vault', 'others: PBKDF2 password stretching.', 'void: Argon2id 64 MiB + XChaCha20-Poly1305.'],
  ['backup', 'others: one phrase, one point of failure.', 'void: 3 shards. any 2 restore.'],
  ['privacy', 'others: accounts, analytics, their servers.', 'void: none of that. use your own node.'],
];
function whySheet(back) {
  render(`<div class="scr">
    ${top(back, 'WHY VOID')}
    <h1 style="margin-top:10px"><b>&gt;</b> not a regular wallet</h1>
    <div class="list" style="margin-top:10px">${WHY.map(([k, a, b]) => `<div class="li" style="align-items:flex-start;padding:7px 0;flex-direction:column;gap:1px"><span class="sm red">${k.toUpperCase()}</span><span class="xs mut">${a}</span><span class="xs">${b}</span></div>`).join('')}</div>
    <p class="xs mut" style="margin:8px 0 0">honest: chains don't take post-quantum signatures yet. void gets you ready and hides what it can now.</p>
    <div class="grow"></div>
    <button type="button" class="btn" data-go="${back}" style="margin-top:14px">[ GOT IT ]</button>
  </div>`);
}

// ---------- screens ----------
const SCREENS = {
  welcome() {
    render(`<div class="scr">
      <div class="top"><span class="sm">v${VERSION}</span><span class="sm">SOL · ETH · BTC</span></div>
      <div class="grow" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px">
        ${hole('idle', 200)}
        <div style="text-align:center"><p class="logo">VOID <i>//</i> <span class="mut" style="font-weight:400">wallet</span></p><p class="mut" style="margin:8px 0 0;letter-spacing:1px">quantum-proof. private. yours.</p></div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        <button type="button" class="btn" data-go="pw" data-arg="create">[ CREATE WALLET ]</button>
        <div class="row2"><button type="button" class="btn small" data-go="import">[ IMPORT ]</button><button type="button" class="btn small" data-go="why" data-arg="welcome">[ WHY VOID? ]</button></div>
      </div>
    </div>`);
  },

  why(back) { whySheet(back || (W ? 'settings' : 'welcome')); },

  pw(mode) {
    if (mode === 'create') F = { mode: 'create' };
    if (!F) return go('welcome');
    const imp = F.mode === 'import';
    render(`<form class="scr" data-form="pw" autocomplete="off">
      ${top(imp ? 'import' : 'welcome', imp ? '02 / 02' : '01 / 03')}
      <h1 style="margin-top:34px"><b>&gt;</b> set password</h1>
      <label class="f" for="pw1">PASSWORD · MIN 10</label><input class="in" id="pw1" type="password" autofocus>
      <div class="bar" id="bar"><i></i><i></i><i></i><i></i><span></span></div>
      <label class="f" for="pw2">AGAIN</label><input class="in" id="pw2" type="password">
      <label class="chk"><input type="checkbox" id="ack">no reset. phrase = only backup.</label>
      ${err()}
      <div class="grow"></div>
      <button class="btn" id="go" disabled>[ ${imp ? 'SEAL VAULT' : 'FORGE KEYS'} ]</button>
    </form>`, {
      async submit() {
        const p1 = $('#pw1').value;
        if (p1.length < 10) return setErr('min 10 characters');
        if (p1 !== $('#pw2').value) return setErr("passwords don't match");
        if (!$('#ack').checked) return setErr('tick the box');
        F.pw = p1;
        go(imp ? 'sealing' : 'forge');
      },
    });
    const check = () => {
      const p = $('#pw1').value; let s = 0;
      if (p.length >= 10) s++; if (p.length >= 14) s++;
      if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++; if (/\d/.test(p) && /[^A-Za-z0-9]/.test(p)) s++;
      if (p.length >= 20) s = Math.min(4, s + 1);
      $('#bar').querySelectorAll('i').forEach((el, i) => (el.className = i < s ? (s >= 3 ? 'ok' : 'on') : ''));
      const lab = $('#bar span'); lab.textContent = p ? ['too short', 'weak', 'ok', 'good', 'strong'][s] : ''; lab.className = s >= 3 ? '' : 'red';
      $('#go').disabled = !(p.length >= 10 && p === $('#pw2').value && $('#ack').checked);
    };
    ['#pw1', '#pw2', '#ack'].forEach((s) => $(s).addEventListener('input', check));
  },

  async forge() {
    const rows = ['entropy · 256 bit', 'bip-39 · 24 words', 'ml-dsa-65', 'ml-kem-768'];
    render(`<div class="scr c">
      ${hole('forge', 150)}
      <div class="checks" style="margin-top:28px;width:220px" id="rows">${rows.map((r) => `<div style="opacity:.25"><span style="flex:1;text-align:left" class="mut">${r}</span><b></b></div>`).join('')}</div>
    </div>`);
    const mark = (i) => { const d = $('#rows').children[i]; d.style.opacity = 1; d.querySelector('b').textContent = 'ok'; d.querySelector('b').className = 'red'; };
    await sleep(250);
    F.mnemonic = C.newMnemonic(); mark(0); await sleep(250); mark(1); await sleep(50);
    const pq = C.pqKeys(C.seedOf(F.mnemonic)); mark(2); await sleep(250); mark(3);
    F.fp = C.fingerprint(pq.dsa.publicKey);
    await sleep(500);
    if (screen === 'forge') go('phrase');
  },

  phrase() {
    if (!F?.mnemonic) return go('welcome');
    render(`<div class="scr">
      ${top('pw', '02 / 03')}
      <h1 style="margin-top:22px"><b>&gt;</b> recovery phrase</h1>
      <div class="cover" style="margin-top:14px">
        <div class="words blur" id="words">${F.mnemonic.split(' ').map((w, i) => `<span><i>${i + 1}</i>${esc(w)}</span>`).join('')}</div>
        <button type="button" class="btn" id="rev" data-act="reveal">[ REVEAL ]</button>
      </div>
      <p class="xs" style="margin:14px 0 0;color:var(--txt)">we recommend you write this down physically.</p>
      <p class="xs mut" style="margin:4px 0 0">anyone with these words owns the wallet.</p>
      <div class="grow"></div>
      <button type="button" class="btn" id="done" data-go="confirm" disabled>[ I WROTE IT DOWN ]</button>
    </div>`, { reveal() { $('#words').classList.remove('blur'); $('#rev').remove(); $('#done').disabled = false; } });
  },

  confirm() {
    if (!F?.mnemonic) return go('welcome');
    const words = F.mnemonic.split(' ');
    const ask = [...C.randomBytes(16)].map((b) => b % words.length).filter((v, i, a) => a.indexOf(v) === i).slice(0, 3).sort((a, b) => a - b);
    const rnd = () => C.randomBytes(4).reduce((a, b) => a * 256 + b, 0);
    const opts = ask.map((i) => {
      const o = new Set([words[i]]);
      for (let n = 0; o.size < 4 && n < 200; n++) o.add(n < 100 ? words[rnd() % words.length] : C.WORDS[rnd() % 2048]);
      return [...o].sort();
    });
    const picked = {};
    render(`<div class="scr">
      ${top('phrase', '03 / 03')}
      <h1 style="margin-top:22px"><b>&gt;</b> check 3 words</h1>
      ${ask.map((i, k) => `<label class="f">WORD #${i + 1}</label><div class="pick">${opts[k].map((w) => `<button type="button" data-act="pick" data-i="${i}" data-w="${esc(w)}">${esc(w)}</button>`).join('')}</div>`).join('')}
      ${err()}
      <div class="grow"></div>
      <button type="button" class="btn" id="seal" data-go="sealing" disabled>[ SEAL VAULT ]</button>
    </div>`, {
      pick(b) {
        b.parentElement.querySelectorAll('button').forEach((x) => x.classList.remove('on'));
        b.classList.add('on'); picked[b.dataset.i] = b.dataset.w;
        const ok = ask.every((i) => picked[i] === words[i]);
        const wrong = ask.some((i) => picked[i] && picked[i] !== words[i]);
        setErr(wrong ? 'not quite. check your paper.' : ''); setHole(wrong ? 'glitch' : ok ? 'ripple' : 'idle');
        $('#seal').disabled = !ok;
      },
    });
  },

  import() {
    let tab = 'phrase';
    const draw = () => {
      render(`<form class="scr" data-form="imp" autocomplete="off">
        ${top('welcome', '01 / 02')}
        <h1 style="margin-top:22px"><b>&gt;</b> import</h1>
        <div class="tabs" style="margin-top:16px"><button type="button" data-act="tab" data-t="phrase" class="${tab === 'phrase' ? 'on' : ''}">PHRASE</button><button type="button" data-act="tab" data-t="shards" class="${tab === 'shards' ? 'on' : ''}">2 SHARDS</button></div>
        ${tab === 'phrase'
          ? `<label class="f" for="ph">12 OR 24 WORDS</label><textarea class="in" id="ph" rows="5" spellcheck="false" autofocus></textarea>`
          : `<label class="f" for="s1">SHARD</label><textarea class="in" id="s1" rows="3" spellcheck="false" placeholder="#1 word word …" autofocus></textarea><label class="f" for="s2">ANOTHER SHARD</label><textarea class="in" id="s2" rows="3" spellcheck="false" placeholder="#3 word word …"></textarea>`}
        ${err()}
        <div class="grow"></div>
        <button class="btn">[ NEXT ]</button>
      </form>`, {
        tab(b) { tab = b.dataset.t; draw(); },
        submit() {
          let m;
          if (tab === 'phrase') { m = C.normalizePhrase($('#ph').value); if (!C.validPhrase(m)) { setHole('glitch'); return setErr('not a valid phrase. check spelling and order.'); } }
          else { m = C.joinShards($('#s1').value, $('#s2').value); if (!m) { setHole('glitch'); return setErr('need 2 different valid shards.'); } }
          F = { mode: 'import', mnemonic: m };
          go('pw');
        },
      });
    };
    draw();
  },

  async sealing() {
    if (!F?.mnemonic || !F.pw) return go('welcome');
    render(`<div class="scr c">${hole('eclipse', 170)}<p class="sm mut" style="margin-top:26px">SEALING VAULT</p><p class="xs mut" style="margin:4px 0 0">argon2id · 64 MiB</p></div>`);
    await sleep(60);
    const { blob, key } = await C.seal(F.pw, { mnemonic: F.mnemonic, created: Date.now() });
    vault = blob; meta = freshMeta(); settings.net = 'test'; await local.set('settings', settings);
    if (F.mode === 'import') meta.test.ethIndex = await findEthIndex(F.mnemonic);
    await local.set('vault', vault); await saveMeta();
    W = makeWallet(F.mnemonic); F = null;
    await startSession(key);
    setHole('bloom'); await sleep(900);
    go('home');
  },

  lock() {
    render(`<form class="scr c" data-form="unlock" autocomplete="off">
      <div class="grow"></div>
      ${hole('dormant', 180)}
      <p class="mini" style="margin:24px 0 0">VOID <i>//</i></p>
      <input class="in" id="pw" type="password" placeholder="password" aria-label="Password" autofocus style="margin-top:22px;text-align:center">
      ${err()}
      <button class="btn" style="margin-top:4px">[ UNLOCK ]</button>
      <div class="grow"></div>
      <button type="button" class="lnk xs" data-go="forgot">forgot password? restore</button>
    </form>`, {
      async submit() {
        const pw = $('#pw').value; if (!pw) return;
        setHole('eclipse'); setErr('');
        try {
          const { secret, key } = await C.open(pw, vault);
          W = makeWallet(secret.mnemonic);
          await startSession(key);
          setHole('bloom'); await sleep(800); go('home');
        } catch {
          setHole('glitch'); setErr('wrong password'); $('#pw').select();
          setTimeout(() => screen === 'lock' && setHole('dormant'), 1400);
        }
      },
    });
  },

  forgot() {
    render(`<div class="scr">
      ${top('lock', 'RESTORE')}
      <h1 style="margin-top:22px"><b>&gt;</b> forgot password</h1>
      <p class="mut" style="margin:14px 0 0">there is no reset. wipe this vault, then import your phrase or 2 shards with a new password.</p>
      <div class="grow"></div>
      ${holdBtn('wipe', 'HOLD TO WIPE')}
    </div>`, { wipe });
  },

  home() {
    const ex = exposure();
    const loading = B.loading && !B.at;
    const mode = loading ? 'eclipse' : ex.fixes.length ? 'alert' : ex.score === 100 ? 'calm' : 'orbit';
    const total = B.assets.reduce((s, a) => s + (usdOf(a) || 0), 0);
    const tag = (a) => {
      if (a.id === 'eth' && ex.ethExposed) return ['key on-chain', true];
      if (a.id === 'btc' && ex.btcFix) return ['exposed coins', true];
      if (a.unknown) return ['unknown token', true];
      if (isMain()) { const v = usdOf(a); return [v == null ? N()[a.chain].name : usd(v), false]; }
      return [N()[a.chain].name, false];
    };
    const rows = B.assets.map((a) => {
      const [t, red] = tag(a);
      const amt = hideBal ? '•••' : a.balance == null ? (B.err?.[a.chain] ? '—' : '…') : fmtA(a, a.balance);
      return `<button type="button" class="li btnrow" data-go="send" data-arg="${esc(a.id)}" style="min-height:42px"><span class="k" style="font-size:13px">${esc(a.sym)}</span><span class="v ${red ? 'red' : ''}">${esc(t)}</span><span style="font-size:13px">${amt}</span></button>`;
    }).join('');
    render(`<div class="scr" style="padding-bottom:10px">
      <div class="top"><span class="mini">VOID <i>//</i> <span class="xs ${isMain() ? 'red' : 'mut'}" style="letter-spacing:2px;font-weight:400">${isMain() ? 'MAIN' : 'TEST'}</span></span><span style="display:flex;gap:14px"><button type="button" class="lnk ${ex.score < 100 ? 'red' : ''}" data-go="shield">[${ex.score}]</button><button type="button" class="lnk" data-act="lockNow">[ lock ]</button></span></div>
      <div style="margin-top:2px">${hole(mode, 120)}</div>
      ${isMain() ? `<button type="button" class="big" data-act="hide" style="margin:6px auto 0;display:block;font-size:26px">${hideBal ? '$ ••••' : B.px ? usd(total) : '$ …'}</button>` : ''}
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px"><span class="sm mut">${isMain() ? 'MAINNET · REAL MONEY' : 'TESTNET · NO VALUE'}</span><button type="button" class="lnk sm" data-act="hide">[ ${hideBal ? 'show' : 'hide'} ]</button></div>
      <div class="list" style="margin-top:4px">${rows}</div>
      ${ex.fixes.length ? `<button type="button" class="lnk red xs" data-go="shield" style="display:flex;justify-content:space-between;margin-top:10px"><span>! ${ex.fixes.length} exposed key${ex.fixes.length > 1 ? 's' : ''}</span><span>[ fix ]</span></button>` : ''}
      ${B.err?.any ? `<button type="button" class="lnk red xs" data-act="refresh" style="display:flex;justify-content:space-between;margin-top:8px"><span>! ${esc(B.err.what)} unreachable</span><span>[ retry ]</span></button>` : ''}
      <div class="grow"></div>
      <div class="row3" style="margin-top:12px"><button type="button" class="btn" data-go="send">[ SEND ]</button><button type="button" class="btn" data-go="receive">[ RECV ]</button><button type="button" class="btn" data-go="shield">[ SHIELD ]</button></div>
    </div>${nav('home')}`, {
      hide() { hideBal = !hideBal; go('home'); },
      refresh() { refresh(true); },
      async lockNow() { setHole('collapse'); await sleep(900); await lock(); go('lock'); },
    });
    if (!B.loading && (B.at == null || Date.now() - B.at > 20000)) refresh();
  },

  receive(c = 'sol') {
    const addr = c === 'btc' ? btcReceive() : W[c];
    const qr = qrcode(0, 'M'); qr.addData(addr); qr.make();
    const ex = exposure();
    const note = { sol: 'tokens (USDC…) use this address too.', eth: 'ERC-20 tokens use this address too.', btc: 'a new address each time keeps your key hidden.' }[c];
    render(`<div class="scr">
      ${top('home', 'RECEIVE · ' + N().label)}
      <div class="tabs" style="margin-top:10px;justify-content:center">${['sol', 'eth', 'btc'].map((k) => `<button type="button" data-go="receive" data-arg="${k}" class="${c === k ? 'on' : ''}">${FEE_SYM[k]}</button>`).join('')}</div>
      <div class="qr" style="margin-top:16px">${qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true })}</div>
      <div class="addr" style="margin-top:12px" id="addr">${esc(addr)}</div>
      <div class="row2" style="margin-top:10px"><button type="button" class="btn small" data-act="copy">[ COPY ]</button>
      ${c === 'sol' && !isMain() ? `<button type="button" class="btn small" data-act="air">[ AIRDROP 1 ]</button>`
        : c === 'eth' ? `<button type="button" class="btn small" data-act="fresh" ${ex.ethExposed && !assetById('eth')?.balance ? '' : 'disabled'}>[ NEW ADDRESS ]</button>`
        : `<button type="button" class="btn small" disabled>[ ${N()[c].name.toUpperCase()} ]</button>`}</div>
      ${err()}
      <p class="xs mut" style="margin:auto 0 0;text-align:center">${note}${isMain() ? '' : ' test coins only.'}</p>
    </div>`, {
      async copy() { await navigator.clipboard.writeText(addr); setHole('pulsar'); toast('copied'); },
      async air() {
        setHole('jet'); setErr('');
        try { const sig = await R.sol().airdrop(W.sol, 1_000_000_000n); addLog({ kind: 'airdrop', chain: 'sol', amount: '1', sym: 'SOL', id: sig }); toast('airdrop asked · ~30s'); B.at = null; }
        catch (e) { setHole('glitch'); setErr('faucet said no: ' + e.message.slice(0, 80)); }
      },
      async fresh() { await useFreshEth(); go('receive', 'eth'); },
    });
  },

  send(id = 'sol') {
    const a = assetById(id) || assetById('sol');
    const keep = { to: $('#to')?.value || '', amt: '' };
    const ph = { sol: 'solana address', eth: '0x…', btc: isMain() ? 'bc1…' : 'tb1…' }[a.chain];
    let max = false;
    render(`<form class="scr" data-form="send" autocomplete="off">
      ${top('home', 'SEND · ' + N().label)}
      <label class="f" for="as">ASSET</label>
      <select class="in" id="as">${B.assets.map((x) => `<option value="${esc(x.id)}" ${x.id === a.id ? 'selected' : ''}>${esc(x.sym)} · ${N()[x.chain].name}${x.kind !== 'native' ? ' token' : ''}</option>`).join('')}</select>
      <label class="f" for="to">TO</label><input class="in" id="to" spellcheck="false" placeholder="${ph}" value="${esc(keep.to)}" autofocus>
      <label class="f" for="amt" style="display:flex;justify-content:space-between"><span>AMOUNT · ${esc(a.sym)}</span><button type="button" class="lnk" data-act="max">bal ${a.balance == null ? '…' : fmtA(a, a.balance)} [ max ]</button></label>
      <input class="in" id="amt" inputmode="decimal" placeholder="0.0">
      <div class="xs mut" id="usdv" style="margin-top:6px;min-height:16px"></div>
      ${err()}
      <div class="grow"></div>
      ${isMain() ? `<p class="xs mut" style="margin:0 0 8px">mainnet · limit ${usd(settings.limitUsd)} per send</p>` : ''}
      <button class="btn">[ REVIEW ]</button>
    </form>`, {
      max() {
        if (a.balance == null) return;
        max = true; $('#amt').value = fmtA(a, a.balance, a.decimals); showUsd();
      },
      async submit() {
        setErr('');
        const to = $('#to').value.trim(), amount = C.parseUnits($('#amt').value, a.decimals);
        const okAddr = { sol: S.validSolAddress, eth: E.validEthAddress, btc: (x) => Bt.validBtcAddress(x, net()) }[a.chain](to);
        if (!okAddr) return bad(`not a valid ${N()[a.chain].name} address`);
        if (to.toLowerCase() === (a.chain === 'btc' ? btcReceive() : W[a.chain]).toLowerCase()) return bad("that's you");
        if (!amount || amount <= 0n) return bad('enter an amount');
        if (a.balance == null) return bad('balance not loaded yet');
        if (!max && amount > a.balance) return bad('more than your balance');
        setHole('scan');
        try { go('review', await plan(a, to, amount, max)); } catch (e) { bad(e.message.slice(0, 140)); }
      },
    });
    function bad(m) { setHole('glitch'); setErr(m); }
    function showUsd() { const v = C.parseUnits($('#amt').value, a.decimals); const u = v ? usdOf(a, v) : null; $('#usdv').textContent = isMain() && u != null ? '≈ ' + usd(u) : ''; }
    $('#as').addEventListener('change', (e) => { keep.to = $('#to').value; go('send', e.target.value); $('#to').value = keep.to; });
    $('#amt').addEventListener('input', () => { max = false; showUsd(); });
  },

  review(p) {
    const firstTime = !M().book.includes(p.to.toLowerCase());
    const lookalike = M().book.find((b) => b !== p.to.toLowerCase() && b.slice(0, 4) === p.to.toLowerCase().slice(0, 4) && b.slice(-4) === p.to.toLowerCase().slice(-4));
    const checks = [
      ...(lookalike ? [[false, `looks like ${short(lookalike)} but isn't`]] : []),
      [!firstTime, firstTime ? 'first send to this address' : 'sent here before'],
      ...p.checks,
      [true, `network: ${N()[p.asset.chain].name}`],
    ];
    render(`<div class="scr">
      ${top('send', 'REVIEW · ' + N().label, 0)}
      <div style="margin-top:2px">${hole(lookalike || firstTime ? 'quake' : 'idle', 104)}</div>
      <div style="text-align:center;margin-top:4px"><div style="font-size:24px;font-weight:500">${fmtA(p.asset, p.amount)} ${esc(p.asset.sym)}</div>
      <div class="xs mut" style="margin-top:2px">→ ${esc(short(p.to))} · fee ${fmtC(p.asset.chain, p.fee)} ${FEE_SYM[p.asset.chain]}${p.usd != null ? ' · ≈ ' + usd(p.usd) : ''}</div></div>
      <div class="checks" style="margin-top:14px">${checks.map(([ok, t]) => `<div class="${ok ? '' : 'bad'}"><b>${ok ? 'ok' : '!'}</b><span class="${ok ? 'mut' : ''}">${esc(t)}</span></div>`).join('')}</div>
      ${err()}
      <div class="grow"></div>
      ${p.block ? `<button type="button" class="btn" disabled>[ ${esc(p.block)} ]</button>` : holdBtn('sign', isMain() ? 'HOLD TO SIGN · REAL' : 'HOLD TO SIGN')}
    </div>`, {
      async sign() {
        setHole('swallow'); setErr('');
        try {
          const id = await broadcast(p);
          if (!M().book.includes(p.to.toLowerCase())) M().book.push(p.to.toLowerCase());
          addLog({ kind: 'send', chain: p.asset.chain, amount: fmtA(p.asset, p.amount), sym: p.asset.sym, to: p.to, id });
          B.at = null; if (p.asset.chain === 'btc') B.btcAt = null;
          go('sent', { chain: p.asset.chain, id });
        } catch (e) { setHole('glitch'); setErr(e.message.slice(0, 140)); }
      },
    });
  },

  sent({ chain, id }) {
    render(`<div class="scr">
      <div class="grow" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px">
        ${hole('nova', 190)}
        <span style="font-size:20px;font-weight:700;letter-spacing:6px">SENT</span>
        <span class="xs mut" id="st">confirming… · ${esc(short(id))}</span>
      </div>
      <div class="row2"><a class="btn small" href="${N()[chain].tx(id)}" target="_blank" rel="noreferrer">[ VIEW ]</a><button type="button" class="btn small" data-go="home">[ HOME ]</button></div>
    </div>`);
    watch(chain, id);
  },

  shield() {
    const ex = exposure();
    const ethA = assetById('eth');
    const rows = [
      ['VAULT', 'argon2id · xchacha20', 'ok'],
      ['PQ KEY', 'ml-dsa-65 · ' + C.fingerprint(W.pq.dsa.publicKey), 'ok'],
      ['ETH', ex.ethExposed ? (ex.ethFix ? 'key on-chain · funds at risk' : 'key on-chain · empty') : 'key hidden until you send', ex.ethFix ? '!' : 'ok'],
      ['BTC', ex.btcFix ? `${ex.btcExposed.length} spent-from address${ex.btcExposed.length > 1 ? 'es' : ''} still hold coins` : 'new address each time', ex.btcFix ? '!' : 'ok'],
      ['SOL', 'address = public key. no fix yet', assetById('sol')?.balance ? '~' : 'ok'],
    ];
    const fix = ex.fixes[0];
    render(`<div class="scr">
      ${top('home', 'SHIELD · ' + N().label)}
      <div style="display:flex;flex-direction:column;align-items:center;margin-top:2px">${hole(fix ? 'alert' : ex.score === 100 ? 'calm' : 'orbit', 128)}
      <span style="font-size:32px;font-weight:500;margin-top:2px">${ex.score}<span class="mut" style="font-size:13px"> /100</span></span></div>
      <div class="list" style="margin-top:10px">${rows.map(([k, v, m]) => `<div class="li"><span class="k">${k}</span><span class="v">${esc(v)}</span><span class="${m === '!' ? 'red' : 'mut'}">${m}</span></div>`).join('')}</div>
      ${err()}
      <div class="grow"></div>
      ${fix === 'eth' ? holdBtn('moveEth', 'HOLD: MOVE ETH TO FRESH KEY')
        : fix === 'btc' ? holdBtn('moveBtc', 'HOLD: MOVE EXPOSED BTC')
        : ex.ethExposed && !ethA?.balance ? `<button type="button" class="btn" data-act="fresh">[ USE A FRESH ETH ADDRESS ]</button>`
        : `<button type="button" class="btn" data-go="why" data-arg="shield">[ WHY THIS MATTERS ]</button>`}
    </div>${nav('shield')}`, {
      async moveEth() {
        setHole('swallow'); setErr('');
        try { const id = await moveEth(); go('sent', { chain: 'eth', id }); } catch (e) { setHole('glitch'); setErr(e.message.slice(0, 140)); }
      },
      async moveBtc() {
        setHole('swallow'); setErr('');
        try { const id = await moveBtc(); go('sent', { chain: 'btc', id }); } catch (e) { setHole('glitch'); setErr(e.message.slice(0, 140)); }
      },
      async fresh() { await useFreshEth(); go('shield'); },
    });
    if (B.at == null) refresh();
  },

  log() {
    const items = [...M().log].reverse();
    render(`<div class="scr">
      <div class="top"><span class="mini">LOG <span class="xs mut" style="font-weight:400">${N().label}</span></span>${hole('idle', 28)}</div>
      <div class="list" style="margin-top:12px">${items.length ? items.map((l) => `<div class="li"><span class="k sm ${l.kind === 'send' ? '' : 'mut'}">${l.kind.toUpperCase()}</span><span class="v">${esc(l.amount)} ${esc(l.sym || l.chain.toUpperCase())}${l.to ? ' → ' + esc(short(l.to)) : ''}</span><a class="xs" href="${N()[l.chain].tx(l.id)}" target="_blank" rel="noreferrer">[ view ]</a></div>`).join('') : '<p class="mut" style="margin:30px 0;text-align:center">nothing yet.</p>'}</div>
      <p class="xs mut" style="margin:14px 0 0">kept on this device only.</p>
    </div>${nav('log')}`);
  },

  settings() {
    const item = (go_, label, extra = '', right = '&gt;') => `<button type="button" class="li btnrow" data-go="${go_}" ${extra}><span style="flex:1">${label}</span><span class="mut">${right}</span></button>`;
    render(`<div class="scr">
      <div class="top"><span class="mini">SET</span>${hole('idle', 28)}</div>
      <div class="list" style="margin-top:8px">
        ${item('net', 'network', '', `<span class="${isMain() ? 'red' : ''}">${N().label}</span> &gt;`)}
        <div class="li"><span style="flex:1">send limit <span class="xs mut">mainnet</span></span><span class="seg" style="width:170px">${LIMITS.map((m) => `<button type="button" data-act="limit" data-m="${m}" class="${settings.limitUsd === m ? 'on' : ''}">$${m}</button>`).join('')}</span></div>
        ${item('gate', 'recovery phrase', 'data-arg="phraseView"')}
        ${item('gate', 'backup shards · 2 of 3', 'data-arg="shards"')}
        ${item('tokens', 'ethereum tokens')}
        ${item('pq', 'quantum identity')}
        ${item('rpc', 'own node')}
        ${item('lab', 'void lab · 20 animations')}
        ${item('why', 'why void?', 'data-arg="settings"')}
        <div class="li"><span style="flex:1">auto-lock</span><span class="seg" style="width:150px">${[5, 15, 60].map((m) => `<button type="button" data-act="lockMin" data-m="${m}" class="${settings.lockMin === m ? 'on' : ''}">${m}m</button>`).join('')}</span></div>
        ${item('wipe', '<span class="red">wipe wallet</span>')}
      </div>
      <p class="xs mut" style="margin:12px 0 0">v${VERSION} · no account, no tracking</p>
    </div>${nav('settings')}`, {
      async lockMin(b) { settings.lockMin = +b.dataset.m; await local.set('settings', settings); lastTouch = 0; await touch(); go('settings'); },
      async limit(b) { settings.limitUsd = +b.dataset.m; await local.set('settings', settings); go('settings'); toast('limit ' + usd(settings.limitUsd)); },
    });
  },

  net() {
    const main = isMain();
    render(`<div class="scr">
      ${top('settings', 'NETWORK')}
      <div style="margin-top:4px">${hole(main ? 'alert' : 'calm', 110)}</div>
      <h1 style="margin-top:12px"><b>&gt;</b> ${main ? 'mainnet is on' : 'switch to mainnet'}</h1>
      <div class="checks" style="margin-top:12px">
        <div class="bad"><b>!</b><span>real money. a bug can lose it.</span></div>
        <div class="bad"><b>!</b><span>not audited yet. start small.</span></div>
        <div><b>ok</b><span class="mut">send limit ${usd(settings.limitUsd)} per send (settings)</span></div>
        <div><b>ok</b><span class="mut">every send is simulated before you sign</span></div>
        <div><b>ok</b><span class="mut">keys never leave this device</span></div>
      </div>
      ${main ? '' : `<label class="chk"><input type="checkbox" id="ack">only money i can afford to lose.</label>`}
      ${err()}
      <div class="grow"></div>
      ${main ? `<button type="button" class="btn" data-act="toTest">[ BACK TO TESTNET ]</button>` : holdBtn('toMain', 'HOLD: SWITCH TO MAINNET')}
    </div>`, {
      async toMain() {
        if (!$('#ack').checked) { setHole('glitch'); return setErr('tick the box first'); }
        await switchNet('main'); setHole('bloom'); toast('mainnet on'); await sleep(700); go('home');
      },
      async toTest() { await switchNet('test'); toast('testnet'); go('home'); },
    });
  },

  tokens() {
    const list = settings.tokens[net()] || [];
    render(`<form class="scr" data-form="tok" autocomplete="off">
      ${top('settings', 'TOKENS · ' + N().label)}
      <p class="xs mut" style="margin:14px 0 0">solana tokens show up by themselves. ethereum tokens: ${KNOWN_ERC20[net()].map((t) => t.sym).join(', ')} built in, add others by contract.</p>
      <label class="f" for="ca">ERC-20 CONTRACT</label><input class="in" id="ca" spellcheck="false" placeholder="0x…" autofocus>
      ${err()}
      <div class="list" style="margin-top:6px">${list.map((t, i) => `<div class="li"><span class="k">${esc(t.sym)}</span><span class="v">${esc(short(t.addr))}</span><button type="button" class="lnk xs" data-act="rm" data-i="${i}">[ x ]</button></div>`).join('')}</div>
      <div class="grow"></div>
      <button class="btn">[ ADD TOKEN ]</button>
    </form>`, {
      async submit() {
        const ca = $('#ca').value.trim();
        if (!E.validEthAddress(ca)) return setErr('not a valid contract address');
        setHole('scan');
        try {
          const info = await R.eth().tokenInfo(E.checksum(ca));
          settings.tokens[net()] = [...list.filter((t) => t.addr !== ca.toLowerCase()), { addr: ca.toLowerCase(), sym: info.sym, decimals: info.decimals, custom: true }];
          await local.set('settings', settings); B.at = null; setHole('ripple'); toast(info.sym + ' added'); go('tokens');
        } catch (e) { setHole('glitch'); setErr(e.message.slice(0, 100)); }
      },
      async rm(b) { list.splice(+b.dataset.i, 1); settings.tokens[net()] = list; await local.set('settings', settings); B.at = null; go('tokens'); },
    });
  },

  gate(next) {
    render(`<form class="scr" data-form="gate" autocomplete="off">
      ${top('settings', 'CONFIRM')}
      <h1 style="margin-top:34px"><b>&gt;</b> password</h1>
      <p class="xs mut" style="margin:6px 0 0">make sure nobody can see your screen.</p>
      <input class="in" id="pw" type="password" aria-label="Password" autofocus style="margin-top:20px">
      ${err()}
      <div class="grow"></div>
      <button class="btn">[ SHOW ]</button>
    </form>`, {
      async submit() {
        setHole('eclipse');
        try { await C.open($('#pw').value, vault); go(next); } catch { setHole('glitch'); setErr('wrong password'); }
      },
    });
  },

  phraseView() {
    render(`<div class="scr">
      ${top('settings', 'PHRASE')}
      <h1 style="margin-top:22px"><b>&gt;</b> recovery phrase</h1>
      <div class="words" style="margin-top:14px">${W.mnemonic.split(' ').map((w, i) => `<span><i>${i + 1}</i>${esc(w)}</span>`).join('')}</div>
      <p class="xs" style="margin:14px 0 0">we recommend you write this down physically.</p>
      <div class="grow"></div>
      <button type="button" class="btn" data-go="settings">[ DONE ]</button>
    </div>`);
  },

  shards() {
    const sh = C.makeShards(W.mnemonic);
    render(`<div class="scr">
      ${top('settings', 'SHARDS')}
      <h1 style="margin-top:18px"><b>&gt;</b> 3 shards</h1>
      <p class="xs mut" style="margin:6px 0 0">any 2 restore the wallet. 1 alone reveals nothing. keep them in 3 different places.</p>
      ${sh.map((s) => `<div class="shard"><b>${esc(s.split(' ')[0])}</b> ${esc(s.split(' ').slice(1).join(' '))}</div>`).join('')}
      <p class="xs" style="margin:10px 0 0">we recommend you write these down physically.</p>
      <p class="xs mut" style="margin:2px 0 0">new shards each time. don't mix sets.</p>
      <div class="grow"></div>
      <button type="button" class="btn" data-go="settings" style="margin-top:10px">[ DONE ]</button>
    </div>`);
  },

  pq() {
    const pq = W.pq;
    render(`<div class="scr">
      ${top('settings', 'QUANTUM ID')}
      <div style="margin-top:6px">${hole('orbit', 120)}</div>
      <div class="list" style="margin-top:12px">
        <div class="li"><span class="k">SIGN</span><span class="v">ml-dsa-65 · fips 204</span><span class="xs">${C.fingerprint(pq.dsa.publicKey)}</span></div>
        <div class="li"><span class="k">SEAL</span><span class="v">ml-kem-768 · fips 203</span><span class="xs">${C.fingerprint(pq.kem.publicKey)}</span></div>
        <div class="li"><span class="k">BOUND</span><span class="v">sol ${esc(short(W.sol))} · eth ${esc(short(W.eth))}</span><span class="mut">ok</span></div>
      </div>
      <p class="xs mut" style="margin:12px 0 0">a signed proof linking your addresses to your post-quantum key. keep it: it shows the key was yours before quantum computers arrived.</p>
      ${err()}
      <div class="grow"></div>
      <button type="button" class="btn" data-act="export">[ EXPORT PROOF ]</button>
    </div>`, {
      export() {
        const proof = bindingProof();
        if (!C.pqVerify(C.hexToBytes(proof.mlDsa65.signature), proof.message, C.hexToBytes(proof.mlDsa65.publicKey))) return setErr('self-check failed');
        const url = URL.createObjectURL(new Blob([JSON.stringify(proof, null, 2)], { type: 'application/json' }));
        const a = document.createElement('a'); a.href = url; a.download = 'void-quantum-proof.json'; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        setHole('ripple'); toast('proof saved · verified');
      },
    });
  },

  rpc() {
    const r = settings.rpc[net()], n = N();
    render(`<form class="scr" data-form="rpc" autocomplete="off">
      ${top('settings', 'OWN NODE · ' + n.label)}
      <p class="xs mut" style="margin:12px 0 0">nodes see your addresses. ${isMain() ? 'public solana nodes are slow; a free helius / quicknode url works better.' : ''} https only.</p>
      <label class="f" for="rs">SOLANA ${n.sol.name.toUpperCase()} RPC</label><input class="in" id="rs" spellcheck="false" value="${esc(r.sol)}">
      <label class="f" for="re">ETHEREUM ${n.eth.name.toUpperCase()} RPC</label><input class="in" id="re" spellcheck="false" value="${esc(r.eth)}">
      <label class="f" for="rb">BITCOIN ${n.btc.name.toUpperCase()} ESPLORA API</label><input class="in" id="rb" spellcheck="false" value="${esc(r.btc)}">
      ${err()}
      <div class="grow"></div>
      <div class="row2"><button type="button" class="btn" data-act="def">[ DEFAULT ]</button><button class="btn">[ SAVE ]</button></div>
    </form>`, {
      async def() { settings.rpc[net()] = DEFAULT_RPC(net()); await local.set('settings', settings); resetBalances(); go('rpc'); toast('default nodes'); },
      async submit() {
        const rs = $('#rs').value.trim(), re = $('#re').value.trim(), rb = $('#rb').value.trim().replace(/\/$/, '');
        for (const u of [rs, re, rb]) { try { if (new URL(u).protocol !== 'https:') throw 0; } catch { return setErr('https urls only'); } }
        setHole('scan'); setErr('');
        const defaults = Object.values(DEFAULT_RPC(net()));
        const origins = [rs, re, rb].filter((u) => !defaults.includes(u)).map((u) => new URL(u).origin + '/*');
        if (origins.length && typeof chrome !== 'undefined' && chrome.permissions) {
          const ok = await chrome.permissions.request({ origins }); if (!ok) { setHole('glitch'); return setErr('permission refused'); }
        }
        try {
          if ((await S.solRpc(rs).genesis()) !== n.sol.genesis) throw new Error(`solana node is not ${n.sol.name}`);
          if ((await E.ethRpc(re).chainId()) !== n.eth.chainId) throw new Error(`ethereum node is not ${n.eth.name}`);
          const g = await (await fetch(rb + '/block-height/0')).text();
          if (g.trim() !== GENESIS_BTC[net()]) throw new Error(`bitcoin api is not ${n.btc.name}`);
        } catch (e) { setHole('glitch'); return setErr(e.message.slice(0, 100)); }
        settings.rpc[net()] = { sol: rs, eth: re, btc: rb }; await local.set('settings', settings); resetBalances();
        setHole('hawking'); toast('saved · checked');
      },
    });
  },

  lab(m = 'idle') {
    render(`<div class="scr">
      ${top(W ? 'settings' : 'welcome', 'VOID LAB', 0)}
      <div style="display:flex;flex-direction:column;align-items:center;margin-top:2px">${hole(m, 130)}
      <span class="sm" style="margin-top:4px"><span class="red">${String(MODES.indexOf(m) + 1).padStart(2, '0')}</span> ${m.toUpperCase()}</span><span class="xs mut">${MEANS[MODES.indexOf(m)]}</span></div>
      <div class="lab">${MODES.map((x) => `<button type="button" data-go="lab" data-arg="${x}" class="${x === m ? 'on' : ''}">${bhDiv(x, 44)}${x}</button>`).join('')}</div>
    </div>`);
  },

  wipe() {
    render(`<div class="scr">
      ${top('settings', 'WIPE')}
      <div style="margin-top:20px">${hole('quake', 130)}</div>
      <h1 style="margin-top:20px"><b>&gt;</b> wipe wallet</h1>
      <p class="mut" style="margin:10px 0 0">removes the vault from this browser. only your phrase or 2 shards bring it back.</p>
      <div class="grow"></div>
      ${holdBtn('wipe', 'HOLD TO WIPE')}
    </div>`, { wipe });
  },
};

async function wipe() {
  setHole('collapse');
  await lock();
  await local.del('vault'); await local.del('meta');
  vault = null; meta = null; F = null;
  settings.net = 'test'; await local.set('settings', settings);
  await sleep(700); go('welcome');
}

async function switchNet(n) {
  settings.net = n; await local.set('settings', settings);
  setEth(); resetBalances();
}
function resetBalances() { B = { loading: false, assets: [] }; }

// ---------- balances ----------
function exposure() {
  const ethA = assetById('eth');
  const ethExposed = B.ethNonce != null && B.ethNonce > 0n;
  const ethTokens = B.assets.some((a) => a.kind === 'erc20' && a.balance > 0n);
  const ethFix = ethExposed && ((ethA?.balance ?? 0n) > 0n || ethTokens);
  const btcExposed = (B.btc?.used || []).filter((u) => u.exposed && u.balance > 0n);
  const btcFix = btcExposed.length > 0;
  const solFunds = (assetById('sol')?.balance ?? 0n) > 0n || B.assets.some((a) => a.kind === 'spl' && a.balance > 0n);
  const score = Math.max(0, 100 - (ethFix ? 25 : 0) - (btcFix ? 25 : 0) - (solFunds ? 10 : 0));
  return { ethExposed, ethFix, btcExposed, btcFix, score, fixes: [ethFix && 'eth', btcFix && 'btc'].filter(Boolean) };
}

async function prices() {
  const ids = new Set(Object.values(NATIVE).map((x) => x.cg));
  Object.values(KNOWN_SPL[net()]).forEach((x) => ids.add(x.cg)); KNOWN_ERC20[net()].forEach((x) => ids.add(x.cg));
  const r = await fetch(PRICE_URL([...ids]));
  if (!r.ok) throw new Error('prices ' + r.status);
  const j = await r.json();
  return Object.fromEntries(Object.entries(j).map(([k, v]) => [k, v.usd]));
}

async function refresh(force) {
  if (!W || (B.loading && !force)) return;
  const n = net(); B.loading = true;
  if (screen === 'home' && !B.at) setHole('eclipse');
  const s = R.sol(), e = R.eth(), b = R.btc();
  const ercList = [...KNOWN_ERC20[n], ...(settings.tokens[n] || [])];
  const btcFresh = B.btc && B.btcAt && Date.now() - B.btcAt < 60000 && !force;
  const jobs = {
    sol: s.balance(W.sol), spl: s.tokens(W.sol), eth: e.balance(W.eth), nonce: e.nonce(W.eth),
    erc: Promise.all(ercList.map((t) => e.tokenBalance(E.checksum(t.addr), W.eth).then((v) => ({ ...t, balance: v }), () => ({ ...t, balance: null })))),
    btc: btcFresh ? Promise.resolve(B.btc) : Bt.scan(W.seed, n, b),
    px: n === 'main' ? prices() : Promise.resolve(null),
  };
  const keys = Object.keys(jobs), res = await Promise.allSettled(Object.values(jobs));
  if (net() !== n || !W) return;
  const r = Object.fromEntries(keys.map((k, i) => [k, res[i]]));
  const val = (k) => (r[k].status === 'fulfilled' ? r[k].value : undefined);
  const old = (id) => assetById(id)?.balance ?? null;
  const btcScan = val('btc') ?? B.btc;
  const splAssets = (val('spl') || []).filter((t) => t.account === S.ataOf(W.sol, t.mint, t.program) && (t.balance > 0n || KNOWN_SPL[n][t.mint])).map((t) => {
    const k = KNOWN_SPL[n][t.mint];
    return { id: 'spl:' + t.mint, chain: 'sol', kind: 'spl', sym: k?.sym || t.mint.slice(0, 4) + '…', unknown: !k, cg: k?.cg, decimals: t.decimals, balance: t.balance, mint: t.mint, program: t.program };
  });
  const ercAssets = (val('erc') || []).filter((t) => t.balance != null && (t.balance > 0n || t.custom)).map((t) => ({ id: 'erc20:' + t.addr, chain: 'eth', kind: 'erc20', sym: t.sym, decimals: t.decimals, balance: t.balance, contract: E.checksum(t.addr), cg: t.cg }));
  const fails = [['solana', r.sol], ['ethereum', r.eth], ['bitcoin', r.btc], ['prices', r.px]].filter(([, x]) => x.status === 'rejected').map(([k]) => k);
  B = {
    loading: false, at: Date.now(),
    err: { any: fails.length > 0, what: fails.join(', '), sol: r.sol.status === 'rejected', eth: r.eth.status === 'rejected', btc: r.btc.status === 'rejected' },
    assets: [
      { id: 'sol', chain: 'sol', kind: 'native', ...NATIVE.sol, balance: val('sol') ?? old('sol') },
      { id: 'eth', chain: 'eth', kind: 'native', ...NATIVE.eth, balance: val('eth') ?? old('eth') },
      { id: 'btc', chain: 'btc', kind: 'native', ...NATIVE.btc, balance: btcScan?.balance ?? old('btc') },
      ...splAssets, ...ercAssets,
    ],
    ethNonce: val('nonce') ?? B.ethNonce ?? null,
    btc: btcScan, btcAt: btcFresh ? B.btcAt : r.btc.status === 'fulfilled' ? Date.now() : B.btcAt,
    px: val('px') ?? B.px ?? null,
  };
  if (['home', 'shield'].includes(screen)) go(screen, arg);
}

// ---------- planning a send: every check runs before you can sign ----------
async function plan(a, to, amount, max) {
  const p = await ({ sol: planSol, eth: planEth, btc: planBtc }[a.chain])(a, to, amount, max);
  if (isMain()) {
    const v = usdOf(a, p.amount);
    p.usd = v;
    if (a.cg) {
      if (v == null) { p.checks.push([false, 'no price, so the limit can\'t be checked']); p.block ||= 'NO PRICE · TRY AGAIN'; }
      else if (v > settings.limitUsd) { p.checks.push([false, `${usd(v)} is over your ${usd(settings.limitUsd)} limit`]); p.block ||= `OVER ${usd(settings.limitUsd)} LIMIT`; }
      else p.checks.push([true, `${usd(v)} · under ${usd(settings.limitUsd)} limit`]);
    } else p.checks.push([false, 'unknown token · no price, no limit']);
  }
  return p;
}

async function planSol(a, to, amount, max) {
  const r = R.sol(), checks = []; let block = '';
  const [owner, solBal, price] = await Promise.all([r.accountOwner(to), r.balance(W.sol), r.priorityFee()]);
  if (owner === S.PROGRAM.token || owner === S.PROGRAM.token2022) block = 'TOKEN ACCOUNT · USE WALLET ADDRESS';
  else if (owner && owner !== S.PROGRAM.system) checks.push([false, 'address is a program account']);
  let extra = 0n;
  if (a.kind === 'spl') {
    const ataExists = !!(await r.accountOwner(S.ataOf(to, a.mint, a.program)));
    if (!ataExists) { extra = ATA_RENT; checks.push([true, 'opens their token account · 0.00204 SOL']); }
    else checks.push([true, 'their token account exists']);
  }
  // simulate with a generous limit, then pay for what it used (+25%)
  const bh = await r.blockhash();
  const simAmount = a.kind === 'native' && max ? (amount > 200_000n ? amount - 100_000n : 1n) : amount;
  const sim = await r.simulate(S.signMessage(W.solPriv, S.compileMessage(W.sol, [S.ix.cuLimit(400_000), ...S.sendInstructions(W.sol, a, to, simAmount)], bh)).tx);
  const units = Math.min(400_000, Math.ceil((sim.unitsConsumed || 50_000) * 1.25) + 1000);
  const fee = S.SOL.fee + (BigInt(units) * price + 999_999n) / 1_000_000n;
  if (a.kind === 'native' && max) amount = solBal - fee;
  if (sim.err) { block ||= 'SIMULATION FAILED'; checks.push([false, 'simulation: ' + simError(sim)]); }
  else checks.push([true, `simulated · ${sim.unitsConsumed ?? '?'} compute units`]);
  if (a.kind === 'native') {
    const left = solBal - amount - fee;
    if (left < 0n) block ||= 'NOT ENOUGH SOL';
    else if (left > 0n && left < S.SOL.rentMin) block ||= 'LEAVE 0 OR ≥ 0.00089 SOL';
    if (!owner && amount < S.SOL.rentMin) { checks.push([false, 'new account needs ≥ 0.00089 SOL']); block ||= 'AMOUNT TOO SMALL'; }
  } else {
    if (amount > a.balance) block ||= 'NOT ENOUGH ' + a.sym;
    if (fee + extra > solBal) { checks.push([false, 'not enough SOL for the fee']); block ||= 'NEED SOL FOR FEES'; }
  }
  if (a.unknown) checks.push([false, 'unknown token. check the mint.']);
  checks.push([true, `only ${fmtA(a, amount)} ${a.sym} + fee leaves`]);
  return { asset: a, to, amount, fee: fee + extra, units, price, checks, block };
}
function simError(sim) {
  const log = (sim.logs || []).reverse().find((l) => /error|insufficient|failed/i.test(l));
  return (log || JSON.stringify(sim.err)).replace(/^Program log: /, '').slice(0, 90);
}

async function planEth(a, to, amount, max) {
  const r = R.eth(), checks = []; let block = '';
  const [cid, f, bal] = await Promise.all([r.chainId(), r.fees(), r.balance(W.eth)]);
  if (cid !== N().eth.chainId) throw new Error(`node is not ${N().eth.name}`);
  checks.push([true, `chain id ${cid}`]);
  const tok = a.kind === 'erc20';
  const call = tok ? { from: W.eth, to: a.contract, value: 0n, data: E.erc20.transfer(to, amount) } : { from: W.eth, to, value: max ? 0n : amount, data: '0x' };
  let gas;
  try { gas = await r.estimateGas(call); checks.push([true, 'simulated ok']); }
  catch (e) { gas = tok ? 80000n : 21000n; checks.push([false, 'simulation: ' + e.message.slice(0, 80)]); block = 'SIMULATION FAILED'; }
  if (gas > 21000n) gas = (gas * 12n) / 10n;
  const fee = gas * f.maxFeePerGas;
  if (!tok && max) { amount = bal - fee; call.value = amount; }
  if (!tok && amount + fee > bal) block ||= 'NOT ENOUGH ETH';
  if (tok && amount > a.balance) block ||= 'NOT ENOUGH ' + a.sym;
  if (tok && fee > bal) { checks.push([false, 'not enough ETH for gas']); block ||= 'NEED ETH FOR GAS'; }
  if (amount <= 0n) block ||= 'NOTHING LEFT AFTER FEE';
  checks.push([true, `max fee ${fmtC('eth', fee, 6)} ETH`]);
  return { asset: a, to, amount, fee, gas, fees: f, txTo: call.to, value: tok ? 0n : amount, data: tok ? E.erc20.transfer(to, amount) : '0x', checks, block };
}

async function btcUtxos() {
  const api = R.btc();
  const scan = B.btc && B.btcAt && Date.now() - B.btcAt < 60000 ? B.btc : await Bt.scan(W.seed, net(), api);
  B.btc = scan; B.btcAt = Date.now();
  const lists = await Promise.all(scan.used.filter((u) => u.balance > 0n).map(async (u) => (await api.utxos(u.address)).map((x) => ({ txid: x.txid, vout: x.vout, value: BigInt(x.value), key: u, exposed: u.exposed }))));
  return { scan, utxos: lists.flat() };
}
async function planBtc(a, to, amount, max) {
  const api = R.btc(), checks = []; let block = '';
  const [{ scan, utxos }, feeRate] = await Promise.all([btcUtxos(), api.feeRate()]);
  const change = Bt.btcKey(W.seed, net(), 1, scan.nextChange).address;
  let built;
  try { built = Bt.buildSend({ utxos, to, amount, feeRate, changeAddress: change, net: net(), sweep: max }); }
  catch (e) { return { asset: a, to, amount, fee: 0n, checks: [[false, e.message]], block: e.message.toUpperCase().slice(0, 30) }; }
  const exposedIn = utxos.filter((u) => u.exposed).length;
  if (exposedIn) checks.push([true, `spends ${exposedIn} exposed coin${exposedIn > 1 ? 's' : ''} first`]);
  checks.push([true, built.change ? 'change → fresh address' : 'no change']);
  checks.push([true, `${feeRate} sat/vB · ${built.vsize} vB`]);
  return { asset: a, to, amount: built.send, fee: built.fee, hex: built.hex, txid: built.txid, checks, block };
}

async function broadcast(p) {
  const c = p.asset.chain;
  if (c === 'sol') {
    const r = R.sol(), bh = await r.blockhash();
    const ixs = [S.ix.cuLimit(p.units), ...(p.price > 0n ? [S.ix.cuPrice(p.price)] : []), ...S.sendInstructions(W.sol, p.asset, p.to, p.amount)];
    return r.send(S.signMessage(W.solPriv, S.compileMessage(W.sol, ixs, bh)).tx);
  }
  if (c === 'eth') {
    const r = R.eth();
    const [cid, nonce] = await Promise.all([r.chainId(), r.nonce(W.eth, 'pending')]);
    if (cid !== N().eth.chainId) throw new Error(`node is not ${N().eth.name}`);
    const { raw, hash } = E.signTransfer(W.ethPriv, { chainId: cid, nonce, ...p.fees, gas: p.gas, to: E.checksum(p.txTo), value: p.value, data: p.data });
    return (await r.send(raw)) || hash;
  }
  return R.btc().broadcast(p.hex);
}

async function watch(chain, id) {
  for (let i = 0; i < 40 && screen === 'sent'; i++) {
    await sleep(i ? 3000 : 1500);
    try {
      let done = false, failed = false, pending = '';
      if (chain === 'sol') { const s = await R.sol().status(id); done = s && ['confirmed', 'finalized'].includes(s.confirmationStatus); failed = !!s?.err; }
      else if (chain === 'eth') { const rc = await R.eth().receipt(id); done = !!rc; failed = rc && rc.status === '0x0'; }
      else { const s = await R.btc().status(id); done = s.confirmed; pending = 'in mempool · waits for a block'; }
      if (screen !== 'sent') return;
      if (failed) { setHole('glitch'); $('#st').textContent = 'failed on-chain'; return; }
      if (done) { setHole('ripple'); $('#st').textContent = 'confirmed · ' + short(id); B.at = null; return; }
      if (pending) { setHole('ripple'); $('#st').textContent = pending + ' · ' + short(id); return; }
    } catch { /* keep waiting */ }
  }
}

function addLog(entry) { M().log.push({ t: Date.now(), ...entry }); M().log = M().log.slice(-100); saveMeta(); }

// ---------- shield moves ----------
async function nextCleanEthIndex() {
  const r = R.eth();
  for (let i = W.ethIndex + 1; i < W.ethIndex + 20; i++) {
    if ((await r.nonce(E.ethAddress(C.ethPriv(W.seed, i)))) === 0n) return i;
  }
  throw new Error('no clean address found');
}
async function useFreshEth() {
  try { M().ethIndex = await nextCleanEthIndex(); } catch { M().ethIndex = W.ethIndex + 1; }
  await saveMeta(); setEth(); resetBalances();
  setHole('ripple'); toast('fresh address');
}
// Moves every ERC-20 token, then the ETH left after gas, from the exposed key to a never-used one.
async function moveEth() {
  const r = R.eth();
  const [cid, f, next] = await Promise.all([r.chainId(), r.fees(), nextCleanEthIndex()]);
  if (cid !== N().eth.chainId) throw new Error(`node is not ${N().eth.name}`);
  const dest = E.ethAddress(C.ethPriv(W.seed, next));
  let nonce = await r.nonce(W.eth, 'pending');
  const toks = B.assets.filter((a) => a.kind === 'erc20' && a.balance > 0n);
  let lastId = null, spent = 0n;
  for (const t of toks) {
    const data = E.erc20.transfer(dest, t.balance);
    const gas = ((await r.estimateGas({ from: W.eth, to: t.contract, data })) * 12n) / 10n;
    const { raw, hash } = E.signTransfer(W.ethPriv, { chainId: cid, nonce: nonce++, ...f, gas, to: t.contract, value: 0n, data });
    lastId = (await r.send(raw)) || hash; spent += gas * f.maxFeePerGas;
    addLog({ kind: 'move', chain: 'eth', amount: fmtA(t, t.balance), sym: t.sym, to: dest, id: lastId });
  }
  const bal = await r.balance(W.eth), value = bal - spent - E.ETH.gas * f.maxFeePerGas;
  if (value > 0n) {
    const { raw, hash } = E.signTransfer(W.ethPriv, { chainId: cid, nonce: nonce++, ...f, gas: E.ETH.gas, to: dest, value });
    lastId = (await r.send(raw)) || hash;
    addLog({ kind: 'move', chain: 'eth', amount: fmtC('eth', value, 6), sym: 'ETH', to: dest, id: lastId });
  }
  if (!lastId) throw new Error('nothing to move after gas');
  M().ethIndex = next; await saveMeta(); setEth(); resetBalances();
  return lastId;
}
// Sends the coins sitting on already-spent-from addresses to a fresh change address.
async function moveBtc() {
  const api = R.btc();
  const [{ scan, utxos }, feeRate] = await Promise.all([btcUtxos(), api.feeRate()]);
  const exposed = utxos.filter((u) => u.exposed);
  if (!exposed.length) throw new Error('nothing exposed');
  const dest = Bt.btcKey(W.seed, net(), 1, scan.nextChange).address;
  const built = Bt.buildSend({ utxos: exposed, to: dest, amount: 0n, feeRate, changeAddress: dest, net: net(), sweep: true });
  const id = await api.broadcast(built.hex);
  addLog({ kind: 'move', chain: 'btc', amount: fmtC('btc', built.send, 8), sym: 'BTC', to: dest, id });
  B.btcAt = null; B.at = null;
  return id;
}

// On import, use the first Ethereum account that has not exposed its key.
async function findEthIndex(mnemonic) {
  try {
    const seed = C.seedOf(mnemonic), r = E.ethRpc(settings.rpc.test.eth);
    for (let i = 0; i < 10; i++) {
      const a = E.ethAddress(C.ethPriv(seed, i)), [n, b] = await Promise.all([r.nonce(a), r.balance(a)]);
      if (n === 0n || b > 0n) return i;
    }
  } catch { /* offline: start at 0 */ }
  return 0;
}

function bindingProof() {
  const pq = W.pq, btcAddr = Bt.btcKey(W.seed, 'main', 0, 0).address;
  const msg = ['void-wallet quantum binding v1', `solana:${W.sol}`, `ethereum:${W.eth}`, `bitcoin:${btcAddr}`,
    `ml-dsa-65:${C.bytesToHex(sha256(pq.dsa.publicKey))}`, `ml-kem-768:${C.bytesToHex(sha256(pq.kem.publicKey))}`, `date:${new Date().toISOString().slice(0, 10)}`].join('\n');
  const m = new TextEncoder().encode(msg);
  return {
    format: 'void-pq-binding/1', message: msg,
    mlDsa65: { publicKey: C.bytesToHex(pq.dsa.publicKey), signature: C.bytesToHex(C.pqSign(m, pq.dsa.secretKey)) },
    mlKem768: { publicKey: C.bytesToHex(pq.kem.publicKey) },
    solana: { address: W.sol, signature: base58.encode(ed25519.sign(m, W.solPriv)) },
    ethereum: { address: W.eth, signature: E.personalSign(W.ethPriv, msg) },
  };
}

// ---------- events ----------
document.addEventListener('click', (ev) => {
  touch();
  const g = ev.target.closest('[data-go]');
  if (g && !g.disabled) { ev.preventDefault(); return go(g.dataset.go, g.dataset.arg); }
  const a = ev.target.closest('[data-act]');
  if (!a || a.disabled) return;
  if (a.dataset.act === 'tapHole') {
    const h = a.querySelector('.bh'), cur = MODES.indexOf(h.className.replace(/.*m-(\w+).*/, '$1'));
    const next = MODES[(cur + 1) % MODES.length]; h.className = 'bh m-' + next; toast('// ' + next);
    return;
  }
  acts[a.dataset.act]?.(a);
});
document.addEventListener('submit', (ev) => { ev.preventDefault(); touch(); acts.submit?.(); });
document.addEventListener('pointerdown', (ev) => { const b = ev.target.closest('[data-hold]'); if (b) { ev.preventDefault(); holdStart(b); } });
['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => document.addEventListener(t, (ev) => { const b = ev.target.closest?.('[data-hold]'); if (b) holdStop(b); }, true));
document.addEventListener('keydown', (ev) => { const b = ev.target.closest?.('[data-hold]'); if (b && (ev.key === ' ' || ev.key === 'Enter') && !ev.repeat) { ev.preventDefault(); holdStart(b); } });
document.addEventListener('keyup', (ev) => { const b = ev.target.closest?.('[data-hold]'); if (b && (ev.key === ' ' || ev.key === 'Enter')) holdStop(b); });

// ---------- boot ----------
(async function boot() {
  [vault, meta, settings] = await Promise.all([local.get('vault'), local.get('meta'), local.get('settings')]);
  settings = { lockMin: 15, net: 'test', limitUsd: 100, tokens: { test: [], main: [] }, ...(settings || {}) };
  // v0.2 kept one set of testnet nodes
  if (!settings.rpc || settings.rpc.sol) settings.rpc = { test: { ...DEFAULT_RPC('test'), ...(settings.rpc?.sol ? { sol: settings.rpc.sol, eth: settings.rpc.eth } : {}) }, main: DEFAULT_RPC('main') };
  if (meta && meta.v !== 2) meta = { ...freshMeta(), test: { ethIndex: meta.ethIndex || 0, book: meta.book || [], log: meta.log || [] } };
  if (!vault) { settings.net = 'test'; if (!(await local.get('seenWhy'))) { await local.set('seenWhy', 1); return go('why', 'welcome'); } return go('welcome'); }
  meta = meta || freshMeta();
  const s = await session.get('s');
  if (s && s.until > Date.now()) {
    try { const key = C.hexToBytes(s.key), secret = C.openWithKey(key, vault); W = makeWallet(secret.mnemonic); KEY = key; await touch(); return go('home'); }
    catch { /* stale */ }
  }
  await session.del('s');
  go('lock');
})();
