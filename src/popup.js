// Void Wallet popup. Real keys, real vault. Testnet by default; mainnet behind a switch with a send limit.
import * as C from './core.js';
import * as S from './sol.js';
import * as E from './eth.js';
import * as Bt from './btc.js';
import * as CH from './chart.js';
import { NETS, NATIVE, KNOWN_SPL, KNOWN_ERC20, LIMITS, EVM, ARC_USDC_ERC20 } from './net.js';
import * as PY from './pyth.js';
import * as CL from './chainlink.js';
import * as NFT from './nft.js';
import * as SW from './swap.js';
import { FEE, feePct } from './fee.js';
import { COIN_PNG } from './coins.js';
import * as EN from './entry.js';
import { logoSvg } from './logo.js';
import * as QV from './vault.js';
import { vaultDoor, playDoor, playStack, spinDial, startVaultHole, balSize } from './vaulthole.js';
import qrcode from 'qrcode-generator';
import { base58, base64 } from '@scure/base';
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { startHoles, pulseHole } from './blackhole.js';

const VERSION = '0.11.4';
const MODES = ['idle', 'calm', 'alert', 'forge', 'swallow', 'jet', 'collapse', 'bloom', 'ripple', 'glitch', 'scan', 'lens', 'hawking', 'tidal', 'nova', 'eclipse', 'orbit', 'pulsar', 'quake', 'dormant'];
const MEANS = ['home, nothing happening', 'every key hidden', 'a key is exposed', 'forging keys', 'sending / moving funds', 'receiving', 'locking', 'unlocking', 'confirmed', 'wrong password', 'checking addresses', 'thinking', 'own node on', 'holding to sign', 'sent', 'loading', 'assets in orbit', 'showing address', 'check this first', 'locked, asleep'];
const DEFAULT_RPC = (net) => ({ sol: NETS[net].sol.rpc, btc: NETS[net].btc.api, ...Object.fromEntries(EVM.map((c) => [c, NETS[net][c].rpc])) });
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
const PREVIEW = !!globalThis.VOID_PREVIEW;          // the web preview only: adds a skip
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
  evm: (c) => E.ethRpc(settings.rpc[net()][c] || NETS[net()][c].rpc),
  eth: () => R.evm('eth'),
  // the default server comes with a backup; a server you typed in SET is used alone
  btc: () => { const n = NETS[net()].btc, u = settings.rpc[net()].btc; return Bt.esplora(u === n.api ? [u, ...(n.alt || [])] : u); },
};
const FEE_SYM = Object.fromEntries(Object.entries(NATIVE).map(([k, v]) => [k, v.sym]));
const isEvm = (c) => EVM.includes(c);
const addrOf = (c) => (c === 'btc' ? btcReceive() : isEvm(c) ? W.eth : W[c]);
const tokId = (t) => ((t.chain || 'eth') === 'eth' ? 'erc20:' + t.addr : `erc20:${t.chain}:${t.addr}`);
const ercOf = (n, c) => [...KNOWN_ERC20[n], ...(settings.tokens[n] || [])].filter((t) => (t.chain || 'eth') === c);
// a little gas money a "max" swap leaves behind
const GAS_KEEP = { sol: 10_000_000n, eth: 3_000_000_000_000_000n, base: 200_000_000_000_000n, bnb: 2_000_000_000_000_000n, hype: 10_000_000_000_000_000n, hood: 200_000_000_000_000n, arc: 50_000_000_000_000_000n, ink: 200_000_000_000_000n };
const fmtA = (a, v, frac) => C.formatUnits(v, a.decimals, frac ?? (a.decimals > 8 ? 5 : a.decimals));
const fmtC = (chain, v, frac) => C.formatUnits(v, NATIVE[chain].decimals, frac ?? NATIVE[chain].decimals);
const usd = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const saveMeta = () => local.set('meta', meta);
const freshMeta = () => ({ v: 2, test: { ethIndex: 0, book: [], log: [] }, main: { ethIndex: 0, book: [], log: [] } });
const assetById = (id) => B.assets.find((a) => a.id === id);
// prices older than 5 minutes count as no price: the send limit never runs on old numbers
const PX_MAX_AGE = 300000;
const pxNow = () => (B.pxAt && Date.now() - B.pxAt < PX_MAX_AGE ? B.px : null);
async function freshPrices() { try { B.px = await prices(); B.pxAt = Date.now(); } catch { /* keep what we have; pxNow() ages it out */ } }
function usdOf(a, amount = a.balance) {
  const p = a.cg && pxNow()?.[a.cg];
  return p != null && amount != null ? (Number(amount) / 10 ** a.decimals) * p : null;
}

function makeWallet(mnemonic) {
  const seed = C.seedOf(mnemonic), solPriv = C.solPriv(seed, 0);
  const w = { mnemonic, seed, solPriv, sol: S.solAddress(solPriv), _pq: null, get pq() { return this._pq || (this._pq = C.pqKeys(this.seed)); } };
  setEth(w);
  return w;
}
// Every EVM index that has ever signed anything, on testnet or mainnet: a signature
// puts the public key on-chain, and the same key is used on both networks.
function ethKey() {
  const u = (meta.ethUsed ||= []);
  if (!u.includes(W.ethIndex)) { u.push(W.ethIndex); saveMeta(); }
  return W.ethPriv;
}
const ethUsed = (i) => (meta.ethUsed || []).includes(i);
function setEth(w = W) { w.ethIndex = M().ethIndex; w.ethPriv = C.ethPriv(w.seed, w.ethIndex); w.eth = E.ethAddress(w.ethPriv); publishPub(w); }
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
  QVS = null; KEY = null; W = null; B = { loading: false, assets: [] }; NFTS = { at: 0, net: null, list: [], err: '' };
  await session.del('s');
}

// ---------- black hole ----------
const INNER = '<div class="g"></div><div class="r"></div><div class="p"><div class="d"></div></div><div class="bm"></div><div class="j"></div><div class="h"></div><div class="p f"><div class="d"></div></div><div class="o"><div class="oi"><i></i><i></i><i></i><i></i><i></i><i></i></div></div><div class="o o2"><div class="oi"><i></i><i></i><i></i><i></i></div></div><div class="w"><i></i><i></i><i></i></div><div class="s"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div><div class="k"></div><div class="t"></div><div class="n"></div>';
const bhDiv = (mode, size, id = '') => `<div ${id ? `id="${id}"` : ''} class="bh m-${mode}" aria-hidden="true" style="width:${size}px;height:${size}px">${INNER}</div>`;
const hole = (mode, size) => `<button type="button" class="bh-tap" data-act="tapHole" aria-label="Black hole: tap for the next animation">${bhDiv(mode, size, 'hole')}</button>`;
function setHole(mode) { const h = $('#hole'); if (h && holeMode() !== mode) morphHole(h, mode); }
// the old look swells and fades while the new one spins in, with a shockwave
function morphHole(h, mode, wave = false) {
  const was = h.className;
  if (h.classList.contains('gl')) { h.className = was.replace(/\bm-\w+/, 'm-' + mode); if (wave) pulseHole(h); return; }   // the simulation blends moods itself
  h.className = 'bh m-' + mode;
  if (!motionOn() || !h.animate || !h.isConnected) return;
  const box = h.parentElement; if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
  const ghost = h.cloneNode(true); ghost.removeAttribute('id'); ghost.className = was;
  Object.assign(ghost.style, { position: 'absolute', left: h.offsetLeft + 'px', top: h.offsetTop + 'px', margin: 0, pointerEvents: 'none' });
  box.append(ghost);
  ghost.animate([{ opacity: 1, transform: 'scale(1)', filter: 'blur(0)' }, { opacity: 0, transform: 'scale(1.22) rotate(18deg)', filter: 'blur(5px)' }], { duration: 560, easing: 'cubic-bezier(.3,0,.2,1)' }).finished.then(() => ghost.remove(), () => ghost.remove());
  h.animate([{ opacity: 0, transform: 'scale(.78) rotate(-30deg)', filter: 'blur(5px)' }, { opacity: 1, transform: 'scale(1.05) rotate(4deg)', filter: 'blur(0)', offset: .65 }, { opacity: 1, transform: 'none', filter: 'blur(0)' }], { duration: 680, easing: 'cubic-bezier(.2,.8,.2,1)' });
  if (!wave) return;
  const w = document.createElement('div'); w.className = 'bh-wave';
  Object.assign(w.style, { left: h.offsetLeft + 'px', top: h.offsetTop + 'px', width: h.offsetWidth + 'px', height: h.offsetHeight + 'px' });
  box.append(w);
  w.animate([{ opacity: .9, transform: 'scale(.35)' }, { opacity: 0, transform: 'scale(1.5)' }], { duration: 700, easing: 'cubic-bezier(.2,.7,.3,1)' }).finished.then(() => w.remove(), () => w.remove());
}
function holeMode() { const h = $('#hole'); return h ? h.className.replace(/.*m-(\w+).*/, '$1') : 'idle'; }

let toastT = null;
// a short message over the top of the wallet: above everything, wrapped to fit, and pinned to the wallet's
// frame (which sits in the middle of the page in the full-tab window). A new one replays the animation.
function toast(msg) {
  let t = $('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite'); document.body.append(t); }
  const r = $('#app').getBoundingClientRect();
  t.style.left = r.left + r.width / 2 + 'px'; t.style.top = Math.max(0, r.top) + 44 + 'px'; t.style.maxWidth = Math.min(r.width, innerWidth) - 32 + 'px';
  t.textContent = msg;
  t.classList.remove('on'); void t.offsetWidth; t.classList.add('on'); // restart the reveal
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), Math.min(4000, 1400 + msg.length * 45));
}

// ---------- shell ----------
function render(html, a = {}) {
  acts = a;
  $('#app').innerHTML = html;
  const f = $('[autofocus]'); if (f) f.focus();
  motion();
}

// ---------- motion (same feel as VOID // skin): screen fly-in, scan line, number decode ----------
let lastScreen = null;
const NUMS = new Map(); // a number decodes only when it changes
const GLYPHS = '01#$%&*<>/\\|=+?';
const motionOn = () => document.body.classList.contains('anim');
function setMotion() { document.body.classList.toggle('anim', settings?.anim !== false && !matchMedia('(prefers-reduced-motion: reduce)').matches); }
function motion() {
  if (!motionOn()) { lastScreen = screen; return; }
  const scr = $('#app .scr');
  if (scr && screen !== lastScreen) { scr.classList.add('enter'); setTimeout(() => scr.classList.remove('enter'), 900); }
  lastScreen = screen;
  document.querySelectorAll('#app .big, #app [data-dec]').forEach((el, i) => {
    const key = screen + ':' + i, text = el.textContent;
    if (NUMS.get(key) === text) return;
    const first = !NUMS.has(key); NUMS.set(key, text);
    if (!first || screen === 'home' || screen === 'qvault') decodeText(el);
  });
}
function decodeText(el) {
  const nodes = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) nodes.push([w.currentNode, w.currentNode.nodeValue]);
  const t0 = performance.now(), D = 520;
  const tick = (now) => {
    const p = Math.min(1, (now - t0) / D);
    for (const [n, s] of nodes) n.nodeValue = [...s].map((c, i) => (/[0-9A-Za-z.,$]/.test(c) && i / s.length > p ? GLYPHS[(Math.random() * GLYPHS.length) | 0] : c)).join('');
    if (p < 1 && el.isConnected) requestAnimationFrame(tick); else for (const [n, s] of nodes) n.nodeValue = s;
  };
  requestAnimationFrame(tick);
}
const top = (back, label, size = 28, backArg) => `<div class="top"><button type="button" class="lnk" data-go="${back}"${backArg != null ? ` data-arg="${esc(backArg)}"` : ''} aria-label="Back">[ &lt; ]</button><span class="sm">${label}</span>${size ? hole('idle', size) : '<span style="width:28px"></span>'}</div>`;
// bottom bar: four main tabs and MORE, which slides up a sheet with the rest. Icons are 20px line art.
const NAV_ICON = {
  home: '<circle cx="10" cy="10" r="3.2"/><ellipse class="ni-ring" cx="10" cy="10" rx="8" ry="3.4"/>',
  qvault: '<rect x="2.5" y="3" width="15" height="14" rx="1.5"/><g class="ni-dial"><circle cx="10" cy="10" r="3.6"/><path d="M10 6.4v2M10 11.6v2M6.4 10h2M11.6 10h2"/></g>',
  market: '<g class="ni-c1"><path d="M6 3v14"/><rect x="4" y="6" width="4" height="7"/></g><g class="ni-c2"><path d="M14 2.5v12"/><rect x="12" y="4.5" width="4" height="6"/></g>',
  log: '<path class="ni-l1" d="M3 5h14"/><path class="ni-l2" d="M3 10h14"/><path class="ni-l3" d="M3 15h9"/>',
  swap: '<path class="ni-s1" d="M3 7h12l-3-3"/><path class="ni-s2" d="M17 13H5l3 3"/>',
  more: '<circle cx="4" cy="10" r="1.4"/><circle cx="10" cy="10" r="1.4"/><circle cx="16" cy="10" r="1.4"/>',
  nfts: '<rect x="3" y="3" width="14" height="14" rx="1.5"/><path d="M3 14l4.5-4.5 3.5 3.5 2-2 4 4"/><circle cx="13" cy="7" r="1.4"/>',
  burn: '<path class="ni-flame" d="M10 2.5c1 3.5 5 5 5 9.2A5 5 0 0 1 5 11.7c0-2.4 1.5-3.4 2.3-5 .5 1.6 1.4 2.4 2.2 2.6C9.3 6.8 9.3 4.6 10 2.5z"/>',
  settings: '<path d="M3 6h9M15 6h2M3 14h2M8 14h9"/><circle class="ni-k1" cx="13.5" cy="6" r="1.8"/><circle class="ni-k2" cx="6.5" cy="14" r="1.8"/>',
};
const ni = (k) => `<svg class="ni ni-${k}" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">${NAV_ICON[k]}</svg>`;
const NAV_MAIN = [['home', 'HOME'], ['qvault', 'VAULT'], ['market', 'TRADE'], ['log', 'LOG']];
const NAV_MORE = [['swap', 'SWAP', 'trade one coin for another'], ['nfts', 'NFTS', 'collectibles you hold'], ['burn', 'BURN', 'destroy coins, tokens & nfts'], ['settings', 'SETTINGS', 'network, nodes, limits, look']];
let navWas = null; // the tab lit last time, so the light can slide from there
const nav = (on) => {
  const inMore = NAV_MORE.some(([k]) => k === on), idx = inMore ? 4 : NAV_MAIN.findIndex(([k]) => k === on), from = navWas ?? idx;
  navWas = idx;
  return `<nav class="nav" style="--i:${idx < 0 ? -1 : idx};--from:${from < 0 ? idx : from}"><span class="nav-lit" aria-hidden="true"></span>${NAV_MAIN.map(([k, t]) => `<button type="button" data-go="${k}" class="${on === k ? 'on' : ''}">${ni(k)}<span>${t}</span></button>`).join('')}<button type="button" data-more="1" class="${inMore ? 'on' : ''}" aria-expanded="false">${ni('more')}<span>${inMore ? NAV_MORE.find(([k]) => k === on)[1] : 'MORE'}</span></button></nav>
  <div class="sheet" aria-hidden="true"><div class="sheet-bg" data-more="0"></div><div class="sheet-in">${NAV_MORE.map(([k, t, d], i) => `<button type="button" data-go="${k}" class="sheet-i ${on === k ? 'on' : ''}" style="--d:${i}">${ni(k)}<span><b>${t}</b><small>${d}</small></span><i>&gt;</i></button>`).join('')}</div></div>`;
};
const err = (id = 'err') => `<div class="err" id="${id}" role="alert"></div>`;
const setErr = (msg, id = 'err') => { const e = document.getElementById(id); if (e) e.textContent = msg || ''; };

function go(name, a) {
  if (name !== screen) document.body.classList.remove('more'); // a background redraw of the same screen keeps MORE open
  if (!['welcome', 'why', 'pw', 'forge', 'phrase', 'confirm', 'import', 'sealing', 'lock', 'forgot', 'lab'].includes(name) && !W) name = vault ? 'lock' : 'welcome';
  screen = name; arg = a;
  window.scrollTo(0, 0);
  SCREENS[name](a);
  if (!vault) { if (name === 'welcome') dropDraft(); else keepDraft(); }
}

// ---------- wallet creation survives the popup closing ----------
// Chrome closes the popup whenever you click somewhere else. The step you are on
// (phrase and password included) is kept in chrome.storage.session: held in memory
// only, readable by this extension's own pages, gone when the browser closes, and
// dropped once the vault is sealed, when you go back to the start, or after 30 minutes.
const ONBOARD = ['pw', 'forge', 'phrase', 'confirm', 'sealing'], DRAFT_MS = 30 * 60e3;
function keepDraft() { if (!vault && F && ONBOARD.includes(screen)) session.set('draft', { F, screen, at: Date.now() }).catch(() => {}); }
function dropDraft() { session.del('draft').catch(() => {}); }
async function resumeDraft() {
  const d = await session.get('draft');
  if (!d?.F?.mode || !ONBOARD.includes(d.screen) || Date.now() - d.at > DRAFT_MS) { if (d) dropDraft(); return false; }
  F = d.F;
  const to = d.screen === 'forge' ? (F.mnemonic ? 'phrase' : 'pw') : d.screen === 'sealing' ? (F.pw && F.mnemonic ? 'sealing' : 'pw') : d.screen;
  go(to);
  return true;
}
// In the toolbar popup, creating or importing opens a full tab (as Phantom does),
// so writing the words down or switching windows can't close it.
const POPUP = new URLSearchParams(location.search).has('popup') && !!globalThis.chrome?.tabs;
const FULL = new URLSearchParams(location.search).get('full');
function openFull(what) {
  chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?full=' + what) });
  window.close();
}

// ---------- holding a button (sign, move, wipe) ----------
let holdT = null, BUSY = false;
function holdStart(btn, at) {
  if (btn.disabled || BUSY) return;
  const fill = btn.querySelector('.fill'); let p = 0;
  const before = holeMode(); setHole('tidal');
  clearInterval(holdT); btn.classList.add('holding');
  // timed from the press itself (the event's own timestamp), so a busy page can't stretch or shrink the hold
  const t0 = at ?? performance.now();
  btn._held = t0;
  holdT = setInterval(() => {
    p = Math.min(100, (performance.now() - t0) / 12); fill.style.width = p + '%';
    if (p >= 100) holdDone(btn);
  }, 60);
  btn.dataset.before = before;
}
function holdDone(btn) {
  clearInterval(holdT); holdT = null; btn.querySelector('.fill').style.width = '0'; btn.classList.remove('holding');
  // one run at a time: a second hold while this one signs or sends does nothing
  BUSY = true; btn.disabled = true;
  Promise.resolve().then(() => acts[btn.dataset.hold]?.(btn)).catch(() => {}).finally(() => { BUSY = false; btn.disabled = false; });
}
function holdStop(btn, at) {
  btn.classList.remove('holding');
  if (!holdT) return;
  // held the full time but the release was handled before the timer: it still counts
  if ((at ?? performance.now()) - (btn._held ?? Infinity) >= 1200) return holdDone(btn);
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
        <div style="text-align:center"><p class="logo brand" style="justify-content:center">${logoSvg({ size: 34, spin: true })}VOID <i>//</i> <span class="mut" style="font-weight:400">wallet</span></p><p class="mut" style="margin:8px 0 0;letter-spacing:1px">quantum-proof. private. yours.</p></div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        <button type="button" class="btn" ${POPUP ? 'data-act="full" data-w="create"' : 'data-go="pw" data-arg="create"'}>[ CREATE WALLET ]</button>
        <div class="row2"><button type="button" class="btn small" ${POPUP ? 'data-act="full" data-w="import"' : 'data-go="import"'}>[ IMPORT ]</button><button type="button" class="btn small" data-go="why" data-arg="welcome">[ WHY VOID? ]</button></div>
        ${PREVIEW ? '<button type="button" class="lnk xs" data-act="skip" style="margin-top:6px">[ SKIP · DEMO ]</button>' : ''}
      </div>
    </div>`, { full(b) { openFull(b.dataset.w); }, ...(PREVIEW ? { skip() { F = { mode: 'create', mnemonic: C.newMnemonic(), pw: 'demo' }; toast('password: demo'); go('sealing'); } } : {}) });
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
    F.fp = C.fingerprint(pq.dsa.publicKey); keepDraft();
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
    if (F.mode === 'import') for (const n of ['test', 'main']) meta[n].ethIndex = await findEthIndex(F.mnemonic, n);
    await local.set('vault', vault); await saveMeta();
    W = makeWallet(F.mnemonic); F = null; dropDraft();
    await startSession(key);
    setHole('bloom'); await sleep(900);
    go('home');
  },

  lock() {
    render(`<form class="scr c" data-form="unlock" autocomplete="off">
      <div class="grow"></div>
      ${hole('dormant', 180)}
      <p class="mini brand" style="margin:24px 0 0">${logoSvg({ size: 20, spin: true })}VOID <i>//</i></p>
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
          setHole('bloom'); await sleep(800); go(homeOr());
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
      const side = !['sol', 'eth', 'btc'].includes(a.chain); // every other chain: always say which one
      if (isEvm(a.chain) && a.kind === 'native' && ex.ethExposed) return [side ? `${N()[a.chain].name} · key on-chain` : 'key on-chain', true];
      if (a.id === 'btc' && ex.btcFix) return ['exposed coins', true];
      if (a.unknown) return ['unknown token', true];
      if (isMain()) { const v = usdOf(a), home = a.kind === 'native' && ['sol', 'eth', 'btc'].includes(a.chain); return [v == null ? N()[a.chain].name : home ? usd(v) : `${usd(v)} · ${N()[a.chain].name}`, false]; }
      return [N()[a.chain].name, false];
    };
    const rows = B.assets.map((a) => {
      const [t, red] = tag(a);
      const amt = hideBal ? '•••' : a.balance == null ? (B.err?.[a.chain] ? '—' : '…') : fmtA(a, a.balance);
      return `<button type="button" class="li btnrow" data-go="coin" data-arg="${esc(a.id)}" style="min-height:42px">${coin(a)}<span class="k" style="font-size:13px">${esc(a.sym)}</span><span class="v ${red ? 'red' : ''}">${esc(t)}</span><span style="font-size:13px">${amt}</span></button>`;
    }).join('') + (() => {
      const hidden = EVM.filter((c) => c !== 'eth' && !B.assets.some((a) => a.chain === c));
      return hidden.length ? `<button type="button" class="li btnrow evmmore" data-go="receive" data-arg="eth"><span class="k">${ci('evm')}+${hidden.length}</span><span class="v mut">${hidden.map((c) => N()[c].name.replace(/ (sepolia|testnet|chain)$/, '')).join(' · ')}</span><span class="mut xs">same 0x &gt;</span></button>` : '';
    })();
    render(`<div class="scr" style="padding-bottom:10px">
      <div class="top"><span class="mini brand">${logoSvg({ size: 22, spin: true })}VOID <i>//</i> <span class="xs ${isMain() ? 'red' : 'mut'}" style="letter-spacing:2px;font-weight:400">${isMain() ? 'MAIN' : 'TEST'}</span></span><span style="display:flex;gap:14px"><button type="button" class="lnk ${ex.score < 100 ? 'red' : ''}" data-go="shield">[${ex.score}]</button><button type="button" class="lnk" data-act="lockNow">[ lock ]</button></span></div>
      <div style="margin-top:0">${hole(mode, 104)}</div>
      <div class="vcard">
        <div class="vc-top"><span>VOID <i>//</i> WALLET</span><span class="${isMain() ? 'red' : ''}">${isMain() ? 'MAINNET' : 'TESTNET'}</span></div>
        <button type="button" class="vc-num" data-act="hide">${isMain() ? (hideBal ? '$ ••••' : pxNow() ? usd(total) : '$ …') : `${B.assets.filter((a) => a.balance > 0n).length} <small>coins · test only</small>`}</button>
        <div class="vc-band"><span>${isMain() ? 'REAL MONEY · UNAUDITED' : 'NO VALUE · PRACTICE'}</span><button type="button" class="lnk" data-act="hide">[ ${hideBal ? 'show' : 'hide'} ]</button></div>
      </div>
      <div class="list" style="margin-top:4px">${rows}</div>
      ${ex.fixes.length ? `<button type="button" class="lnk red xs" data-go="shield" style="display:flex;justify-content:space-between;margin-top:10px"><span>! ${ex.fixes.length} exposed key${ex.fixes.length > 1 ? 's' : ''}</span><span>[ fix ]</span></button>` : ''}
      ${sealExcess() > 0n ? `<button type="button" class="lnk xs" data-act="seal" style="display:flex;justify-content:space-between;margin-top:8px"><span>&gt; ${sol9(sealExcess(), 3)} SOL over your ${esc(sealTxt())}</span><span class="red">[ seal it ]</span></button>` : ''}
      ${B.err?.any ? `<button type="button" class="lnk red xs" data-act="refresh" style="display:flex;justify-content:space-between;margin-top:8px"><span>! ${B.err.refused ? 'solana node refuses wallets · SET → own node' : esc(B.err.what) + ' unreachable'}</span><span>[ retry ]</span></button>` : ''}
      <div class="grow"></div>
      <div class="row3" style="margin-top:12px"><button type="button" class="btn" data-go="send">[ SEND ]</button><button type="button" class="btn" data-go="receive">[ RECV ]</button><button type="button" class="btn" data-go="shield">[ SHIELD ]</button></div>
    </div>${nav('home')}`, {
      hide() { hideBal = !hideBal; go('home'); },
      refresh() { refresh(true); },
      seal() { go('qvIn', { id: 'sol', amount: String(sealExcess()), seal: true }); },
      async lockNow() { setHole('collapse'); await sleep(900); await lock(); go('lock'); },
    });
    if (!B.loading && (B.at == null || Date.now() - B.at > 20000)) refresh();
  },

  receive(c = 'sol') {
    if (c === 'vault') return SCREENS.recvVault();
    let pick = null;
    if (c.startsWith('eth:')) { pick = EVM.includes(c.slice(4)) ? c.slice(4) : null; c = 'eth'; }
    const addr = addrOf(c);
    const qr = qrcode(0, 'M'); qr.addData(addr); qr.make();
    const ex = exposure();
    const note = { sol: 'solana only. tokens (USDC, BONK…) use this address too.', eth: 'one 0x address for all of these. tokens too.', btc: 'bitcoin only. a new address each time keeps your key hidden.' }[c];
    const OWNER = { base: 'coinbase', bnb: 'binance', hood: 'robinhood', arc: 'circle', ink: 'kraken', hype: 'hyperliquid' };
    const works = c === 'eth' ? `<div class="nets">${EVM.map((k, i) => `<button type="button" data-go="receive" data-arg="eth:${k}" class="${pick === k ? 'on' : ''}" style="--d:${i}">${esc(EVM_NAMES()[i])}</button>`).join('')}</div>
      <p class="xs" style="margin:6px 0 0;text-align:center;min-height:15px">${pick ? `<span class="red">receiving on ${esc(N()[pick].name)}</span><span class="mut">${OWNER[pick] ? ' · ' + OWNER[pick] + "'s network" : ''}. ask the sender to pick this network.</span>` : '<span class="mut">tap a network to check it. the address is the same on all.</span>'}</p>` : '';
    render(`<div class="scr">
      ${top('home', 'RECEIVE · ' + N().label)}
      ${recvTabs(c)}
      <div class="qr qr-in" style="margin-top:14px">${qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true })}</div>
      <div class="addr" style="margin-top:12px" id="addr" data-dec>${esc(addr)}</div>
      ${works}
      <div class="row2" style="margin-top:10px"><button type="button" class="btn small" data-act="copy">[ COPY ]</button>
      ${c === 'sol' && !isMain() ? `<button type="button" class="btn small" data-act="air">[ GET TEST SOL ]</button>`
        : c === 'eth' ? `<button type="button" class="btn small" data-act="fresh" ${ex.ethExposed && !ex.evmFunds ? '' : 'disabled'}>[ NEW ADDRESS ]</button>`
        : `<button type="button" class="btn small" disabled>[ ${N()[c].name.toUpperCase()} ]</button>`}</div>
      ${err()}
      <p class="xs mut" style="margin:auto 0 0;text-align:center">${note}${isMain() ? '' : ' test coins only.'}</p>
    </div>`, {
      async copy() { await navigator.clipboard.writeText(addr); setHole('pulsar'); toast('copied'); },
      async air() {
        setHole('jet'); setErr('');
        try { const sig = await R.sol().airdrop(W.sol, 1_000_000_000n); addLog({ kind: 'airdrop', chain: 'sol', amount: '1', sym: 'SOL', id: sig }); toast('airdrop asked · ~30s'); B.at = null; }
        catch { // solana closed the rpc faucet: the web faucet takes the address instead
          await navigator.clipboard.writeText(addr).catch(() => {});
          toast('address copied · paste it on the faucet');
          if (globalThis.chrome?.tabs) chrome.tabs.create({ url: 'https://faucet.solana.com' }); else window.open('https://faucet.solana.com', '_blank', 'noopener');
        }
      },
      async fresh() { await useFreshEth(); go('receive', 'eth'); },
    });
  },

  recvVault() {
    const addr = qvAddr();
    const body = addr ? (() => { const qr = qrcode(0, 'M'); qr.addData(addr); qr.make(); return `
      <div class="qr qr-in" style="margin-top:14px">${qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true })}</div>
      <div class="addr" style="margin-top:12px" data-dec>${esc(addr)}</div>
      <div class="row2" style="margin-top:10px"><button type="button" class="btn small" data-act="copy">[ COPY ]</button><button type="button" class="btn small" data-go="qvault">[ OPEN VAULT ]</button></div>
      <p class="xs mut" style="margin:auto 0 0;text-align:center">SOL sent here lands behind your quantum-safe key. solana only. some wallets won't send tokens to a vault address: send SOL, or deposit tokens from void.</p>`; })()
      : `<p class="xs mut" style="margin:30px 0 0;text-align:center">no vault yet. build one and people can pay straight into it.</p><div class="grow"></div><button type="button" class="btn" data-go="qvault">[ GO TO VAULT ]</button>`;
    render(`<div class="scr">${top('home', 'RECEIVE · ' + N().label)}${recvTabs('vault')}${body}</div>`, {
      async copy() { await navigator.clipboard.writeText(addr); setHole('pulsar'); toast('vault address copied'); },
    });
  },

  send(id = 'sol') {
    const a = assetById(id) || assetById('sol');
    const keep = { to: $('#to')?.value || '', amt: '' };
    const ph = isEvm(a.chain) ? '0x…' : { sol: 'solana address', btc: isMain() ? 'bc1…' : 'tb1…' }[a.chain];
    let max = false;
    const firstOf = (g) => (B.assets.find((x) => groupOf(x) === g && x.balance > 0n) || B.assets.find((x) => groupOf(x) === g))?.id;
    render(`<form class="scr" data-form="send" autocomplete="off">
      ${top('home', 'SEND · ' + N().label)}
      ${chainBar('send', GROUPS, groupOf(a))}
      <label class="f" for="as" style="display:flex;justify-content:space-between"><span>ASSET</span><span class="chainon">on ${esc(N()[a.chain].name)}</span></label>
      <select class="in" id="as">${B.assets.filter((x) => groupOf(x) === groupOf(a)).map((x) => `<option value="${esc(x.id)}" ${x.id === a.id ? 'selected' : ''}>${esc(x.sym)} · ${N()[x.chain].name}${x.kind !== 'native' ? ' token' : ''}</option>`).join('')}</select>
      <label class="f" for="to">TO</label><input class="in" id="to" spellcheck="false" placeholder="${ph}" value="${esc(keep.to)}" autofocus>
      <label class="f" for="amt" style="display:flex;justify-content:space-between"><span>AMOUNT · ${esc(a.sym)}</span><button type="button" class="lnk" data-act="max">bal ${a.balance == null ? '…' : fmtA(a, a.balance)} [ max ]</button></label>
      <input class="in" id="amt" inputmode="decimal" placeholder="0.0">
      ${quickHtml(a)}
      <div class="xs mut" id="usdv" style="margin-top:6px;min-height:16px"></div>
      ${err()}
      <div class="grow"></div>
      ${isMain() ? `<p class="xs mut" style="margin:0 0 8px">mainnet · ${limitTxt()}</p>` : ''}
      <button class="btn">[ REVIEW ]</button>
    </form>`, {
      max() {
        if (a.balance == null) return;
        max = true; $('#amt').value = fmtA(a, a.balance, a.decimals); showUsd();
      },
      chain(b) { const id = firstOf(b.dataset.c); if (id && id !== a.id) go('send', id); },
      quick(b) { max = false; $('#amt').value = fmtA(a, quickUnits(a, +b.dataset.v), a.decimals); showUsd(); },
      async submit() {
        setErr('');
        const to = $('#to').value.trim(), amount = C.parseUnits($('#amt').value, a.decimals);
        const okAddr = isEvm(a.chain) ? E.validEthAddress(to) : { sol: S.validSolAddress, btc: (x) => Bt.validBtcAddress(x, net()) }[a.chain](to);
        if (!okAddr) return bad(`not a valid ${N()[a.chain].name} address`);
        if (to.toLowerCase() === addrOf(a.chain).toLowerCase()) return bad("that's you");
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

  // Burn: destroy an asset on purpose. Tokens are burned by the token program;
  // coins go where no key can ever spend them.
  async burn() {
    const coins = B.assets.filter((x) => x.balance != null && x.balance > 0n);
    const draw = (nfts, loading) => {
      const coinRows = coins.map((a) => `<button type="button" class="li btnrow" data-go="burncoin" data-arg="${esc(a.id)}"><span class="k">${esc(a.sym)}</span><span class="v mut">${a.chain === 'sol' && a.kind === 'spl' ? 'true burn' : a.chain === 'sol' ? 'incinerator' : isEvm(a.chain) ? '0x…dEaD · ' + esc(N()[a.chain].name) : 'OP_RETURN'}</span><span>${hideBal ? '•••' : fmtA(a, a.balance)}</span></button>`).join('');
      const nftRows = nfts.map((x, i) => `<button type="button" class="li btnrow" data-act="nft" data-i="${i}"><span class="k">${esc(nftName(x).slice(0, 16))}</span><span class="v mut">${x.chain === 'sol' ? 'solana nft' : 'ethereum nft'}</span><span>1</span></button>`).join('');
      render(`<div class="scr">
        <div class="top"><span class="mini">BURN <span class="xs mut" style="font-weight:400">${N().label}</span></span>${hole('collapse', 28)}</div>
        <p class="xs mut" style="margin:6px 0 14px">pick what to destroy. burned is gone for good.</p>
        <div class="sec">COINS &amp; TOKENS</div>
        <div class="list">${coinRows || '<p class="xs mut" style="margin:6px 0">nothing to burn.</p>'}</div>
        <div class="sec" style="margin-top:16px">NFTS</div>
        <div class="list">${loading ? '<p class="xs mut" style="margin:6px 0">loading…</p>' : nftRows || '<p class="xs mut" style="margin:6px 0">no nfts.</p>'}</div>
        ${err()}
      </div>${nav('burn')}`, {
        async nft(el) {
          const x = nfts[+el.dataset.i]; if (!x) return;
          setHole('scan');
          try { const p = await plan(nftAsset(x, nftName(x)), burnTarget(x), 1n, false, true); p.back = 'burn'; go('review', p); } catch (e) { setHole('glitch'); setErr(e.message.slice(0, 140)); }
        },
      });
    };
    if (!B.at) { draw([], true); await refresh(); if (screen !== 'burn') return; return go('burn'); }
    const fresh = NFTS.net === net() && NFTS.at;
    draw(fresh ? NFTS.list.filter((x) => x.sendable) : [], !fresh);
    if (fresh) return;
    const st = await loadNfts(); if (screen !== 'burn') return;
    draw(st.list.filter((x) => x.sendable));
  },

  burncoin(id = 'sol') {
    const list = B.assets.filter((x) => x.balance != null && x.balance > 0n);
    const a = assetById(id) || list[0] || assetById('sol');
    const where = burnWhere(a);
    let max = false;
    render(`<form class="scr" data-form="burn" autocomplete="off">
      ${top('burn', 'BURN · ' + N().label)}
      ${chainBar('burn', GROUPS.filter(([g]) => g === groupOf(a) || list.some((x) => groupOf(x) === g)), groupOf(a))}
      <label class="f" for="as" style="display:flex;justify-content:space-between"><span>ASSET</span><span class="chainon">on ${esc(N()[a.chain].name)}</span></label>
      <select class="in" id="as">${(list.length ? list : [a]).filter((x) => groupOf(x) === groupOf(a)).map((x) => `<option value="${esc(x.id)}" ${x.id === a.id ? 'selected' : ''}>${esc(x.sym)} · ${N()[x.chain].name}${x.kind !== 'native' ? ' token' : ''}</option>`).join('')}</select>
      <label class="f" for="amt" style="display:flex;justify-content:space-between"><span>AMOUNT · ${esc(a.sym)}</span><button type="button" class="lnk" data-act="max">bal ${a.balance == null ? '…' : fmtA(a, a.balance)} [ all ]</button></label>
      <input class="in" id="amt" inputmode="decimal" placeholder="0.0" autofocus>
      <div class="burnto"><span class="xs mut">GOES TO</span><span>${esc(where[0])}</span><span class="xs mut">${esc(where[1])}</span></div>
      ${err()}
      <div class="grow"></div>
      <p class="xs red" style="margin:0 0 8px">burned is gone. nobody can bring it back.</p>
      <button class="btn">[ REVIEW BURN ]</button>
    </form>`, {
      chain(b) { const x = list.find((y) => groupOf(y) === b.dataset.c); if (x && x.id !== a.id) go('burncoin', x.id); },
      max() { if (a.balance == null) return; max = true; $('#amt').value = fmtA(a, a.balance, a.decimals); },
      async submit() {
        setErr('');
        const amount = C.parseUnits($('#amt').value, a.decimals);
        if (!amount || amount <= 0n) return bad('enter an amount');
        if (a.balance == null) return bad('balance not loaded yet');
        if (!max && amount > a.balance) return bad('more than your balance');
        setHole('scan');
        try { const p = await plan(a, burnTarget(a), amount, max && a.kind === 'native', true); p.back = 'burncoin'; p.backArg = a.id; go('review', p); } catch (e) { bad(e.message.slice(0, 140)); }
      },
    });
    function bad(m) { setHole('glitch'); setErr(m); }
    $('#as').addEventListener('change', (e) => go('burncoin', e.target.value));
    $('#amt').addEventListener('input', () => { max = false; });
  },

  review(p) {
    if (p.burn) return burnReview(p);
    const firstTime = !M().book.includes(p.to.toLowerCase());
    const lookalike = M().book.find((b) => b !== p.to.toLowerCase() && b.slice(0, 4) === p.to.toLowerCase().slice(0, 4) && b.slice(-4) === p.to.toLowerCase().slice(-4));
    const checks = [
      ...(lookalike ? [[false, `looks like ${short(lookalike)} but isn't`]] : []),
      [!firstTime, firstTime ? 'first send to this address' : 'sent here before'],
      ...p.checks,
      [true, `network: ${N()[p.asset.chain].name}`],
    ];
    render(`<div class="scr">
      ${top(p.back || 'send', 'REVIEW · ' + N().label, 0)}
      <div style="margin-top:2px">${hole(lookalike || firstTime ? 'quake' : 'idle', 104)}</div>
      <div style="text-align:center;margin-top:4px"><div style="font-size:24px;font-weight:500">${fmtA(p.asset, p.amount)} ${esc(p.asset.sym)}</div>
      <div class="xs mut" style="margin-top:2px">→ ${esc(short(p.to))} · fee ${fmtC(p.asset.chain, p.fee, 8)} ${FEE_SYM[p.asset.chain]}${p.usd != null ? ' · ≈ ' + usd(p.usd) : ''}</div></div>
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
          B.at = null; if (p.asset.chain === 'btc') B.btcAt = null; if (p.asset.nft) NFTS.at = 0;
          go('sent', { chain: p.asset.chain, id });
        } catch (e) { setHole('glitch'); setErr(e.message.slice(0, 140)); }
      },
    });
  },

  sent({ chain, id, burn }) {
    render(`<div class="scr">
      <div class="grow" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px">
        ${hole(burn ? 'collapse' : 'nova', 190)}
        <span style="font-size:20px;font-weight:700;letter-spacing:6px">${burn ? 'BURNED' : 'SENT'}</span>
        <span class="xs mut" id="st">confirming… · ${esc(short(id))}</span>
      </div>
      <div class="row2"><a class="btn small" href="${N()[chain].tx(id)}" target="_blank" rel="noreferrer">[ VIEW ]</a><button type="button" class="btn small" data-go="home">[ HOME ]</button></div>
    </div>`);
    watch(chain, id);
  },

  shield() {
    const ex = exposure();
    const rows = [
      ['VAULT', 'argon2id · xchacha20', 'ok'],
      ['PQ KEY', 'ml-dsa-65 · ' + C.fingerprint(W.pq.dsa.publicKey), 'ok'],
      ['EVM', ex.ethExposed ? (ex.ethFix ? 'key on-chain · funds at risk' : 'key on-chain · empty') : 'key hidden until you send', ex.ethFix ? '!' : 'ok'],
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
      ${fix === 'eth' ? holdBtn('moveEth', 'HOLD: MOVE EVM FUNDS TO FRESH KEY')
        : fix === 'btc' ? holdBtn('moveBtc', 'HOLD: MOVE EXPOSED BTC')
        : ex.ethExposed && !ex.evmFunds ? `<button type="button" class="btn" data-act="fresh">[ USE A FRESH 0x ADDRESS ]</button>`
        : `<button type="button" class="btn" data-go="why" data-arg="shield">[ WHY THIS MATTERS ]</button>`}
    </div>${nav('')}`, {
      async moveEth() {
        setHole('swallow'); setErr('');
        try { const m = await moveEth(); go('sent', { chain: m.chain, id: m.id }); if (m.left.length) toast('left on the old address · ' + m.left[0].slice(0, 60)); } catch (e) { setHole('glitch'); setErr(e.message.slice(0, 140)); }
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
      <div class="list" style="margin-top:12px">${items.length ? items.map((l) => `<div class="li"><span class="k sm ${l.kind === 'send' ? '' : l.kind === 'burn' ? 'red' : 'mut'}">${l.kind.toUpperCase()}</span><span class="v">${esc(l.amount)} ${esc(l.sym || l.chain.toUpperCase())}${l.to ? ' → ' + esc(short(l.to)) : ''}</span><a class="xs" href="${N()[l.chain].tx(l.id)}" target="_blank" rel="noreferrer">[ view ]</a></div>`).join('') : '<p class="mut" style="margin:30px 0;text-align:center">nothing yet.</p>'}</div>
      <p class="xs mut" style="margin:14px 0 0">kept on this device only.</p>
    </div>${nav('log')}`);
  },

  settings() {
    const item = (go_, label, extra = '', right = '&gt;') => `<button type="button" class="li btnrow" data-go="${go_}" ${extra}><span style="flex:1">${label}</span><span class="mut">${right}</span></button>`;
    render(`<div class="scr">
      <div class="top"><span class="mini">SET</span>${hole('idle', 28)}</div>
      <div class="list" style="margin-top:8px">
        ${item('net', 'network', '', `<span class="${isMain() ? 'red' : ''}">${N().label}</span> &gt;`)}
        <div class="li"><span style="flex:1">send limit <span class="xs mut">mainnet</span></span><span class="seg" style="width:214px">${LIMITS.map((m) => `<button type="button" data-act="limit" data-m="${m}" class="${settings.limitUsd === m ? 'on' : ''}" style="font-size:10px">${limitLabel(m)}</button>`).join('')}</span></div>
        ${item('gate', 'recovery phrase', 'data-arg="phraseView"')}
        ${item('gate', 'backup shards · 2 of 3', 'data-arg="shards"')}
        ${item('tokens', 'ethereum tokens')}
        ${item('sites', 'connected sites')}
        ${item('qvcfg', 'vault program')}
        ${item('sealcfg', 'auto-seal', '', `${esc(sealTxt() || 'off')} &gt;`)}
        ${item('swapcfg', 'swap settings')}
        ${item('pq', 'quantum identity')}
        ${item('rpc', 'own node')}
        <div class="li"><span style="flex:1">animations</span><span class="seg" style="width:110px">${[[1, 'on'], [0, 'off']].map(([m, l]) => `<button type="button" data-act="anim" data-m="${m}" class="${(settings.anim !== false) === !!m ? 'on' : ''}">${l}</button>`).join('')}</span></div>
        <div class="li"><span style="flex:1">coin pictures from the web</span><span class="seg" style="width:110px">${[[1, 'on'], [0, 'off']].map(([m, l]) => `<button type="button" data-act="coinpics" data-m="${m}" class="${(settings.coinPics !== false) === !!m ? 'on' : ''}">${l}</button>`).join('')}</span></div>
        ${item('lab', 'void lab · 20 animations')}
        ${item('why', 'why void?', 'data-arg="settings"')}
        <div class="li"><span style="flex:1">auto-lock</span><span class="seg" style="width:150px">${[5, 15, 60].map((m) => `<button type="button" data-act="lockMin" data-m="${m}" class="${settings.lockMin === m ? 'on' : ''}">${m}m</button>`).join('')}</span></div>
        ${item('wipe', '<span class="red">wipe wallet</span>')}
      </div>
      <p class="xs mut" style="margin:12px 0 0">v${VERSION} · no account, no tracking</p>
    </div>${nav('settings')}`, {
      async coinpics(b) { settings.coinPics = b.dataset.m === '1'; await local.set('settings', settings); lastScreen = null; go('settings'); },
      async anim(b) { settings.anim = b.dataset.m === '1'; await local.set('settings', settings); setMotion(); lastScreen = null; go('settings'); },
      async lockMin(b) { settings.lockMin = +b.dataset.m; await local.set('settings', settings); lastTouch = 0; await touch(); go('settings'); },
      async limit(b) {
        const m = +b.dataset.m;
        if (m === 0) return settings.limitUsd === 0 ? null : go('limitOff');
        settings.limitUsd = m; await local.set('settings', settings); go('settings'); toast('limit ' + usd(m));
      },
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
        <div><b>ok</b><span class="mut">${limitTxt()} (settings)</span></div>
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
      <p class="xs mut" style="margin:14px 0 0">solana tokens show up by themselves. on 0x chains, USDC and USDT are built in: add others by contract.</p>
      <label class="f" for="tc">CHAIN</label><select class="in" id="tc">${EVM.map((c) => `<option value="${c}">${N()[c].name}</option>`).join('')}</select>
      <label class="f" for="ca">TOKEN CONTRACT</label><input class="in" id="ca" spellcheck="false" placeholder="0x…" autofocus>
      ${err()}
      <div class="list" style="margin-top:6px">${list.map((t, i) => `<div class="li"><span class="k">${esc(t.sym)}</span><span class="v">${esc(short(t.addr))} · ${esc(N()[t.chain || 'eth'].name)}</span><button type="button" class="lnk xs" data-act="rm" data-i="${i}">[ x ]</button></div>`).join('')}</div>
      <div class="grow"></div>
      <button class="btn">[ ADD TOKEN ]</button>
    </form>`, {
      async submit() {
        const ca = $('#ca').value.trim(), c = $('#tc').value;
        if (!E.validEthAddress(ca)) return setErr('not a valid contract address');
        if (!isEvm(c)) return setErr('pick a chain');
        if (c === 'arc' && ca.toLowerCase() === ARC_USDC_ERC20) return setErr('that is your arc USDC balance already: no need to add it');
        setHole('scan');
        try {
          const info = await R.evm(c).tokenInfo(E.checksum(ca));
          settings.tokens[net()] = [...list.filter((t) => !(t.addr === ca.toLowerCase() && (t.chain || 'eth') === c)), { chain: c, addr: ca.toLowerCase(), sym: info.sym, decimals: info.decimals, custom: true }];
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
      ${EVM.map((c) => `<label class="f" for="r-${c}">${n[c].name.toUpperCase()} RPC</label><input class="in" id="r-${c}" spellcheck="false" value="${esc(r[c] || n[c].rpc)}">`).join('')}
      <label class="f" for="rb">BITCOIN ${n.btc.name.toUpperCase()} ESPLORA API</label><input class="in" id="rb" spellcheck="false" value="${esc(r.btc)}">
      ${err()}
      <div class="grow"></div>
      <div class="row2"><button type="button" class="btn" data-act="def">[ DEFAULT ]</button><button class="btn">[ SAVE ]</button></div>
    </form>`, {
      async def() { settings.rpc[net()] = DEFAULT_RPC(net()); await local.set('settings', settings); resetBalances(); go('rpc'); toast('default nodes'); },
      async submit() {
        const rs = $('#rs').value.trim(), rb = $('#rb').value.trim().replace(/\/$/, '');
        const rv = Object.fromEntries(EVM.map((c) => [c, $('#r-' + c).value.trim()]));
        for (const u of [rs, rb, ...Object.values(rv)]) { try { if (new URL(u).protocol !== 'https:') throw 0; } catch { return setErr('https urls only'); } }
        setHole('scan'); setErr('');
        const defaults = Object.values(DEFAULT_RPC(net()));
        const origins = [rs, rb, ...Object.values(rv)].filter((u) => !defaults.includes(u)).map((u) => new URL(u).origin + '/*');
        if (origins.length && typeof chrome !== 'undefined' && chrome.permissions) {
          const ok = await chrome.permissions.request({ origins }); if (!ok) { setHole('glitch'); return setErr('permission refused'); }
        }
        try {
          if ((await S.solRpc(rs).genesis()) !== n.sol.genesis) throw new Error(`solana node is not ${n.sol.name}`);
          for (const c of EVM) if ((await E.ethRpc(rv[c]).chainId()) !== n[c].chainId) throw new Error(`${n[c].name} node has the wrong chain id`);
          const g = await (await fetch(rb + '/block-height/0')).text();
          if (g.trim() !== GENESIS_BTC[net()]) throw new Error(`bitcoin api is not ${n.btc.name}`);
        } catch (e) { setHole('glitch'); return setErr(e.message.slice(0, 100)); }
        settings.rpc[net()] = { sol: rs, btc: rb, ...rv }; await local.set('settings', settings); resetBalances();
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
  await local.del('vault'); await local.del('meta'); await local.del('pub'); await local.del('sites');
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
  // the same key signs on every EVM chain: one signature anywhere puts it on-chain everywhere
  const ethExposed = (B.ethNonce != null && B.ethNonce > 0n) || ethUsed(W.ethIndex);
  const evmFunds = B.assets.some((a) => isEvm(a.chain) && (a.kind === 'native' || a.kind === 'erc20') && a.balance > 0n);
  const ethFix = ethExposed && evmFunds;
  const btcExposed = (B.btc?.used || []).filter((u) => u.exposed && u.balance > 0n);
  const btcFix = btcExposed.length > 0;
  const solFunds = (assetById('sol')?.balance ?? 0n) > 0n || B.assets.some((a) => a.kind === 'spl' && a.balance > 0n);
  const score = Math.max(0, 100 - (ethFix ? 25 : 0) - (btcFix ? 25 : 0) - (solFunds ? 10 : 0));
  return { ethExposed, ethFix, evmFunds, btcExposed, btcFix, score, fixes: [ethFix && 'eth', btcFix && 'btc'].filter(Boolean) };
}

// Prices (mainnet only): Pyth's on-chain feeds, read through your own Solana
// node; Solana tokens Pyth has no fresh feed for fall back to Jupiter's price.
// A coin with neither stays unpriced, and the send limit then blocks it.
async function prices() {
  const px = await PY.prices(R.sol());
  const spl = KNOWN_SPL[net()], missing = Object.keys(spl).filter((m) => px[spl[m].cg] == null);
  if (missing.length) {
    const j = await fetch(JUP_PRICE + missing.join(',')).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    for (const m of missing) { const v = j?.[m]?.usdPrice; if (typeof v === 'number' && v > 0) px[spl[m].cg] = v; }
  }
  const extra = [...new Set([...(M().mints || []).map((x) => x.mint), ...(B.assets || []).filter((a) => a.cg?.startsWith('mint:')).map((a) => a.mint)])].slice(0, 50);
  if (extra.length) {
    const j = await fetch(JUP_PRICE + extra.join(',')).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    for (const m of extra) { const v = j?.[m]?.usdPrice; if (typeof v === 'number' && v > 0) px['mint:' + m] = v; }
  }
  const cl = Object.keys(CL.FEEDS).filter((id) => px[id] == null); // stale on Pyth: ask Chainlink on Ethereum
  if (cl.length) Object.assign(px, await CL.prices(R.eth(), cl).catch(() => ({})));
  // still nothing for a 0x chain's own coin (HYPE today): its market price, from a 1-coin → USDC quote on that chain's pools
  await Promise.all(EVM.filter((c) => px[NATIVE[c].cg] == null && NETS.main[c].kyber).map(async (c) => {
    const usdc = KNOWN_ERC20.main.find((t) => t.chain === c && t.cg === 'usd-coin');
    if (!usdc) return;
    try {
      const q = await SW.kyber(undefined, NETS.main[c].kyber).quote({ tokenIn: SW.ETH_NATIVE, tokenOut: E.checksum(usdc.addr), amount: 10n ** 18n });
      const v = Number(q.outAmount) / 10 ** usdc.decimals;
      if (v > 0 && q.impact < 2) px[NATIVE[c].cg] = v;
    } catch { /* stays unpriced */ }
  }));
  if (!Object.keys(px).length) throw new Error('no prices');
  return px;
}
const JUP_PRICE = 'https://lite-api.jup.ag/price/v3?ids=';
// the tokens to read directly when a node won't list token accounts: the known ones and any this wallet has shown
const splMints = () => [...Object.entries(KNOWN_SPL[net()]).map(([mint, k]) => ({ mint, decimals: k.decimals })), ...(M().mints || []), ...(B.assets || []).filter((a) => a.kind === 'spl').map((a) => ({ mint: a.mint, decimals: a.decimals }))];
// Finds tokens the free node won't list, from this wallet's recent transactions (only ones newer than the last look),
// names them through Jupiter, and refreshes if any are new.
let finding = false;
async function discoverMints() {
  if (finding || !W) return; finding = true;
  const n = net(), owner = W.sol;
  try {
    const r = await R.sol().recentMints(owner, M().mintsScan || null);
    if (net() !== n || !W || W.sol !== owner) return;
    const had = new Set([...(M().mints || []).map((x) => x.mint), ...Object.keys(KNOWN_SPL[n])]);
    const fresh = r.mints.filter((x) => !had.has(x.mint));
    const info = n === 'main' && fresh.length ? await SW.jupTokens().byMints(fresh.map((x) => x.mint)).catch(() => []) : [];
    rememberMints(fresh.map((x) => { const j = info.find((y) => y.mint === x.mint); return { ...x, sym: j?.sym, verified: j?.verified, icon: j?.icon }; }));
    M().mintsScan = r.newest; await saveMeta();
    if (fresh.length) { B.at = null; refresh(true); }
  } catch { /* try again on the next refresh */ } finally { finding = false; }
}
// tokens this wallet bought, swapped into or held (NVDAx, a memecoin…): free nodes can't list token accounts, so
// these are looked up directly from now on, shown by name, and priced through Jupiter
// ---- positions: where you entered each coin (average buy price), per network ----
// SOL, BTC, the EVM chains' own coins and dollar coins are what you buy *with*, so they get no entry.
const BASE_CG = new Set(['usd-coin', 'tether', 'dai']);
const isBase = (a) => !a || a.id === 'sol' || a.id === 'btc' || EVM.includes(a.id) || BASE_CG.has(a.cg);
const book = () => (M().book ||= {});
function bookTrade(a, side, qty, usdv, sig) {
  if (isBase(a) || !(usdv > 0) || !qty) return;
  book()[a.id] = EN.applyTrade(book()[a.id], { side, qty, usd: usdv, t: Date.now(), sig, decimals: a.decimals });
  saveMeta();
}
// Solana coins: read buys and sales from the coin's own token account history (also ones made outside Void),
// pricing SOL-paid trades with SOL's price at that minute. Only transactions newer than the last look are read.
const scanning = new Set(), scanned = new Set(); // scanned: looked once this session (also when it failed)
async function scanEntry(a) {
  // null: nothing was looked up (so the screen must not redraw for it); true/false: a lookup ran
  if (scanning.has(a.id)) return null;
  if (!isMain() || a.kind !== 'spl' || !a.account || isBase(a)) { scanned.add(a.id); return null; }
  scanning.add(a.id);
  try {
    const r = R.sol(), owner = W.sol, pos = book()[a.id];
    const sigs = await r.history(a.account, pos?.scan || null, 25);
    if (!sigs.length) { if (!pos) { book()[a.id] = { d: a.decimals, qty: '0', cost: 0, trades: [], seen: [], scan: null }; await saveMeta(); } return false; }
    let p = pos || { d: a.decimals, qty: '0', cost: 0, trades: [], seen: [] }, changed = false;
    for (const s of sigs.slice().reverse()) { // oldest first, so sales come after the buys they sell
      if (p.seen?.includes(s.signature)) continue;
      const tr = EN.tradeFromTx(await r.tx(s.signature), owner, a.mint);
      if (!tr) continue;
      const usdv = tr.paid.usd ?? (await CH.priceAt(SW.WSOL, tr.t).catch(() => null)) * tr.paid.sol;
      if (!(usdv > 0)) continue;
      p = EN.applyTrade(p, { ...tr, usd: usdv, decimals: a.decimals }); changed = true;
    }
    if (W?.sol !== owner) return false;
    book()[a.id] = { ...p, scan: sigs[0].signature }; await saveMeta();
    return changed;
  } catch { return false; } finally { scanning.delete(a.id); scanned.add(a.id); }
}

// A coin's round picture. Built-in coins (known by their price id, never by a name a token
// can copy) use pictures shipped inside the wallet; other tokens use the picture from
// Jupiter's list, loaded from its own host, unless SET → coin pictures is off. A letter
// sits underneath for when there is no picture or it fails to load.
const CG_PNG = { solana: 'sol', ethereum: 'eth', bitcoin: 'btc', 'usd-coin': 'usdc', tether: 'usdt', dai: 'dai', 'jupiter-exchange-solana': 'jup', bonk: 'bonk', binancecoin: 'bnb', hyperliquid: 'hype' };
function coinSrc(x) {
  const k = x.mint && (KNOWN_SPL[net()][x.mint] || KNOWN_SPL.main[x.mint]); // jupiter's lists are mainnet whatever the network
  const cg = k ? k.cg : x.cg;
  if (cg && CG_PNG[cg] && (k || !String(x.id || '').startsWith('spl:'))) return COIN_PNG[CG_PNG[cg]];
  if (settings.coinPics === false) return '';
  const icon = x.icon || (x.mint && (M().mints || []).find((y) => y.mint === x.mint)?.icon);
  return /^https:\/\//.test(icon || '') ? icon : '';
}
const coin = (x, px = 22) => {
  const src = coinSrc(x), l = String(x.sym || '?').replace(/[^a-z0-9]/gi, '').slice(0, 1).toUpperCase() || '?';
  return `<span class="coin" style="width:${px}px;height:${px}px;font-size:${Math.round(px * 0.45)}px" aria-hidden="true"><i>${esc(l)}</i>${src ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}</span>`;
};
// a picture that won't load just disappears, leaving the letter
document.addEventListener('error', (e) => { if (e.target?.parentElement?.classList?.contains('coin')) e.target.remove(); }, true);
// tokens remembered before pictures existed (or whose picture Jupiter added later): ask once per session
let iconsAsked = false;
async function fillIcons() {
  const need = (M().mints || []).filter((x) => !x.icon);
  if (iconsAsked || net() !== 'main' || !need.length || settings.coinPics === false) return;
  iconsAsked = true;
  const info = await SW.jupTokens().byMints(need.slice(0, 50).map((x) => x.mint)).catch(() => []);
  rememberMints(info.map((j) => ({ mint: j.mint, decimals: j.decimals, sym: j.sym, verified: j.verified, icon: j.icon })));
  if (info.some((j) => j.icon) && screen === 'home') { lastScreen = screen; go('home'); }
}
function rememberMints(list) {
  const m = (M().mints ||= []); let changed = false;
  for (const x of list) {
    if (!x?.mint || KNOWN_SPL[net()][x.mint] || !(x.decimals >= 0)) continue;
    const o = m.find((y) => y.mint === x.mint);
    const icon = /^https:\/\//.test(x.icon || '') ? x.icon.slice(0, 400) : '';
    if (!o) { m.push({ mint: x.mint, decimals: x.decimals, sym: (x.sym || '').slice(0, 16), verified: !!x.verified, icon }); changed = true; continue; }
    if (x.sym && !o.sym) { o.sym = x.sym.slice(0, 16); changed = true; }
    if (icon && !o.icon) { o.icon = icon; changed = true; }
  }
  if (m.length > 200) { m.splice(0, m.length - 200); changed = true; }
  if (changed) saveMeta();
}

async function refresh(force) {
  if (!W || (B.loading && !force)) return;
  const n = net(), ethAt = W.eth; B.loading = true;
  if (screen === 'home' && !B.at) setHole('eclipse');
  const s = R.sol(), b = R.btc();
  const btcFresh = B.btc && B.btcAt && Date.now() - B.btcAt < 60000 && !force;
  const jobs = {
    sol: s.balance(W.sol), spl: s.tokens(W.sol, splMints()),
    btc: btcFresh ? Promise.resolve(B.btc) : Bt.scan(W.seed, n, b),
    px: n === 'main' ? prices() : Promise.resolve(null),
  };
  for (const c of EVM) {
    const e = R.evm(c);
    jobs[c] = e.balance(W.eth); jobs[c + ':nonce'] = e.nonce(W.eth);
    jobs[c + ':erc'] = Promise.all(ercOf(n, c).map((t) => e.tokenBalance(E.checksum(t.addr), W.eth).then((v) => ({ ...t, chain: c, balance: v }), () => ({ ...t, chain: c, balance: null }))));
  }
  const keys = Object.keys(jobs), res = await Promise.allSettled(Object.values(jobs));
  if (net() !== n || !W || W.eth !== ethAt) { B.loading = false; return; } // the key changed meanwhile: these balances are the old one's
  const r = Object.fromEntries(keys.map((k, i) => [k, res[i]]));
  const val = (k) => (r[k].status === 'fulfilled' ? r[k].value : undefined);
  const old = (id) => assetById(id)?.balance ?? null;
  const btcScan = val('btc') ?? B.btc;
  const splAssets = (val('spl') || []).filter((t) => t.account === S.ataOf(W.sol, t.mint, t.program) && (t.balance > 0n || KNOWN_SPL[n][t.mint]) && !(t.decimals === 0 && t.balance === 1n && !KNOWN_SPL[n][t.mint])).map((t) => { // NFTs live on their own tab
    const k = KNOWN_SPL[n][t.mint], r = (M().mints || []).find((x) => x.mint === t.mint);
    return { id: 'spl:' + t.mint, chain: 'sol', kind: 'spl', sym: k?.sym || r?.sym || t.mint.slice(0, 4) + '…', unknown: !k && !r?.verified, cg: k?.cg || 'mint:' + t.mint, decimals: t.decimals, balance: t.balance, mint: t.mint, program: t.program, account: t.account };
  });
  rememberMints(splAssets.filter((a) => a.balance > 0n)); // seen once through a full node: found again through a free one
  if (val('spl')?.partial) discoverMints(); // a free node: look through recent transactions for tokens we don't know yet
  fillIcons();
  const ercAssets = EVM.flatMap((c) => val(c + ':erc') || []).filter((t) => t.balance != null && (t.balance > 0n || t.custom)).map((t) => ({ id: tokId(t), chain: t.chain, kind: 'erc20', sym: t.sym, decimals: t.decimals, balance: t.balance, contract: E.checksum(t.addr), cg: t.cg }));
  // ETH always shows; Base, BNB and HYPE show once they hold something
  const evmNatives = EVM.map((c) => ({ id: c, chain: c, kind: 'native', ...NATIVE[c], balance: val(c) ?? old(c) })).filter((a) => a.chain === 'eth' || a.balance > 0n);
  const nonces = EVM.map((c) => val(c + ':nonce')).filter((x) => x != null);
  const refused = [r.sol, r.px].some((x) => x.status === 'rejected' && x.reason?.status === 403);
  const fails = [['solana', r.sol], ...EVM.map((c) => [NETS[n][c].name, r[c]]), ['bitcoin', r.btc], ['prices', r.px]].filter(([, x]) => x.status === 'rejected').map(([k]) => k);
  B = {
    loading: false, at: Date.now(),
    err: { any: fails.length > 0, what: fails.join(', '), refused, sol: r.sol.status === 'rejected', btc: r.btc.status === 'rejected', ...Object.fromEntries(EVM.map((c) => [c, r[c].status === 'rejected'])) },
    assets: [
      { id: 'sol', chain: 'sol', kind: 'native', ...NATIVE.sol, balance: val('sol') ?? old('sol') },
      evmNatives[0],
      { id: 'btc', chain: 'btc', kind: 'native', ...NATIVE.btc, balance: btcScan?.balance ?? old('btc') },
      ...evmNatives.slice(1),
      ...splAssets, ...ercAssets,
    ],
    // a nonce only grows: keep the highest seen for this address, so an unreachable node can't make the key look unused
    ethNonce: [...nonces, ...(B.ethAddr === W.eth && B.ethNonce != null ? [B.ethNonce] : [])].reduce((x, y) => (x == null || y > x ? y : x), null),
    btc: btcScan, btcAt: btcFresh ? B.btcAt : r.btc.status === 'fulfilled' ? Date.now() : B.btcAt,
    px: val('px') ?? B.px ?? null, pxAt: r.px.status === 'fulfilled' ? Date.now() : B.pxAt,
    ethAddr: W.eth,
  };
  if (['home', 'shield'].includes(screen)) go(screen, arg);
}

// ---------- planning a send: every check runs before you can sign ----------
async function plan(a, to, amount, max, burn = false) {
  const p = await (isEvm(a.chain) ? planEth : { sol: planSol, btc: planBtc }[a.chain])(a, to, amount, max, burn);
  p.burn = burn;
  if (isMain()) {
    const v = usdOf(a, p.amount);
    p.usd = v;
    if (burn) p.checks.push([!(v > 0), v > 0 ? `destroys ≈ ${usd(v)} for good` : 'no price · nothing of known value']);
    else if (a.cg) p.block ||= limitCheck(p.checks, v, false);
    else if (settings.limitUsd) { p.checks.push([false, (a.nft ? 'nfts have no price' : 'this token has no price') + ", so your send limit can't check it · turn the limit off in SET to send it"]); p.block ||= 'NO PRICE · LIMIT ON'; }
    else p.checks.push([false, a.nft ? 'nft · no price' : 'unknown token · no price']);
  }
  return p;
}

async function planSol(a, to, amount, max, burn = false) {
  const r = R.sol(), checks = []; let block = '';
  const tokBurn = burn && a.kind === 'spl';
  const [owner, solBal, price] = await Promise.all([tokBurn ? null : r.accountOwner(to), r.balance(W.sol), r.priorityFee()]);
  if (owner === S.PROGRAM.token || owner === S.PROGRAM.token2022) block = 'TOKEN ACCOUNT · USE WALLET ADDRESS';
  else if (owner && owner !== S.PROGRAM.system) checks.push([false, 'address is a program account']);
  let extra = 0n, close = tokBurn && amount === a.balance;
  const ixsFor = (amt, cl) => (tokBurn ? S.burnInstructions(W.sol, a, amt, cl) : S.sendInstructions(W.sol, a, to, amt));
  if (a.kind === 'spl' && !tokBurn) {
    const ataExists = !!(await r.accountOwner(S.ataOf(to, a.mint, a.program)));
    if (!ataExists) { extra = ATA_RENT; checks.push([true, 'opens their token account · 0.00204 SOL']); }
    else checks.push([true, 'their token account exists']);
  }
  // simulate with a generous limit, then pay for what it used (+25%)
  const bh = await r.blockhash();
  const simAmount = a.kind === 'native' && max ? (amount > 200_000n ? amount - 100_000n : 1n) : amount;
  const simWith = (cl) => r.simulate(S.signMessage(W.solPriv, S.compileMessage(W.sol, [S.ix.cuLimit(400_000), ...ixsFor(simAmount, cl)], bh)).tx);
  let sim = await simWith(close);
  if (close && sim.err) { close = false; sim = await simWith(false); } // e.g. a token account holding withheld fees can't close
  if (tokBurn) checks.push([true, close ? 'closes the empty account · 0.00204 SOL rent back' : 'burned by the token program · supply goes down']);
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
  checks.push([true, burn ? `only ${fmtA(a, amount)} ${a.sym} is burned` : `only ${fmtA(a, amount)} ${a.sym} + fee leaves`]);
  return { asset: a, to, amount, fee: fee + extra, units, price, checks, block, close };
}
const burnTarget = (a) => (isEvm(a.chain) ? E.DEAD : { sol: S.INCINERATOR, btc: 'OP_RETURN' }[a.chain]);
function burnWhere(a) {
  if (a.chain === 'sol' && a.kind === 'spl') return ['token program · burn', 'supply goes down. the empty account closes, rent comes back.'];
  if (a.chain === 'sol') return ['incinerator · 1nc1ne…1111', 'a solana address no key exists for.'];
  if (isEvm(a.chain)) return ['0x…dEaD', `an address no one holds the key to · ${N()[a.chain].name}.`];
  return ['OP_RETURN', 'an output bitcoin can never spend. provable on-chain.'];
}
function nftAsset(x, name) {
  const sym = (name || 'NFT').slice(0, 16);
  return x.chain === 'sol'
    ? { id: x.id, chain: 'sol', kind: 'spl', sym, decimals: 0, balance: 1n, mint: x.mint, program: x.program, nft: true }
    : { id: x.id, chain: 'eth', kind: 'erc721', sym, decimals: 0, balance: 1n, contract: E.checksum(x.contract), tokenId: x.tokenId, nft: true };
}

function burnReview(p) {
  const back = p.back || 'burn';
  render(`<div class="scr">
    ${top(back, 'BURN · ' + N().label, 0, p.backArg)}
    <div style="margin-top:2px">${hole('collapse', 104)}</div>
    <div style="text-align:center;margin-top:4px"><div style="font-size:24px;font-weight:500">${fmtA(p.asset, p.amount)} ${esc(p.asset.sym)}</div>
    <div class="xs mut" style="margin-top:2px">→ ${esc(burnWhere(p.asset)[0])} · fee ${fmtC(p.asset.chain, p.fee, 8)} ${FEE_SYM[p.asset.chain]}${p.usd != null ? ' · ≈ ' + usd(p.usd) : ''}</div></div>
    <div class="checks" style="margin-top:14px">${[...p.checks, [true, `network: ${N()[p.asset.chain].name}`]].map(([ok, t]) => `<div class="${ok ? '' : 'bad'}"><b>${ok ? 'ok' : '!'}</b><span class="${ok ? 'mut' : ''}">${esc(t)}</span></div>`).join('')}</div>
    <label class="f" for="cf">TYPE BURN</label><input class="in" id="cf" spellcheck="false" autocomplete="off" placeholder="burn">
    ${err()}
    <div class="grow"></div>
    ${p.block ? `<button type="button" class="btn" disabled>[ ${esc(p.block)} ]</button>` : holdBtn('burn', isMain() ? 'HOLD TO BURN · REAL' : 'HOLD TO BURN')}
  </div>`, {
    async burn() {
      if ($('#cf').value.trim().toLowerCase() !== 'burn') { setHole('glitch'); return setErr('type burn to confirm'); }
      setHole('swallow'); setErr('');
      try {
        const id = await broadcast(p);
        addLog({ kind: 'burn', chain: p.asset.chain, amount: fmtA(p.asset, p.amount), sym: p.asset.sym, id });
        B.at = null; if (p.asset.chain === 'btc') B.btcAt = null; if (p.asset.nft) NFTS.at = 0;
        go('sent', { chain: p.asset.chain, id, burn: true });
      } catch (e) { setHole('glitch'); setErr(e.message.slice(0, 140)); }
    },
  });
}
function simError(sim) {
  const log = (sim.logs || []).reverse().find((l) => /error|insufficient|failed/i.test(l));
  return (log || JSON.stringify(sim.err)).replace(/^Program log: /, '').slice(0, 90);
}

async function planEth(a, to, amount, max) {
  const c = a.chain, nc = N()[c], sym = NATIVE[c].sym, r = R.evm(c), checks = [];
  const [cid, f, bal] = await Promise.all([r.chainId(), r.fees(), r.balance(W.eth)]);
  if (cid !== nc.chainId) throw new Error(`node is not ${nc.name}`);
  checks.push([true, `${nc.name} · chain id ${cid}`]);
  const tok = a.kind !== 'native';
  let block = '';
  // tokens sent to a token contract (often the token's own) are gone for good
  if (a.contract && to.toLowerCase() === a.contract.toLowerCase()) { checks.push([false, "that's the token's own contract · tokens sent there are lost"]); block = 'WRONG ADDRESS'; }
  else if (!a.burn && to.toLowerCase() !== E.DEAD.toLowerCase()) {
    const code = await r.code(to).catch(() => '0x');
    if (code && code !== '0x') checks.push([false, 'that address is a contract, not a wallet · only send if you know it accepts this']);
  }
  const data = a.kind === 'erc20' ? E.erc20.transfer(to, amount) : a.kind === 'erc721' ? E.erc721.safeTransferFrom(W.eth, to, a.tokenId) : '0x';
  const call = tok ? { from: W.eth, to: a.contract, value: 0n, data } : { from: W.eth, to, value: max ? 0n : amount, data: '0x' };
  let gas;
  try { gas = await r.estimateGas(call); checks.push([true, 'simulated ok']); }
  catch (e) { gas = tok ? 80000n : 21000n; checks.push([false, 'simulation: ' + e.message.slice(0, 80)]); block = 'SIMULATION FAILED'; }
  if (gas > 21000n) gas = (gas * 12n) / 10n;
  const l1 = nc.opStack ? ((await r.l1FeeBound(160 + (data.length - 2) / 2).catch(() => 0n)) * 2n) : 0n;
  const fee = gas * f.maxFeePerGas + l1;
  if (!tok && max) { amount = bal - fee; call.value = amount; }
  if (!tok && amount + fee > bal) block ||= 'NOT ENOUGH ' + sym;
  if (tok && amount > a.balance) block ||= 'NOT ENOUGH ' + a.sym;
  if (tok && fee > bal) { checks.push([false, `not enough ${sym} for gas`]); block ||= `NEED ${sym} FOR GAS`; }
  if (amount <= 0n) block ||= 'NOTHING LEFT AFTER FEE';
  checks.push([true, `max fee ${fmtC(c, fee, 6)} ${sym}${l1 ? ' · incl. ethereum data fee' : ''}`]);
  return { asset: a, to, amount, fee, gas, fees: f, txTo: call.to, value: tok ? 0n : amount, data, checks, block };
}

async function btcUtxos() {
  const api = R.btc();
  const scan = B.btc && B.btcAt && Date.now() - B.btcAt < 60000 ? B.btc : await Bt.scan(W.seed, net(), api);
  B.btc = scan; B.btcAt = Date.now();
  const lists = await Promise.all(scan.used.filter((u) => u.balance > 0n).map(async (u) => (await api.utxos(u.address)).map((x) => ({ txid: x.txid, vout: x.vout, value: BigInt(x.value), key: u, exposed: u.exposed }))));
  return { scan, utxos: lists.flat() };
}
async function planBtc(a, to, amount, max, burn = false) {
  const api = R.btc(), checks = []; let block = '';
  const [{ scan, utxos }, feeRate] = await Promise.all([btcUtxos(), api.feeRate()]);
  const change = Bt.btcKey(W.seed, net(), 1, scan.nextChange).address;
  let built;
  try { built = Bt.buildSend({ utxos, to, amount, feeRate, changeAddress: change, net: net(), sweep: max, burn }); }
  catch (e) { return { asset: a, to, amount, fee: 0n, checks: [[false, e.message]], block: e.message.toUpperCase().slice(0, 30) }; }
  const exposedIn = utxos.filter((u) => u.exposed).length;
  if (exposedIn) checks.push([true, `spends ${exposedIn} exposed coin${exposedIn > 1 ? 's' : ''} first`]);
  checks.push([true, built.change ? 'change → fresh address' : 'no change']);
  checks.push([true, `${feeRate} sat/vB · ${built.vsize} vB`]);
  return { asset: a, to, amount: built.send, fee: built.fee, hex: built.hex, txid: built.txid, checks, block };
}

// Sign once, then send those same bytes on every retry. If a send times out
// after the node already took it, a retry can't become a second payment.
const ALREADY = /already known|nonce too low|known transaction|already processed|alreadyprocessed|transaction already imported/i;
async function sendOnce(store, key, sign, send, landed) {
  let s = store[key];
  if (s && landed && (await landed(s).catch(() => false))) return s.id;
  if (!s) s = store[key] = await sign();
  try { return (await send(s)) || s.id; }
  catch (e) {
    if (ALREADY.test(e.message)) return s.id;
    if (/blockhash not found|block height exceeded/i.test(e.message)) { delete store[key]; throw new Error('expired before it landed · hold again to sign a fresh one'); }
    throw e;
  }
}
const solOnce = (store, key, sign) => sendOnce(store, key, sign, (s) => R.sol().send(s.tx).then(() => s.id), async (s) => !!(await R.sol().status(s.id)));
const evmOnce = (store, key, r, sign) => sendOnce(store, key, sign, (s) => r.send(s.raw).then(() => s.id));

async function broadcast(p) {
  const c = p.asset.chain;
  if (c === 'sol') {
    p.sent ||= {};
    return solOnce(p.sent, 'tx', async () => {
      const bh = await R.sol().blockhash();
      const body = p.burn && p.asset.kind === 'spl' ? S.burnInstructions(W.sol, p.asset, p.amount, p.close) : S.sendInstructions(W.sol, p.asset, p.to, p.amount);
      const ixs = [S.ix.cuLimit(p.units), ...(p.price > 0n ? [S.ix.cuPrice(p.price)] : []), ...body];
      const sg = S.signMessage(W.solPriv, S.compileMessage(W.sol, ixs, bh));
      return { tx: sg.tx, id: sg.signature };
    });
  }
  if (isEvm(c)) {
    const r = R.evm(c); p.sent ||= {};
    return evmOnce(p.sent, 'tx', r, async () => {
      const [cid, nonce, now] = await Promise.all([r.chainId(), r.nonce(W.eth, 'pending'), r.fees()]);
      if (cid !== N()[c].chainId) throw new Error(`node is not ${N()[c].name}`);
      // the network got pricier than the fee you reviewed: it would sit stuck and block later sends
      if (now.maxFeePerGas > p.fees.maxFeePerGas) throw new Error('network fees went up since you reviewed · go back and review again');
      const { raw, hash } = E.signTransfer(ethKey(), { chainId: cid, nonce, ...p.fees, gas: p.gas, to: E.checksum(p.txTo), value: p.value, data: p.data });
      return { raw, id: hash };
    });
  }
  return R.btc().broadcast(p.hex);
}

async function watch(chain, id) {
  for (let i = 0; i < 40 && screen === 'sent'; i++) {
    await sleep(i ? 3000 : 1500);
    try {
      let done = false, failed = false, pending = '';
      if (chain === 'sol') { const s = await R.sol().status(id); done = s && ['confirmed', 'finalized'].includes(s.confirmationStatus); failed = !!s?.err; }
      else if (isEvm(chain)) { const rc = await R.evm(chain).receipt(id); done = !!rc; failed = rc && rc.status === '0x0'; }
      else { const s = await R.btc().status(id); done = s.confirmed; pending = 'in mempool · waits for a block'; }
      if (screen !== 'sent') return;
      if (failed) { setHole('glitch'); $('#st').textContent = 'failed on-chain'; return; }
      if (done) { setHole('ripple'); $('#st').textContent = 'confirmed · ' + short(id); B.at = null; return; }
      if (pending) { setHole('ripple'); $('#st').textContent = pending + ' · ' + short(id); return; }
    } catch { /* keep waiting */ }
  }
  // two minutes and Solana still hasn't seen it: its blockhash has expired, so it never will
  if (chain === 'sol' && screen === 'sent') { setHole('glitch'); $('#st').textContent = 'not confirmed after 2 min · it most likely expired · check the explorer before sending again'; }
}

function addLog(entry) { M().log.push({ t: Date.now(), ...entry }); M().log = M().log.slice(-100); saveMeta(); }

// ---------- shield moves ----------
async function nextCleanEthIndex() {
  for (let i = W.ethIndex + 1; i < W.ethIndex + 20; i++) {
    if (ethUsed(i)) continue; // signed before, maybe on the other network
    const a = E.ethAddress(C.ethPriv(W.seed, i));
    const n = await Promise.all(EVM.map((c) => R.evm(c).nonce(a).catch(() => (c === 'eth' ? Promise.reject(new Error('ethereum node unreachable')) : 0n))));
    if (n.every((x) => x === 0n)) return i;
  }
  throw new Error('no clean address found');
}
async function useFreshEth() {
  try { M().ethIndex = await nextCleanEthIndex(); } catch { M().ethIndex = W.ethIndex + 1; }
  await saveMeta(); setEth(); resetBalances();
  setHole('ripple'); toast('fresh address');
}
// On every EVM chain: moves each token, then the coin left after gas, from the exposed key to a never-used one.
// A chain that can't move (no coin for gas, node down) is skipped and reported, never a reason to stop:
// once anything has moved, the wallet switches to the new address so moved funds stay in view.
async function moveEth() {
  const mv = M().ethMove?.from === W.ethIndex ? M().ethMove : null; // a move that was cut short goes to the same place
  const next = mv ? mv.to : await nextCleanEthIndex(), dest = E.ethAddress(C.ethPriv(W.seed, next));
  M().ethMove = { from: W.ethIndex, to: next }; await saveMeta();
  const from = W.eth, left = [];
  let lastId = null, lastChain = 'eth';
  for (const c of EVM) {
    const toks = B.assets.filter((a) => a.chain === c && a.kind === 'erc20' && a.balance > 0n);
    const nat = assetById(c);
    if (!toks.length && !(nat?.balance > 0n)) continue;
    const r = R.evm(c), nc = N()[c];
    try {
      const [cid, f, bal0] = await Promise.all([r.chainId(), r.fees(), r.balance(W.eth)]);
      if (cid !== nc.chainId) throw new Error(`node is not ${nc.name}`);
      // plan the token moves first: only send them if this chain's coin covers all their gas
      const plans = [];
      for (const t of toks) {
        const data = E.erc20.transfer(dest, t.balance);
        const gas = ((await r.estimateGas({ from: W.eth, to: t.contract, data }).catch(() => 100000n)) * 12n) / 10n;
        plans.push({ t, data, gas, cost: gas * f.maxFeePerGas + (nc.opStack ? (await r.l1FeeBound(230).catch(() => 0n)) * 2n : 0n) });
      }
      const tokCost = plans.reduce((s, x) => s + x.cost, 0n);
      let nonce = await r.nonce(W.eth, 'pending'), spent = 0n;
      if (plans.length && tokCost > bal0) left.push(`${toks.map((t) => t.sym).join(', ')} on ${nc.name} (needs ${NATIVE[c].sym} for gas)`);
      else for (const x of plans) {
        const { raw, hash } = E.signTransfer(ethKey(), { chainId: cid, nonce: nonce++, ...f, gas: x.gas, to: x.t.contract, value: 0n, data: x.data });
        lastId = (await r.send(raw)) || hash; lastChain = c; spent += x.cost;
        addLog({ kind: 'move', chain: c, amount: fmtA(x.t, x.t.balance), sym: x.t.sym, to: dest, id: lastId });
      }
      const l1 = nc.opStack ? (await r.l1FeeBound(160).catch(() => 0n)) * 2n : 0n;
      const g = c === 'eth' ? E.ETH.gas : (((await r.estimateGas({ from: W.eth, to: dest, value: 1n }).catch(() => E.ETH.gas)) * 12n) / 10n);
      const value = bal0 - spent - g * f.maxFeePerGas - l1;
      if (value > 0n) {
        const { raw, hash } = E.signTransfer(ethKey(), { chainId: cid, nonce: nonce++, ...f, gas: g, to: dest, value });
        lastId = (await r.send(raw)) || hash; lastChain = c;
        addLog({ kind: 'move', chain: c, amount: fmtC(c, value, 6), sym: NATIVE[c].sym, to: dest, id: lastId });
      }
    } catch (e) { left.push(`${nc.name}: ${e.message.slice(0, 60)}`); }
  }
  if (!lastId) throw new Error(left.length ? 'nothing moved · ' + left[0] : 'nothing to move after gas');
  for (const x of left) addLog({ kind: 'left behind', chain: 'eth', amount: x, sym: '', to: from, id: '' });
  M().ethIndex = next; delete M().ethMove; await saveMeta(); setEth(); resetBalances();
  return { id: lastId, chain: lastChain, left };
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
async function findEthIndex(mnemonic, n = 'test') {
  try {
    const seed = C.seedOf(mnemonic), r = E.ethRpc(settings.rpc[n].eth);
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
    ethereum: { address: W.eth, signature: E.personalSign(ethKey(), msg) },
  };
}

// ================= websites (approval window), swaps, NFTs =================
const REQ = new URLSearchParams(location.search).get('req');
// quick amounts in dollars, under the amount box (mainnet, where coins have a price)
const QUICK = [5, 20, 100, 500, 2000, 10000];
function quickHtml(a) {
  const p = a.cg && pxNow()?.[a.cg];
  if (!isMain() || p == null) return '';
  const have = a.balance == null ? 0 : (Number(a.balance) / 10 ** a.decimals) * p;
  return `<div class="quick">${QUICK.map((v) => `<button type="button" data-act="quick" data-v="${v}" ${v > have ? 'disabled' : ''}>$${v >= 1000 ? v / 1000 + 'k' : v}</button>`).join('')}</div>`;
}
function quickUnits(a, dollars) {
  const p = B.px[a.cg], d = Math.min(a.decimals, 9);
  return BigInt(Math.floor((dollars / p) * 10 ** d)) * 10n ** BigInt(a.decimals - d);
}
const limitLabel = (m) => (m === 0 ? 'off' : m >= 1000 ? `$${m / 1000}k` : `$${m}`);
const limitTxt = () => (settings.limitUsd ? `limit ${usd(settings.limitUsd)} per send` : 'no send limit');
const homeOr = () => (REQ ? 'approve' : 'home');
const hostOf = (o) => { try { return new URL(o).host; } catch { return String(o); } };
const REJECT = { code: 4001, message: 'User rejected the request.' };
let REQ_Q = null;
let NFTS = { at: 0, net: null, list: [], err: '' };
const NFT_META = new Map();

// The addresses websites may be shown once connected. Not secret; kept so the background can answer without keys.
async function publishPub(w = W) {
  if (!w || !ext || !meta) return;
  const pub = {};
  for (const n of ['test', 'main']) pub[n] = { sol: w.sol, eth: n === net() && w.eth ? w.eth : E.ethAddress(C.ethPriv(w.seed, meta[n]?.ethIndex || 0)) };
  if (JSON.stringify(await local.get('pub')) !== JSON.stringify(pub)) await local.set('pub', pub);
}
async function answer(result, error) {
  try { await chrome.runtime.sendMessage({ type: 'answer', id: REQ, result: result ?? null, error }); } catch { /* window closing */ }
  setTimeout(() => window.close(), 60);
}
function noWallet() {
  render(`<div class="scr c"><div class="grow"></div>${hole('dormant', 150)}<h1 style="margin-top:22px"><b>&gt;</b> no wallet yet</h1><p class="mut" style="margin:8px 0 0">open void from the toolbar to create one.</p><div class="grow"></div><button type="button" class="btn" data-act="no">[ CLOSE ]</button></div>`, { no: () => answer(null, REJECT) });
}
function readable(bytes) {
  try { const s = new TextDecoder('utf-8', { fatal: true }).decode(bytes); return /^[^\p{Cc}\p{Cf}]*$/u.test(s.replace(/[\n\r\t]/g, '')) ? s : null; } catch { return null; }
}
function limitCheck(checks, usdOut, unpriced) {
  if (!isMain()) return '';
  if (unpriced && settings.limitUsd) { checks.push([false, "moves a token with no price, so your send limit can't check it · turn the limit off in SET to allow it"]); return 'NO PRICE · LIMIT ON'; }
  if (unpriced) checks.push([false, 'moves a token with no price']);
  if (!settings.limitUsd) {
    if (usdOut == null) checks.push([false, 'no price · value unknown']);
    else if (usdOut >= 1000) checks.push([false, `${usd(usdOut)} · large send, double-check everything`]);
    else if (usdOut > 0) checks.push([true, `${usd(usdOut)} · no send limit`]);
    return '';
  }
  if (usdOut == null) { checks.push([false, 'no price, so the limit can\'t be checked']); return 'NO PRICE · TRY AGAIN'; }
  if (usdOut > settings.limitUsd) { checks.push([false, `${usd(usdOut)} out is over your ${usd(settings.limitUsd)} limit`]); return `OVER ${usd(settings.limitUsd)} LIMIT`; }
  if (usdOut > 0) checks.push([true, `${usd(usdOut)} out · under ${usd(settings.limitUsd)} limit`]);
  return '';
}
const checksHtml = (checks) => `<div class="checks" style="margin-top:12px">${checks.map(([ok, t]) => `<div class="${ok ? '' : 'bad'}"><b>${ok ? 'ok' : '!'}</b><span class="${ok ? 'mut' : ''}">${esc(t)}</span></div>`).join('')}</div>`;
const deltaHtml = (rows) => (rows.length
  ? `<div class="list" style="margin-top:10px">${rows.map((x) => `<div class="li"><span class="k">${esc(x.sym)}</span><span class="v ${x.unknown ? 'red' : ''}">${x.unknown ? 'unknown token' : x.d < 0n ? 'out' : 'in'}</span><span class="${x.d < 0n ? 'red' : ''}">${x.d > 0n ? '+' : '−'}${C.formatUnits(x.d < 0n ? -x.d : x.d, x.decimals, 6)}</span></div>`).join('')}</div>`
  : `<p class="xs mut" style="margin:10px 0 0;text-align:center">no change to your balances seen</p>`);

// Simulates transactions against the node and reports what they do to this wallet's SOL and token balances.
async function solPreview(txs) {
  const r = R.sol(), n = net();
  const toks = await r.tokens(W.sol, splMints()).catch(() => []);
  const watch = new Map([[W.sol, { kind: 'sol' }]]);
  for (const t of toks) watch.set(t.account, { kind: 'tok', mint: t.mint, decimals: t.decimals });
  for (const [m, k] of Object.entries(KNOWN_SPL[n])) { const a = S.ataOf(W.sol, m); if (!watch.has(a)) watch.set(a, { kind: 'tok', mint: m, decimals: k.decimals }); }
  // A node only reports back accounts the transaction itself touches (no more than it has), and an account
  // a transaction doesn't touch can't change. So each simulation watches the wallet's accounts that it touches,
  // lookup-table accounts included.
  const addrs = [...watch.keys()];
  const preList = await r.multi(addrs), pre = new Map(addrs.map((a, i) => [a, preList[i]]));
  const parsed = txs.map((tx) => S.parseTx(tx));
  const tableAddrs = [...new Set(parsed.flatMap((t) => t.lookups.map((l) => l.table)))];
  const tableList = tableAddrs.length ? await r.multi(tableAddrs) : [], tables = new Map(tableAddrs.map((a, i) => [a, tableList[i]?.data]));
  const delta = new Map(), errs = [], takeover = new Set(); let units = 0;
  // who controls an account: the wallet's program owner; a token account's owner, delegate and close authority
  const same = (x, y, a, b) => x && y && x.length >= b && y.length >= b ? x.slice(a, b).every((v, i) => v === y[a + i]) : true;
  for (const [ti, tx] of txs.entries()) {
    const touched = S.txAccounts(parsed[ti], tables);
    if (!touched) { errs.push("couldn't read the transaction's lookup table"); continue; }
    const mine = [...new Set(touched)].filter((a) => watch.has(a));
    {
      const sim = await r.simulateWith(tx, mine);
      if (sim.err) { errs.push(simError(sim)); continue; }
      units += sim.unitsConsumed || 0;
      mine.forEach((a, j) => {
        const w = watch.get(a), b = pre.get(a), c = sim.after[j];
        if (b && c && b.owner !== c.owner) takeover.add(w.kind === 'sol' ? 'your wallet account' : 'a token account');
        if (w.kind === 'tok' && b && c && !(same(b.data, c.data, 32, 64) && same(b.data, c.data, 72, 108) && same(b.data, c.data, 129, 165))) takeover.add('control of a token account');
        const d = w.kind === 'sol' ? (c?.lamports ?? 0n) - (b?.lamports ?? 0n) : S.tokenAmountOf(c?.data) - S.tokenAmountOf(b?.data);
        if (d !== 0n) { const k = w.kind === 'sol' ? 'sol' : w.mint; delta.set(k, (delta.get(k) || 0n) + d); }
      });
    }
  }
  const rows = [...delta.entries()].filter(([, d]) => d !== 0n).map(([k, d]) => {
    if (k === 'sol') return { sym: 'SOL', d, decimals: 9, cg: 'solana' };
    const known = KNOWN_SPL[n][k], t = toks.find((x) => x.mint === k);
    return { sym: known?.sym || short(k), d, decimals: t?.decimals ?? known?.decimals ?? 0, cg: known?.cg, unknown: !known };
  });
  let usdOut = 0, unpriced = false;
  for (const x of rows) {
    if (x.d >= 0n) continue;
    const p = x.cg ? pxNow()?.[x.cg] : undefined;
    if (!x.cg) unpriced = true;
    else if (p == null) usdOut = null;
    else if (usdOut != null) usdOut += (Number(-x.d) / 10 ** x.decimals) * p;
  }
  return { rows, errs, units, usdOut, unpriced, takeover: [...takeover] };
}

function approveView(q, v) {
  render(`<div class="scr">
    <div class="top"><span class="sm">${esc(v.title)}</span><span class="xs ${isMain() ? 'red' : 'mut'}">${N().label}</span></div>
    <div style="margin-top:2px">${hole(v.mode || 'lens', 88)}</div>
    <div style="text-align:center;margin-top:2px"><div class="site">${esc(hostOf(q.origin))}</div>${v.head ? `<div style="font-size:19px;font-weight:500;margin-top:6px">${esc(v.head)}</div>` : ''}${v.sub ? `<div class="xs mut" style="margin-top:2px">${esc(v.sub)}</div>` : ''}</div>
    ${v.body || ''}
    ${checksHtml(v.checks)}
    ${err()}
    <div class="grow"></div>
    <div class="rowx" style="margin-top:10px"><button type="button" class="btn" data-act="no">[ REJECT ]</button>${v.block ? `<button type="button" class="btn" disabled>[ ${esc(v.block)} ]</button>` : v.hold ? holdBtn('yes', v.label) : `<button type="button" class="btn hot" data-act="yes">[ ${esc(v.label)} ]</button>`}</div>
  </div>`, {
    no() { setHole('collapse'); answer(null, REJECT); },
    async yes() {
      setHole('swallow'); setErr('');
      try { const r = await v.approve(); setHole('nova'); await sleep(450); answer(r); }
      catch (e) { setHole('glitch'); setErr(String(e.message || e).slice(0, 140)); }
    },
  });
}

const APPROVE = {
  async connect(q) {
    const sol = q.chain === 'sol', addr = sol ? W.sol : W.eth;
    return {
      title: 'CONNECT', mode: 'lens', head: 'wants to connect', sub: `${sol ? 'solana' : 'ethereum'} · ${short(addr)}`,
      checks: [[true, `sees your ${sol ? 'solana' : 'ethereum'} address`], [true, 'has to ask you before every signature'], [true, 'can\'t move anything by itself']],
      label: 'CONNECT', approve: async () => { await publishPub(W); return true; },
    };
  },
  async solTx(q) {
    const txs = q.params.txs.map((x) => base64.decode(x));
    const parsed = txs.map((t) => S.parseTx(t)), checks = []; let block = '';
    if (parsed.some((t) => !t.keys.slice(0, t.header.required).includes(W.sol))) { block = 'NOT YOUR TRANSACTION'; checks.push([false, 'this wallet is not a signer']); }
    const ins = parsed.map((t) => S.inspectTx(t, W.sol));
    for (const x of ins) { x.block.forEach((b) => checks.push([false, b])); x.warn.forEach((w) => checks.push([false, w])); if (x.block.length) block ||= 'UNSAFE · BLOCKED'; }
    if (isMain()) await freshPrices();
    const pv = await solPreview(txs);
    if (pv.takeover.length) { checks.push([false, 'hands over ' + pv.takeover.join(' and ') + ' · this is how drainers work']); block ||= 'TAKES CONTROL · BLOCKED'; }
    if (pv.errs.length) { checks.push([false, 'simulation: ' + pv.errs[0]]); if (q.params.send) block ||= 'SIMULATION FAILED'; }
    else checks.push([true, `simulated · ${pv.units} compute units`]);
    checks.push([true, 'programs: ' + [...new Set(ins.flatMap((x) => x.programs))].join(', ')]);
    block ||= limitCheck(checks, pv.usdOut, pv.unpriced);
    const sentSol = {}; // signed once per approval window
    return {
      title: q.params.send ? 'SIGN + SEND' : 'SIGN', mode: block ? 'quake' : 'scan', head: txs.length > 1 ? `${txs.length} transactions` : 'transaction',
      sub: q.params.send ? 'void signs and sends' : 'void signs · the site sends', body: deltaHtml(pv.rows), checks, block, hold: true,
      label: isMain() ? 'HOLD TO SIGN · REAL' : 'HOLD TO SIGN',
      approve: async () => {
        const out = [];
        for (const [i, bytes] of txs.entries()) {
          if (q.params.send) {
            const id = await solOnce(sentSol, 't' + i, async () => { const { tx, signature } = S.signWireTx(bytes, W.solPriv); return { tx, id: base58.encode(signature), sig: signature }; });
            if (!sentSol['log' + i]) { sentSol['log' + i] = 1; addLog({ kind: 'dapp', chain: 'sol', amount: hostOf(q.origin), sym: '', id }); }
            out.push(base64.encode(sentSol['t' + i].sig));
          } else out.push(base64.encode(S.signWireTx(bytes, W.solPriv).tx));
        }
        return out;
      },
    };
  },
  async solMsg(q) {
    const msgs = q.params.msgs.map((x) => base64.decode(x));
    const checks = [[true, 'moves nothing · proves you own this address']]; let block = '';
    const shown = msgs.map((m) => { const s = readable(m); if (s == null) checks.push([false, 'not readable text · only sign if you trust this site']); return s ?? '0x' + C.bytesToHex(m).slice(0, 300); });
    // a "message" that is really a transaction would let a site get a transaction signed without the review
    // try every signer count: a message that needs the site's signature as well as ours still parses
    const parses = (m, n) => { try { S.parseTx(Uint8Array.from([n, ...new Uint8Array(64 * n), ...m])); return true; } catch { return false; } };
    const looksLikeTx = msgs.some((m) => { for (let n = 1; n <= 32; n++) if (parses(m, n)) return true; return false; });
    if (looksLikeTx) { checks.push([false, 'this message is a transaction in disguise']); block = 'LOOKS LIKE A TRANSACTION'; }
    return {
      title: 'SIGN MESSAGE', mode: block ? 'quake' : 'lens', head: 'sign a message', body: `<pre class="msg">${esc(shown.join('\n\n'))}</pre>`, checks, block, hold: true, label: 'HOLD TO SIGN',
      approve: async () => msgs.map((m) => base64.encode(ed25519.sign(m, W.solPriv))),
    };
  },
  async ethSign(q) {
    const raw = q.params.message;
    const bytes = /^0x([0-9a-fA-F]{2})*$/.test(raw) ? C.hexToBytes(raw.slice(2)) : new TextEncoder().encode(raw);
    const text = readable(bytes), checks = [[true, 'moves nothing · proves you own this address']]; let block = '';
    if (text == null) checks.push([false, 'not readable text · only sign if you trust this site']);
    const siwe = text?.match(/^(\S+) wants you to sign in with your Ethereum account/);
    if (siwe) { const ok = siwe[1] === hostOf(q.origin); checks.push([ok, ok ? 'sign-in for this site' : `sign-in for ${siwe[1]}, not this site`]); if (!ok) block = 'WRONG SITE'; }
    return {
      title: 'SIGN MESSAGE', mode: block ? 'quake' : 'lens', head: siwe ? 'sign in' : 'sign a message', body: `<pre class="msg">${esc(text ?? raw.slice(0, 300))}</pre>`, checks, block, hold: true, label: 'HOLD TO SIGN',
      approve: async () => E.personalSign(ethKey(), bytes),
    };
  },
  async ethTyped(q) {
    let typed;
    try { typed = JSON.parse(q.params.typed); E.typedDataHash(typed); }
    catch (e) { return { title: 'SIGN DATA', mode: 'glitch', head: 'can\'t read this', checks: [[false, String(e.message).slice(0, 80)]], block: 'UNREADABLE', approve() {} }; }
    const d = typed.domain || {}, m = typed.message || {}, checks = []; let block = '';
    try { if (d.chainId != null && BigInt(d.chainId) !== N().eth.chainId) { block = 'WRONG CHAIN'; checks.push([false, `for chain ${d.chainId}, you're on ${N().eth.name}`]); } } catch { block = 'WRONG CHAIN'; }
    if (/permit/i.test(String(typed.primaryType))) {
      const spender = String(m.spender || m.details?.spender || '');
      let unlimited = false; try { const amt = m.value ?? m.amount ?? m.details?.amount ?? m.permitted?.amount; unlimited = amt != null && BigInt(amt) >= (1n << 160n) - 1n; } catch { /* not a number */ }
      checks.push([false, `${unlimited ? 'UNLIMITED · ' : ''}lets ${spender ? short(spender) : 'someone'} spend your tokens`]);
    }
    checks.push([true, `${typed.primaryType} · ${d.name || 'unnamed'}${d.verifyingContract ? ' · ' + short(String(d.verifyingContract)) : ''}`]);
    return {
      title: 'SIGN DATA', mode: block || checks.some(([ok]) => !ok) ? 'quake' : 'lens', head: String(typed.primaryType), sub: String(d.name || ''),
      body: `<pre class="msg">${esc(JSON.stringify(m, null, 1).slice(0, 1500))}</pre>`, checks, block, hold: true, label: 'HOLD TO SIGN',
      approve: async () => E.signTypedData(ethKey(), typed),
    };
  },
  async ethTx(q) {
    const t = q.params.tx, r = R.eth(), checks = []; let block = '';
    if (!E.validEthAddress(t.to)) throw new Error('bad address');
    const to = E.checksum(t.to), value = BigInt(t.value || 0), data = t.data || '0x';
    const [cid, f, bal] = await Promise.all([r.chainId(), r.fees(), r.balance(W.eth)]);
    if (cid !== N().eth.chainId) throw new Error(`node is not ${N().eth.name}`);
    if (isMain()) await freshPrices();
    const c = E.decodeCall(data);
    const tok = [...KNOWN_ERC20[net()], ...(settings.tokens[net()] || [])].find((x) => x.addr === to.toLowerCase());
    let usdOut = value > 0n ? (pxNow()?.ethereum != null ? (Number(value) / 1e18) * pxNow().ethereum : null) : 0, unpriced = false;
    if (c.kind === 'approve') checks.push([false, `${c.unlimited ? 'UNLIMITED · ' : ''}lets ${short(c.spender)} spend your ${tok?.sym || 'tokens'}`]);
    else if (c.kind === 'approveAll' && c.on) checks.push([false, `gives ${short(c.operator)} ALL your nfts in this collection`]);
    else if (c.kind === 'transfer') {
      checks.push([true, `sends ${tok ? C.formatUnits(c.amount, tok.decimals, 6) + ' ' + tok.sym : 'tokens'} to ${short(c.to)}`]);
      if (tok?.cg && pxNow()?.[tok.cg] != null) { if (usdOut != null) usdOut += (Number(c.amount) / 10 ** tok.decimals) * pxNow()[tok.cg]; } else if (tok?.cg) usdOut = null; else unpriced = true;
    } else if (c.kind === 'call') checks.push([true, `contract call ${c.selector}`]);
    let gas = 0n;
    try { gas = ((await r.estimateGas({ from: W.eth, to, value, data })) * 12n) / 10n; if (t.gas && BigInt(t.gas) > gas) gas = BigInt(t.gas); checks.push([true, 'simulated ok']); }
    catch (e) { checks.push([false, 'simulation: ' + e.message.slice(0, 80)]); block = 'SIMULATION FAILED'; }
    const fee = gas * f.maxFeePerGas;
    if (value + fee > bal) block ||= 'NOT ENOUGH ETH';
    checks.push([true, `max fee ${fmtC('eth', fee, 6)} ETH`]);
    block ||= limitCheck(checks, usdOut, unpriced);
    const sentEvm = {}; // signed once per approval window
    return {
      title: 'TRANSACTION', mode: block || c.unlimited || c.kind === 'approveAll' ? 'quake' : 'scan',
      head: value > 0n ? `${fmtC('eth', value, 6)} ETH` : c.kind === 'approve' ? 'token approval' : c.kind === 'approveAll' ? 'nft approval' : 'contract call',
      sub: '→ ' + short(to), checks, block, hold: true, label: isMain() ? 'HOLD TO SIGN · REAL' : 'HOLD TO SIGN',
      approve: async () => {
        const id = await evmOnce(sentEvm, 'tx', r, async () => {
          const nonce = await r.nonce(W.eth, 'pending');
          const { raw, hash } = E.signTransfer(ethKey(), { chainId: cid, nonce, ...f, gas, to, value, data });
          return { raw, id: hash };
        });
        if (!sentEvm.logged) { sentEvm.logged = 1; addLog({ kind: 'dapp', chain: 'eth', amount: hostOf(q.origin), sym: '', id }); }
        return id;
      },
    };
  },
};

// ---------- market ----------
let MK = { key: '', at: 0, list: [] };
// ---------- price chart on a token's TRADE page ----------
const chartPref = () => ({ tf: '1H', mode: 'candle', ...(settings.chart || {}) });
let chartReq = 0;
async function drawChart(mint, mine = null) {
  const box = $('#chart'), read = $('#cread');
  if (!box) return;
  const { tf, mode } = chartPref(), my = ++chartReq;
  if (!box.querySelector('svg')) box.innerHTML = '<p class="xs mut">loading chart…</p>';
  box.classList.add('busy');
  let list;
  try { list = await CH.candles(mint, tf); }
  catch (e) { if (my === chartReq && $('#chart') === box) { box.classList.remove('busy'); box.innerHTML = `<p class="xs red">! ${esc(e.message.slice(0, 60))}</p>`; read.innerHTML = '&nbsp;'; } return; }
  if (my !== chartReq || $('#chart') !== box) return; // another timeframe was picked, or the screen changed
  const w = Math.max(240, Math.round(box.clientWidth || 316)), h = 170;
  box.classList.remove('busy');
  box.innerHTML = CH.chartSvg(list, mode, w, h, mine);
  const first = list[0], last = list[list.length - 1], ch = (last.c - first.o) / first.o * 100;
  const idle = `<span>${tf} · ${list.length} candles</span><span class="${ch < 0 ? 'red' : ''}">${ch >= 0 ? '+' : ''}${ch.toFixed(2)}%</span>`;
  read.innerHTML = idle;
  const L = CH.layout(list, w, h, mine?.entry ? [mine.entry] : []), svg = box.querySelector('svg'), cx = svg.querySelector('.cx');
  const when = (ms) => new Date(ms).toLocaleString('en-US', tf === '1D' ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  const at = (ev) => {
    const r = svg.getBoundingClientRect(), i = CH.candleAt(list, w, (ev.clientX - r.left) / r.width), c = list[i];
    const x = L.x(i).toFixed(1), y = Math.max(0, Math.min(h, ((ev.clientY - r.top) / r.height) * h)).toFixed(1);
    cx.style.display = '';
    cx.querySelector('.cxv').setAttribute('x1', x); cx.querySelector('.cxv').setAttribute('x2', x);
    cx.querySelector('.cxh').setAttribute('y1', y); cx.querySelector('.cxh').setAttribute('y2', y);
    read.innerHTML = `<span>${when(c.t)}</span><span>O ${CH.pxShort(c.o)} H ${CH.pxShort(c.h)} L ${CH.pxShort(c.l)} <b class="${c.c < c.o ? 'red' : ''}">C ${CH.pxShort(c.c)}</b></span>`;
  };
  svg.addEventListener('pointermove', at);
  svg.addEventListener('pointerdown', at);
  svg.addEventListener('pointerleave', () => { cx.style.display = 'none'; read.innerHTML = idle; });
}
const pxTxt = (p) => (p == null ? '—' : p >= 1 ? '$' + p.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 }) : p <= 0 ? '$0' : '$' + p.toFixed(Math.min(14, 3 - Math.floor(Math.log10(p)))));
const pctTxt = (v) => (v == null ? '—' : (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(Math.abs(v) >= 100 ? 0 : 1) + '%');
const mktRows = (list) => (list.length ? list.map((x, i) => `<button type="button" class="li btnrow" data-act="open" data-i="${i}" style="min-height:38px">${coin(x, 20)}<span class="k" style="font-size:12.5px;width:auto;min-width:62px">${esc(x.sym.slice(0, 10))}</span><span class="v xs ${x.verified ? 'mut' : 'red'}" style="flex:1">${x.verified ? '' : '! '}${esc(x.name.slice(0, 16))}</span><span style="font-size:12px">${pxTxt(x.price)}</span><span class="xs ${x.ch.h24 != null && x.ch.h24 < 0 ? 'red' : ''}" style="width:54px;text-align:right">${pctTxt(x.ch.h24)}</span></button>`).join('')
  : '<p class="xs mut" style="text-align:center;margin:24px 0">nothing found.</p>');

// ---------- swaps ----------
// Solana via Jupiter; 0x chains KyberSwap serves (and that have at least one token to swap into)
const swapChains = () => ['sol', ...EVM.filter((c) => NETS.main[c].kyber && ercOf(net(), c).length + B.assets.filter((a) => a.chain === c && a.kind === 'erc20').length > 0)];
function swapList(chain, extra) {
  const n = net(), bal = (id) => assetById(id)?.balance ?? 0n;
  if (chain === 'sol') {
    const list = [{ id: 'sol', sym: 'SOL', mint: SW.WSOL, decimals: 9, cg: 'solana' }];
    for (const [m, k] of Object.entries(KNOWN_SPL[n])) if (m !== SW.WSOL) list.push({ id: 'spl:' + m, sym: k.sym, mint: m, decimals: k.decimals, cg: k.cg });
    for (const a of B.assets) if (a.kind === 'spl' && a.mint !== SW.WSOL && !list.some((x) => x.id === a.id)) list.push({ id: a.id, sym: a.sym, mint: a.mint, decimals: a.decimals, cg: a.cg, unknown: a.unknown });
    if (extra && extra.mint !== SW.WSOL && !list.some((x) => x.mint === extra.mint)) list.push({ id: 'spl:' + extra.mint, sym: extra.sym, mint: extra.mint, decimals: extra.decimals, unknown: !extra.verified, px: extra.price });
    if (extra) for (const x of list) if (x.mint === extra.mint && x.px == null && !x.cg) x.px = extra.price; // market price for tokens without a price feed
    return list.map((x) => ({ ...x, chain, balance: bal(x.id) }));
  }
  const list = [{ id: chain, sym: NATIVE[chain].sym, addr: SW.ETH_NATIVE, decimals: 18, cg: NATIVE[chain].cg, native: true }];
  for (const t of ercOf(n, chain)) list.push({ id: tokId({ ...t, chain }), sym: t.sym, addr: E.checksum(t.addr), decimals: t.decimals, cg: t.cg, unknown: !t.cg });
  return list.map((x) => ({ ...x, chain, balance: bal(x.id) }));
}
// The fee wallet's token account for a mint, if it exists and can receive; else null (no fee on this swap).
async function solFeeAccount(mint) {
  if (!FEE.bps || !FEE.sol) return null;
  const cands = [S.PROGRAM.token, S.PROGRAM.token2022].map((prog) => ({ prog, addr: S.ataOf(FEE.sol, mint, prog) }));
  const infos = await R.sol().multi(cands.map((c) => c.addr));
  for (let i = 0; i < cands.length; i++) {
    const a = infos[i], d = a?.data;
    if (!a || a.owner !== cands[i].prog || !d || d.length < 165) continue;
    if (base58.encode(d.slice(0, 32)) !== mint || base58.encode(d.slice(32, 64)) !== FEE.sol || d[108] !== 1) continue; // 1 = initialized, not frozen
    return cands[i].addr;
  }
  return null;
}
const evmFee = () => (FEE.bps && /^0x[0-9a-fA-F]{40}$/.test(FEE.evm) ? { bps: FEE.bps, receiver: E.checksum(FEE.evm) } : null);

async function planSwap(from, to, amount) {
  const checks = [], slip = settings.slip; let block = '';
  if (isMain()) await freshPrices();
  const usdIn = from.cg && pxNow()?.[from.cg] != null ? (Number(amount) / 10 ** from.decimals) * pxNow()[from.cg] : from.px != null ? (Number(amount) / 10 ** from.decimals) * from.px : null;
  if (to.unknown) checks.push([false, 'buying an unknown token · check the address']);
  let p;
  if (from.chain === 'sol') {
    const jup = SW.jupiter(settings.jupKey);
    let feeAcct = await solFeeAccount(to.mint).catch(() => null);
    let q = await jup.quote({ inputMint: from.mint, outputMint: to.mint, amount, slippageBps: slip, feeBps: feeAcct ? FEE.bps : 0 });
    let tx = await jup.transaction(q, W.sol, feeAcct), t = S.parseTx(tx);
    if (feeAcct && !t.keys.includes(feeAcct)) { // can't see where the fee goes: swap without it
      feeAcct = null; q = await jup.quote({ inputMint: from.mint, outputMint: to.mint, amount, slippageBps: slip });
      tx = await jup.transaction(q, W.sol); t = S.parseTx(tx);
    }
    const ins = S.inspectTx(t, W.sol);
    if (q.feeBps) checks.push([true, `void fee ${feePct(q.feeBps)} · ${fmtA(to, q.feeAmount)} ${to.sym}`]);
    const allowed = new Set([S.PROGRAM.budget, S.PROGRAM.ata, S.PROGRAM.system, S.PROGRAM.token, S.PROGRAM.token2022, SW.JUP_PROGRAM]);
    if (t.ixs.some((i) => !allowed.has(i.program)) || !t.ixs.some((i) => i.program === SW.JUP_PROGRAM) || ins.block.length || t.keys[0] !== W.sol) {
      block = 'UNEXPECTED TRANSACTION'; checks.push([false, 'the swap service sent something other than a jupiter swap']);
    } else checks.push([true, 'jupiter program only']);
    const pv = await solPreview([tx]);
    if (pv.takeover.length) { block ||= 'UNEXPECTED TRANSACTION'; checks.push([false, 'the swap would hand over ' + pv.takeover.join(' and ')]); }
    if (pv.errs.length) { block ||= 'SIMULATION FAILED'; checks.push([false, 'simulation: ' + pv.errs[0]]); }
    else checks.push([true, `simulated · ${pv.units} compute units`]);
    p = { chain: 'sol', q, tx, rows: pv.rows };
  } else {
    const c = from.chain, nc = N()[c], sym = NATIVE[c].sym;
    if (!nc.kyber) throw new Error('swaps run on mainnet');
    const k = SW.kyber(undefined, nc.kyber), r = R.evm(c);
    if ((await r.chainId()) !== nc.chainId) throw new Error(`node is not ${nc.name}`);
    const q = await k.quote({ tokenIn: from.addr, tokenOut: to.addr, amount, fee: evmFee() });
    if (q.feeBps) checks.push([true, `void fee ${feePct(q.feeBps)} · ${fmtA(from, q.feeAmount)} ${from.sym}`]);
    const b = await k.transaction(q, W.eth, slip);
    if (b.to.toLowerCase() !== SW.KYBER_ROUTER.toLowerCase()) { block = 'UNKNOWN ROUTER'; checks.push([false, 'the swap router is not kyberswap\'s']); }
    else checks.push([true, 'kyberswap router ' + short(b.to)]);
    if (b.value !== (from.native ? amount : 0n)) { block ||= 'AMOUNT MISMATCH'; checks.push([false, 'the swap would take a different amount']); }
    const [f, bal] = await Promise.all([r.fees(), r.balance(W.eth)]);
    const approvals = [];
    let approveGas = 0n;
    if (!from.native) {
      const allow = await r.allowance(from.addr, W.eth, b.to);
      if (allow < amount) {
        if (allow > 0n && from.sym === 'USDT') approvals.push(0n); // USDT needs a reset to 0 first
        approvals.push(amount);
        approveGas = ((await r.estimateGas({ from: W.eth, to: from.addr, data: E.erc20.approve(b.to, amount) }).catch(() => 60000n)) * 13n) / 10n;
        checks.push([true, `approves exactly ${fmtA(from, amount)} ${from.sym}, not unlimited`]);
      }
    }
    let gas = 0n;
    if (!approvals.length) {
      try { gas = ((await r.estimateGas({ from: W.eth, to: b.to, value: b.value, data: b.data })) * 12n) / 10n; checks.push([true, 'simulated ok']); }
      catch (e) { block ||= 'SIMULATION FAILED'; checks.push([false, 'simulation: ' + e.message.slice(0, 80)]); }
    } else { gas = ((b.gas > 0n ? b.gas : 250000n) * 13n) / 10n; checks.push([false, 'swap is simulated by kyberswap only, until the approval lands']); }
    const l1 = nc.opStack ? (await r.l1FeeBound(160 + (b.data.length - 2) / 2).catch(() => 0n)) * BigInt(2 + approvals.length * 2) : 0n;
    const fee = (gas + approveGas * BigInt(approvals.length)) * f.maxFeePerGas + l1;
    if (b.value + fee > bal) block ||= 'NOT ENOUGH ' + sym;
    checks.push([true, `${nc.name} · max fee ${fmtC(c, fee, 6)} ${sym}`]);
    p = { chain: c, q: { ...q, outAmount: b.outAmount, minOut: (b.outAmount * BigInt(10000 - slip)) / 10000n }, b, gas, f, approvals, approveGas };
  }
  if (p.q.impact > 15) { block ||= 'PRICE IMPACT TOO HIGH'; checks.push([false, `price impact ${p.q.impact.toFixed(1)}%`]); }
  else if (p.q.impact > 3) checks.push([false, `price impact ${p.q.impact.toFixed(1)}%`]);
  if (from.cg) block ||= limitCheck(checks, usdIn, false);
  else checks.push([false, 'selling a token with no price · limit not checked']);
  return { ...p, from, to, amount, usdIn, checks, block, at: Date.now() };
}
async function doSwap(p) {
  p.sent ||= {};
  if (p.chain === 'sol') return solOnce(p.sent, 'tx', async () => { const { tx, signature } = S.signWireTx(p.tx, W.solPriv); return { tx, id: base58.encode(signature) }; });
  const r = R.evm(p.chain), cid = N()[p.chain].chainId;
  if ((await r.chainId()) !== cid) throw new Error(`node is not ${N()[p.chain].name}`);
  p.nonce ??= await r.nonce(W.eth, 'pending'); // fixed for this review: retries reuse the same nonces
  let nonce = p.nonce;
  for (const [i, amt] of p.approvals.entries()) {
    const n = nonce++;
    await evmOnce(p.sent, 'approve' + i, r, async () => { const s = E.signTransfer(ethKey(), { chainId: cid, nonce: n, ...p.f, gas: p.approveGas, to: p.from.addr, value: 0n, data: E.erc20.approve(p.b.to, amt) }); return { raw: s.raw, id: s.hash }; });
  }
  const n = nonce;
  return evmOnce(p.sent, 'swap', r, async () => { const s = E.signTransfer(ethKey(), { chainId: cid, nonce: n, ...p.f, gas: p.gas, to: p.b.to, value: p.b.value, data: p.b.data }); return { raw: s.raw, id: s.hash }; });
}

// ---------- NFTs ----------
async function loadNfts(force) {
  if (!force && NFTS.net === net() && Date.now() - NFTS.at < 60000) return NFTS;
  const n = net(); let list = [], err = '';
  try { list = await NFT.solNfts(R.sol(), W.sol); } catch (e) { err = 'solana: ' + e.message; }
  list = list.concat((settings.nfts?.[n] || []).filter((x) => x.owner?.toLowerCase() === W.eth.toLowerCase()));
  if (net() === n) NFTS = { at: Date.now(), net: n, list, err };
  return NFTS;
}
const nftPic = (x) => (settings.nftImages ? x.image || NFT_META.get(x.uri)?.image || '' : '');
const nftName = (x) => (NFT_META.get(x.uri)?.name || x.name || '').slice(0, 40);

Object.assign(SCREENS, {
  async approve() {
    render(`<div class="scr c"><div class="grow"></div>${hole('scan', 150)}<p class="sm mut" style="margin-top:20px">CHECKING</p><div class="grow"></div></div>`);
    const q = REQ_Q || (REQ_Q = await session.get('req:' + REQ));
    if (!q) return render(`<div class="scr c"><div class="grow"></div>${hole('dormant', 140)}<h1 style="margin-top:20px"><b>&gt;</b> request expired</h1><div class="grow"></div><button type="button" class="btn" data-act="x">[ CLOSE ]</button></div>`, { x: () => window.close() });
    if (q.net && q.net !== net()) return approveView(q, { title: 'WRONG NETWORK', mode: 'glitch', head: 'network changed', checks: [[false, `the site asked on ${NETS[q.net].label.toLowerCase()} · void is now on ${N().label.toLowerCase()}`]], block: 'ASK AGAIN FROM THE SITE', approve() {} });
    try { approveView(q, await APPROVE[q.kind](q)); }
    catch (e) { approveView(q, { title: 'ERROR', mode: 'glitch', head: 'couldn\'t check this', checks: [[false, String(e.message || e).slice(0, 120)]], block: 'CAN\'T CHECK', approve() {} }); }
  },

  swap(a) {
    if (!isMain()) {
      return render(`<div class="scr">
        <div class="top"><span class="mini">SWAP</span>${hole('idle', 28)}</div>
        <div style="margin-top:24px">${hole('orbit', 120)}</div>
        <h1 style="margin-top:18px"><b>&gt;</b> swaps run on mainnet</h1>
        <p class="mut" style="margin:10px 0 0">devnet and sepolia have no real markets. switch to mainnet to swap; your send limit applies to swaps too.</p>
        <button type="button" class="lnk xs" data-go="xchain" style="margin-top:12px;text-align:left">[ why no swaps between chains? ]</button>
        <div class="grow"></div>
        <button type="button" class="btn" data-go="net">[ NETWORK SETTINGS ]</button>
      </div>${nav('swap')}`);
    }
    const st = { chain: 'sol', from: 'sol', to: null, amt: '', ...(a && typeof a === 'object' ? a : {}) };
    if (!swapChains().includes(st.chain)) st.chain = 'sol';
    const list = swapList(st.chain, st.extra);
    if (!list.some((x) => x.id === st.from)) st.from = list[0].id;
    if (list.length < 2) return SCREENS.market({});
    if (!st.to || st.to === st.from || !list.some((x) => x.id === st.to)) st.to = (list.find((x) => x.id !== st.from && x.sym === 'USDC') || list.find((x) => x.id !== st.from)).id;
    const from = list.find((x) => x.id === st.from);
    const opt = (sel) => list.map((x) => `<option value="${esc(x.id)}" ${x.id === sel ? 'selected' : ''}>${esc(x.sym)}${x.unknown ? ' · unknown' : ''}${x.balance > 0n ? ' · ' + fmtA(x, x.balance) : ''}</option>`).join('');
    render(`<form class="scr" data-form="swap" autocomplete="off">
      <div class="top"><span class="mini">SWAP</span><button type="button" class="lnk xs" data-go="market">[ market ]</button><button type="button" class="lnk xs" data-go="swapcfg">[ slippage ${settings.slip / 100}% ]</button></div>
      ${chainBar('swap', swapChains().map((k) => [k, k === 'sol' ? 'SOLANA' : N()[k].name.replace(/ (sepolia|testnet|chain)$/, '').toUpperCase(), '']), st.chain)}
      <button type="button" class="lnk xs" data-go="xchain" style="align-self:flex-end;margin-top:4px">[ why not between chains? ]</button>
      <label class="f" for="sf" style="display:flex;justify-content:space-between"><span>FROM</span><button type="button" class="lnk" data-act="max">bal ${fmtA(from, from.balance)} [ max ]</button></label>
      <select class="in" id="sf">${opt(st.from)}</select>
      <input class="in" id="amt" inputmode="decimal" placeholder="0.0" value="${esc(st.amt)}" style="margin-top:8px" autofocus>
      ${quickHtml(from)}
      <div class="xs mut" id="usdv" style="margin-top:6px;min-height:16px"></div>
      <label class="f" for="stt">TO</label>
      <select class="in" id="stt">${opt(st.to)}</select>
      ${err()}
      <div class="grow"></div>
      <p class="xs mut" style="margin:0 0 8px">${st.chain === 'sol' ? 'jupiter' : 'kyberswap'} · ${limitTxt()}</p>
      <button class="btn">[ GET QUOTE ]</button>
    </form>${nav('swap')}`, {
      chain(b) { go('swap', { chain: b.dataset.c }); },
      quick(b) { $('#amt').value = fmtA(from, quickUnits(from, +b.dataset.v), from.decimals); showUsd(); },
      max() {
        const keep = from.id === 'sol' ? GAS_KEEP.sol : from.native ? GAS_KEEP[from.chain] : 0n; // leave gas money
        $('#amt').value = fmtA(from, from.balance > keep ? from.balance - keep : 0n, from.decimals); showUsd();
      },
      async submit() {
        setErr('');
        const amount = C.parseUnits($('#amt').value, from.decimals), to = list.find((x) => x.id === $('#stt').value);
        if (!amount || amount <= 0n) return bad('enter an amount');
        if (B.at == null) return bad('balances still loading');
        if (amount > from.balance) return bad('more than your balance');
        if (to.id === from.id) return bad('pick two different tokens');
        setHole('scan');
        try { go('swapReview', await planSwap(from, to, amount)); } catch (e) { bad(e.message.slice(0, 140)); }
      },
    });
    function bad(m) { setHole('glitch'); setErr(m); }
    function showUsd() { const v = C.parseUnits($('#amt').value, from.decimals); const p = from.cg && pxNow()?.[from.cg]; $('#usdv').textContent = v && p != null ? '≈ ' + usd((Number(v) / 10 ** from.decimals) * p) : ''; }
    $('#sf').addEventListener('change', (e) => go('swap', { ...st, from: e.target.value, amt: $('#amt').value }));
    $('#stt').addEventListener('change', (e) => { st.to = e.target.value; });
    $('#amt').addEventListener('input', showUsd);
    if (B.at == null && !B.loading) refresh().then(() => { if (screen === 'swap') go('swap', { ...st, to: $('#stt')?.value || st.to, amt: $('#amt')?.value || '' }); });
  },

  // ---- market: search any Solana token, see price, 24h move and safety facts ----
  async market(a = {}) {
    const st = { q: '', kind: 'toporganicscore', ...(a && typeof a === 'object' ? a : {}) };
    const key = st.q ? 'q:' + st.q.toLowerCase() : st.kind;
    const paint = (body) => render(`<form class="scr" data-form="mkt" autocomplete="off" style="padding-bottom:10px">
      <div class="top"><span class="mini">TRADE</span><button type="button" class="lnk xs" data-act="swap">[ swap ]</button></div>
      <input class="in" id="q" placeholder="search name, ticker or address" value="${esc(st.q)}" spellcheck="false" style="margin-top:10px">
      ${st.q ? '' : `<div class="seg" style="margin-top:8px">${[['toporganicscore', 'TOP'], ['toptrending', 'TRENDING'], ['toptraded', 'MOST TRADED']].map(([k, l]) => `<button type="button" data-act="kind" data-k="${k}" class="${st.kind === k ? 'on' : ''}">${l}</button>`).join('')}</div>`}
      <div class="list" style="margin-top:6px">${body}</div>
      <div class="grow"></div>
      <p class="xs mut" style="margin:8px 0 0">prices from jupiter · solana tokens · ${isMain() ? 'tap one to buy or sell' : 'buying runs on mainnet'}</p>
    </form>${nav('market')}`, {
      submit() { const q = $('#q').value.trim(); go('market', { ...st, q }); },
      kind(b) { go('market', { kind: b.dataset.k }); },
      swap() { go('swap'); },
      open(b) { go('tok', MK.list[+b.dataset.i]); },
    });
    if (MK.key === key && Date.now() - MK.at < 60000) return paint(mktRows(MK.list));
    paint('<p class="xs mut" style="text-align:center;margin:24px 0">loading…</p>');
    try {
      const api = SW.jupTokens();
      const list = st.q ? await api.search(st.q) : await api.top(st.kind, 25);
      MK = { key, at: Date.now(), list: list.filter((x) => x.mint !== SW.WSOL || !st.q).slice(0, 25) };
      if (screen === 'market') paint(mktRows(MK.list));
    } catch (e) {
      if (screen === 'market') paint(`<p class="xs red" style="text-align:center;margin:24px 0">! market unreachable: ${esc(e.message.slice(0, 60))}</p>`);
    }
  },

  // ---- one coin you hold: value, where you entered, chart, and SELL / BUY / SEND / RECEIVE ----
  coin(id) {
    const a = assetById(id);
    if (!a) return go('home');
    const px = a.cg ? pxNow()?.[a.cg] : null, bal = a.balance ?? 0n, coins = Number(bal) / 10 ** a.decimals;
    const e = EN.entryOf(book()[a.id]), pl = EN.pnl(e, px, coins);
    const chartMint = isMain() && a.chain === 'sol' ? (a.id === 'sol' ? SW.WSOL : a.mint) : null;
    const trades = book()[a.id]?.trades || [];
    const canTrade = isMain() && a.chain !== 'btc' && (a.chain === 'sol' || swapChains().includes(a.chain));
    const recv = a.chain === 'sol' ? 'sol' : a.chain === 'btc' ? 'btc' : 'eth:' + a.chain;
    const where = a.chain === 'sol' ? 'solana' : a.chain === 'btc' ? 'bitcoin' : N()[a.chain].name.toLowerCase();
    const findable = isMain() && a.kind === 'spl' && !!a.account && !isBase(a);
    const pos = isBase(a) ? '' : e ? `<div class="pos">
        <div class="li"><span class="k">entry</span><span class="v">avg price you paid</span><b>${pxTxt(e.px)}</b></div>
        <div class="li"><span class="k">now</span><span class="v">${px != null ? '' : 'no price yet'}</span><b>${pxTxt(px)}</b></div>
        <div class="li"><span class="k">${pl && pl.usd < 0 ? 'loss' : 'profit'}</span><span class="v">on ${fmtA(a, BigInt(Math.round(pl ? pl.coins * 10 ** a.decimals : 0)))} ${esc(a.sym)}</span><b class="${pl && pl.usd < 0 ? 'red' : ''}">${pl ? (pl.usd < 0 ? '−' : '+') + usd(Math.abs(pl.usd)) + ' · ' + pctTxt(pl.pct) : '—'}</b></div>
        <p class="xs mut" style="margin:6px 0 0">from ${trades.filter((x) => x.side === 'buy').length || 'your'} buy${trades.filter((x) => x.side === 'buy').length === 1 ? '' : 's'} · network fees not counted</p></div>`
      : `<div class="pos"><p class="xs mut" style="margin:0" id="posmsg">${findable && !scanned.has(a.id) ? 'finding where you entered…' : findable && !book()[a.id] ? "couldn't read this coin's history right now · try again later" : 'no buy of this coin found, so no entry price yet (coins sent to you have none)'}</p></div>`;
    render(`<div class="scr">
      ${top('home', esc(a.sym.toUpperCase()), 0)}
      <div class="coinhead">${coin(a, 48)}<div><div class="cbal">${fmtA(a, bal)} <span class="mut">${esc(a.sym)}</span></div>
        <div class="xs mut">${px != null ? '≈ ' + usd(coins * px) + ' · ' + pxTxt(px) + ' each' : 'no price yet'} · ${esc(where)}</div></div></div>
      ${pos}
      ${chartMint ? `<div class="chartbox">
        <div class="crow"><div class="seg ctf">${Object.keys(CH.TF).map((k) => `<button type="button" data-act="tf" data-tf="${k}" class="${chartPref().tf === k ? 'on' : ''}">${k}</button>`).join('')}</div>
        <button type="button" class="lnk xs" data-act="cmode" id="cmode">[ ${chartPref().mode === 'line' ? 'LINE' : 'CANDLES'} ]</button></div>
        <div class="cread xs mut" id="cread">&nbsp;</div>
        <div class="cwrap" id="chart"><p class="xs mut">loading chart…</p></div>
      </div>` : ''}
      <div class="grow"></div>
      <div class="row2" style="margin-top:12px"><button type="button" class="btn hot" data-act="sell" ${canTrade && bal > 0n ? '' : 'disabled'}>[ SELL ]</button><button type="button" class="btn" data-act="buy" ${canTrade ? '' : 'disabled'}>[ BUY ]</button></div>
      <div class="row2" style="margin-top:8px"><button type="button" class="btn" data-go="send" data-arg="${esc(a.id)}">[ SEND ]</button><button type="button" class="btn" data-go="receive" data-arg="${esc(recv)}">[ RECEIVE ]</button></div>
      ${canTrade ? '' : `<p class="xs mut" style="margin:8px 0 0;text-align:center">${!isMain() ? 'selling and buying run on mainnet' : a.chain === 'btc' ? "bitcoin can't be swapped inside void" : 'no swaps on this network yet'}</p>`}
    </div>`, {
      sell() { go('sell', a.id); },
      buy() {
        const pay = a.chain === 'sol' ? (a.id === 'sol' ? swapList('sol').find((x) => x.sym === 'USDC')?.id : 'sol') : a.id === a.chain ? swapList(a.chain).find((x) => x.sym === 'USDC')?.id : a.chain;
        go('swap', { chain: a.chain, from: pay, to: a.id });
      },
      async tf(b) { settings.chart = { ...chartPref(), tf: b.dataset.tf }; await local.set('settings', settings); document.querySelectorAll('.ctf button').forEach((x) => x.classList.toggle('on', x === b)); drawChart(chartMint, mine()); },
      async cmode() { settings.chart = { ...chartPref(), mode: chartPref().mode === 'line' ? 'candle' : 'line' }; await local.set('settings', settings); $('#cmode').textContent = `[ ${chartPref().mode === 'line' ? 'LINE' : 'CANDLES'} ]`; drawChart(chartMint, mine()); },
    });
    function mine() { const x = EN.entryOf(book()[a.id]); return { entry: x?.px || 0, trades: book()[a.id]?.trades || [] }; }
    if (chartMint) drawChart(chartMint, mine());
    // redraw once when the lookup finishes (scanEntry marks the coin as looked at, so this can't repeat)
    if (findable && !scanned.has(a.id)) scanEntry(a).then((found) => { if (found !== null && scanned.has(a.id) && screen === 'coin' && arg === a.id) { lastScreen = screen; go('coin', a.id); } });
  },

  // ---- sell a coin you hold for SOL / USDC (or the chain's own coin): pick how much, see what you get, review ----
  sell(arg) {
    const st = typeof arg === 'object' && arg ? arg : { id: arg };
    const a = assetById(st.id);
    if (!a || !isMain()) return go('coin', st.id);
    const list = swapList(a.chain), from = list.find((x) => x.id === a.id);
    if (!from) return go('coin', a.id);
    const usdc = list.find((x) => x.sym === 'USDC' && !x.unknown), own = list.find((x) => x.id === (a.chain === 'sol' ? 'sol' : a.chain));
    const outs = [own, usdc].filter((x) => x && x.id !== from.id);
    const to = outs.find((x) => x.id === st.to) || outs[0];
    if (!to) return go('coin', a.id);
    const keep = from.id === 'sol' ? GAS_KEEP.sol : from.native ? GAS_KEEP[from.chain] : 0n, most = from.balance > keep ? from.balance - keep : 0n;
    const pxF = from.cg ? pxNow()?.[from.cg] : from.px, pxT = to.cg ? pxNow()?.[to.cg] : null;
    render(`<form class="scr" data-form="sell" autocomplete="off">
      ${top('coin', 'SELL ' + esc(from.sym.toUpperCase()), 0, a.id)}
      <div class="coinhead">${coin(a, 40)}<div><div class="xs mut">you have</div><div>${fmtA(from, from.balance)} ${esc(from.sym)}${pxF != null ? ` <span class="xs mut">≈ ${usd((Number(from.balance) / 10 ** from.decimals) * pxF)}</span>` : ''}</div></div></div>
      <label class="f">HOW MUCH</label>
      <div class="seg pcts">${[25, 50, 75, 100].map((v) => `<button type="button" data-act="pct" data-v="${v}">${v === 100 ? 'ALL' : v + '%'}</button>`).join('')}</div>
      <input class="in" id="amt" inputmode="decimal" placeholder="0.0" value="${esc(st.amt || '')}" style="margin-top:8px">
      <label class="f">GET</label>
      <div class="seg gets">${outs.map((x) => `<button type="button" data-act="get" data-id="${esc(x.id)}" class="${x.id === to.id ? 'on' : ''}">${coin(x, 16)} ${esc(x.sym)}</button>`).join('')}</div>
      <div class="sest" id="sest">&nbsp;</div>
      ${err()}
      <div class="grow"></div>
      <p class="xs mut" style="margin:0 0 8px">the exact amount is quoted on the next screen${(a.chain === 'sol' ? FEE.sol : FEE.evm) && FEE.bps ? ' · void fee ' + feePct() : ''} · ${limitTxt()}</p>
      <button class="btn hot">[ REVIEW SALE ]</button>
    </form>`, {
      pct(b) { const v = +b.dataset.v; $('#amt').value = fmtA(from, v === 100 ? most : (from.balance * BigInt(v)) / 100n, from.decimals); document.querySelectorAll('.pcts button').forEach((x) => x.classList.toggle('on', x === b)); est(); },
      get(b) { go('sell', { id: a.id, to: b.dataset.id, amt: $('#amt').value }); },
      async submit() {
        setErr('');
        const amount = C.parseUnits($('#amt').value, from.decimals);
        if (!amount || amount <= 0n) return bad('pick how much to sell');
        if (amount > from.balance) return bad('more than you have');
        if (B.at == null) return bad('balances still loading');
        setHole('scan');
        try { go('swapReview', { ...(await planSwap(from, to, amount)), sell: true }); } catch (e) { bad(e.message.slice(0, 140)); }
      },
    });
    function bad(m) { setHole('glitch'); setErr(m); }
    function est() {
      const v = C.parseUnits($('#amt').value, from.decimals), u = v && pxF != null ? (Number(v) / 10 ** from.decimals) * pxF : null;
      $('#sest').innerHTML = u == null ? '&nbsp;' : `≈ ${usd(u)} <span class="mut">→</span> about ${pxT ? (u / pxT).toLocaleString('en-US', { maximumFractionDigits: to.decimals > 6 ? 5 : 2 }) : '?'} ${esc(to.sym)}`;
    }
    $('#amt').addEventListener('input', () => { document.querySelectorAll('.pcts button').forEach((x) => x.classList.remove('on')); est(); });
    est();
  },

  tok(t) {
    if (!t?.mint) return go('market');
    const held = B.assets.find((x) => x.mint === t.mint || (t.mint === SW.WSOL && x.id === 'sol'));
    const cells = [['5m', t.ch.m5], ['1h', t.ch.h1], ['6h', t.ch.h6], ['24h', t.ch.h24]];
    const big = (v) => (v == null ? '—' : v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'b' : v >= 1e6 ? '$' + (v / 1e6).toFixed(2) + 'm' : v >= 1e3 ? '$' + (v / 1e3).toFixed(1) + 'k' : '$' + v.toFixed(0));
    const extra = { mint: t.mint, sym: t.sym, decimals: t.decimals, verified: t.verified, price: t.price, icon: t.icon };
    render(`<div class="scr">
      ${top('market', esc(t.sym.toUpperCase()), 0)}
      <div style="text-align:center;margin-top:10px">${coin(t, 44)}<div class="xs mut" style="margin-top:6px">${esc(t.name)}${t.verified ? '' : ' · <span class="red">unverified</span>'}</div>
      <div style="font-size:26px;font-weight:500;margin-top:4px">${pxTxt(t.price)}</div></div>
      <div class="chartbox">
        <div class="crow"><div class="seg ctf">${Object.keys(CH.TF).map((k) => `<button type="button" data-act="tf" data-tf="${k}" class="${chartPref().tf === k ? 'on' : ''}">${k}</button>`).join('')}</div>
        <button type="button" class="lnk xs" data-act="cmode" id="cmode">[ ${chartPref().mode === 'line' ? 'LINE' : 'CANDLES'} ]</button></div>
        <div class="cread xs mut" id="cread">&nbsp;</div>
        <div class="cwrap" id="chart"><p class="xs mut">loading chart…</p></div>
      </div>
      <div class="chg">${cells.map(([k, v]) => `<div><span class="xs mut">${k}</span><b class="${v != null && v < 0 ? 'red' : ''}">${pctTxt(v)}</b></div>`).join('')}</div>
      <div class="list" style="margin-top:8px">
        <div class="li"><span class="k">mcap</span><span class="v" style="flex:1;text-align:right">${big(t.mcap)}</span></div>
        <div class="li"><span class="k">liquidity</span><span class="v" style="flex:1;text-align:right">${big(t.liq)}</span></div>
        <div class="li"><span class="k">24h vol</span><span class="v" style="flex:1;text-align:right">${big(t.vol24)}</span></div>
        <div class="li"><span class="k">holders</span><span class="v" style="flex:1;text-align:right">${t.holders != null ? t.holders.toLocaleString('en-US') : '—'}</span></div>
        <div class="li"><span class="k">mint</span><button type="button" class="lnk v" data-act="copy" style="flex:1;text-align:right">${short(t.mint)} [copy]</button></div>
      </div>
      ${checksHtml(SW.tokenFlags(t))}
      <div class="grow"></div>
      ${isMain() ? `<div class="row2" style="margin-top:12px"><button type="button" class="btn hot" data-act="buy">[ BUY ]</button><button type="button" class="btn" data-act="sell" ${held?.balance > 0n ? '' : 'disabled'}>[ SELL ]</button></div>`
        : '<button type="button" class="btn" data-go="net" style="margin-top:12px">[ TRADING RUNS ON MAINNET ]</button>'}
    </div>`, {
      async copy() { await navigator.clipboard.writeText(t.mint); toast('mint copied'); },
      async tf(b) { settings.chart = { ...chartPref(), tf: b.dataset.tf }; await local.set('settings', settings); document.querySelectorAll('.ctf button').forEach((x) => x.classList.toggle('on', x === b)); drawChart(t.mint); },
      async cmode() { settings.chart = { ...chartPref(), mode: chartPref().mode === 'line' ? 'candle' : 'line' }; await local.set('settings', settings); $('#cmode').textContent = `[ ${chartPref().mode === 'line' ? 'LINE' : 'CANDLES'} ]`; drawChart(t.mint); },
      buy() { go('swap', t.mint === SW.WSOL ? { chain: 'sol', from: (B.assets.find((x) => x.sym === 'USDC' && x.chain === 'sol') || {}).id || 'sol', to: 'sol' } : { chain: 'sol', from: 'sol', to: 'spl:' + t.mint, extra }); },
      sell() { go('swap', t.mint === SW.WSOL ? { chain: 'sol', from: 'sol' } : { chain: 'sol', from: 'spl:' + t.mint, to: 'sol', extra }); },
    });
    drawChart(t.mint);
  },

  swapReview(p) {
    render(`<div class="scr">
      ${p.sell ? top('sell', 'SELL · REVIEW', 0, p.from.id) : top('swap', 'SWAP · REVIEW', 0)}
      <div style="margin-top:2px">${hole(p.block ? 'quake' : 'lens', 92)}</div>
      <div style="text-align:center"><div class="xs mut">${fmtA(p.from, p.amount)} ${esc(p.from.sym)}${p.usdIn != null ? ' · ≈ ' + usd(p.usdIn) : ''}</div>
      <div style="font-size:22px;font-weight:500;margin-top:4px">≈ ${fmtA(p.to, p.q.outAmount)} ${esc(p.to.sym)}</div>
      <div class="xs mut" style="margin-top:2px">min ${fmtA(p.to, p.q.minOut)} · ${esc(p.q.route.slice(0, 34))}</div></div>
      ${p.rows ? deltaHtml(p.rows) : ''}
      ${checksHtml(p.checks)}
      ${err()}
      <div class="grow"></div>
      ${p.block ? `<button type="button" class="btn" disabled>[ ${esc(p.block)} ]</button>` : holdBtn('swap', p.sell ? 'HOLD TO SELL · REAL' : 'HOLD TO SWAP · REAL')}
    </div>`, {
      async swap() {
        if (Date.now() - p.at > 45000 && !p.sent) { // never re-quote once something was signed
          setHole('scan'); toast('quote expired · refreshed');
          try { return go('swapReview', { ...(await planSwap(p.from, p.to, p.amount)), sell: p.sell }); } catch (e) { setHole('glitch'); return setErr(e.message.slice(0, 140)); }
        }
        setHole('swallow'); setErr('');
        try {
          const id = await doSwap(p);
          if (p.chain === 'sol' && p.to.mint && p.to.mint !== SW.WSOL) rememberMints([{ mint: p.to.mint, decimals: p.to.decimals, sym: p.to.sym, verified: !p.to.unknown, icon: p.to.icon }]);
          const outPx = p.to.cg && pxNow()?.[p.to.cg], outUsd = outPx != null ? (Number(p.q.outAmount) / 10 ** p.to.decimals) * outPx : p.usdIn;
          bookTrade(p.to, 'buy', p.q.outAmount, p.usdIn, id); bookTrade(p.from, 'sell', p.amount, outUsd, id);
          addLog({ kind: 'swap', chain: p.chain, amount: `${fmtA(p.from, p.amount)} ${p.from.sym} →`, sym: p.to.sym, id });
          B.at = null; go('sent', { chain: p.chain, id });
        } catch (e) { setHole('glitch'); setErr(e.message.slice(0, 140)); }
      },
    });
  },

  swapcfg() {
    render(`<form class="scr" data-form="swapcfg" autocomplete="off">
      ${top('swap', 'SWAP SETTINGS')}
      <label class="f">SLIPPAGE</label><span class="seg" style="display:flex">${SW.SLIPPAGES.map((s) => `<button type="button" data-act="slip" data-s="${s}" class="${settings.slip === s ? 'on' : ''}">${s / 100}%</button>`).join('')}</span>
      <label class="f" for="jk">JUPITER API KEY · OPTIONAL</label><input class="in" id="jk" spellcheck="false" autocomplete="off" placeholder="free at developers.jup.ag" value="${esc(settings.jupKey || '')}">
      <p class="xs mut" style="margin:8px 0 0">without a key, jupiter's free keyless service is used: slower, and it may be switched off. the key is kept on this device.</p>
      ${err()}
      <div class="grow"></div>
      <button class="btn">[ SAVE ]</button>
    </form>`, {
      async slip(b) { settings.slip = +b.dataset.s; await local.set('settings', settings); toast('slippage ' + settings.slip / 100 + '%'); go('swapcfg'); },
      async submit() {
        const k = $('#jk').value.trim();
        if (k && !/^[\w-]{8,128}$/.test(k)) return setErr('that doesn\'t look like an api key');
        settings.jupKey = k; await local.set('settings', settings); toast('saved'); go('swap');
      },
    });
  },

  async nfts() {
    const pics = !!settings.nftImages;
    const draw = (st, loading) => {
      const cards = st.list.map((x, i) => `<button type="button" class="nft" data-go="nft" data-arg="${i}">${nftPic(x) ? `<img alt="" referrerpolicy="no-referrer" src="${esc(nftPic(x))}">` : bhDiv('orbit', 54)}<span>${esc(nftName(x).slice(0, 18))}</span>${x.sendable ? '' : '<i>locked</i>'}</button>`).join('');
      render(`<div class="scr">
        <div class="top"><span class="mini">NFTS <span class="xs mut" style="font-weight:400">${N().label}</span></span><span style="display:flex;gap:12px"><button type="button" class="lnk xs" data-act="pics">[ pics ${pics ? 'off' : 'on'} ]</button><button type="button" class="lnk xs" data-go="addnft">[ + eth ]</button></span></div>
        ${loading ? `<div style="margin-top:40px">${hole('eclipse', 110)}</div>` : st.list.length ? `<div class="nfts">${cards}</div>` : `<div style="margin-top:40px">${hole('dormant', 110)}</div><p class="mut" style="text-align:center;margin:16px 0 0">no nfts here yet.</p>`}
        ${st.err ? `<p class="xs red" style="margin:10px 0 0">${esc(st.err.slice(0, 90))}</p>` : ''}
        <p class="xs mut" style="margin:auto 0 0">${pics ? 'pictures load from each nft\'s own server, which sees your ip.' : 'pictures off · no requests to nft servers.'}</p>
      </div>${nav('nfts')}`, {
        async pics() { settings.nftImages = !pics; await local.set('settings', settings); go('nfts'); },
      });
    };
    draw(NFTS.net === net() && NFTS.at ? NFTS : { list: [] }, !(NFTS.net === net() && NFTS.at));
    const st = await loadNfts(); if (screen !== 'nfts') return;
    draw(st);
    if (pics) {
      for (const x of st.list) {
        if (x.image || !x.uri || NFT_META.has(x.uri)) continue;
        try { NFT_META.set(x.uri, await NFT.nftMeta(x.uri)); } catch { NFT_META.set(x.uri, {}); }
        if (screen === 'nfts') draw(st);
      }
    }
  },

  nft(i) {
    const x = NFTS.list[+i]; if (!x) return go('nfts');
    const img = nftPic(x), name = nftName(x);
    render(`<form class="scr" data-form="nftsend" autocomplete="off">
      ${top('nfts', 'NFT · ' + N().label, 0)}
      <div class="nftbig">${img ? `<img alt="" referrerpolicy="no-referrer" src="${esc(img)}">` : bhDiv('orbit', 110)}</div>
      <div style="text-align:center;margin-top:8px"><div style="font-size:16px">${esc(name)}</div><div class="xs mut">${esc(x.chain === 'sol' ? short(x.mint) : short(x.contract) + ' #' + x.tokenId)}${x.collection ? ' · ' + esc(short(x.collection)) : ''}</div></div>
      ${x.sendable ? `<label class="f" for="to">SEND TO</label><input class="in" id="to" spellcheck="false" placeholder="${x.chain === 'sol' ? 'solana address' : '0x…'}">` : `<p class="xs red" style="margin:16px 0 0;text-align:center">${esc(x.why)} nft · sending it isn't supported yet</p>`}
      ${err()}
      <div class="grow"></div>
      ${x.sendable ? '<button class="btn">[ REVIEW ]</button>' : ''}
    </form>`, {
      async submit() {
        const to = $('#to').value.trim();
        if (!(x.chain === 'sol' ? S.validSolAddress(to) : E.validEthAddress(to))) { setHole('glitch'); return setErr('not a valid address'); }
        if (to.toLowerCase() === W[x.chain].toLowerCase()) { setHole('glitch'); return setErr('that\'s you'); }
        const asset = nftAsset(x, name);
        setHole('scan');
        try { const p = await plan(asset, to, 1n, false); p.back = 'nfts'; go('review', p); } catch (e) { setHole('glitch'); setErr(e.message.slice(0, 140)); }
      },
    });
  },

  addnft() {
    render(`<form class="scr" data-form="addnft" autocomplete="off">
      ${top('nfts', 'ADD ETHEREUM NFT')}
      <p class="xs mut" style="margin:12px 0 0">solana nfts show up by themselves. ethereum has no free way to list them, so add an ERC-721 by its contract and id.</p>
      <label class="f" for="ca">CONTRACT</label><input class="in" id="ca" spellcheck="false" placeholder="0x…" autofocus>
      <label class="f" for="tid">TOKEN ID</label><input class="in" id="tid" inputmode="numeric" placeholder="1234">
      ${err()}
      <div class="grow"></div>
      <button class="btn">[ ADD NFT ]</button>
    </form>`, {
      async submit() {
        const ca = $('#ca').value.trim(), id = $('#tid').value.trim();
        if (!E.validEthAddress(ca)) return setErr('not a valid contract address');
        if (!/^\d{1,78}$/.test(id)) return setErr('the token id is a number');
        setHole('scan');
        try {
          const x = await NFT.ethNft(R.eth(), E.checksum(ca), BigInt(id), W.eth);
          settings.nfts ||= { test: [], main: [] };
          settings.nfts[net()] = [...(settings.nfts[net()] || []).filter((y) => y.id !== x.id), { ...x, owner: W.eth }];
          await local.set('settings', settings); NFTS.at = 0; setHole('ripple'); toast('nft added'); go('nfts');
        } catch (e) { setHole('glitch'); setErr(e.message.slice(0, 100)); }
      },
    });
  },

  limitOff() {
    render(`<div class="scr">
      ${top('settings', 'SEND LIMIT')}
      <div style="margin-top:8px">${hole('quake', 110)}</div>
      <h1 style="margin-top:14px"><b>&gt;</b> turn off the send limit</h1>
      <div class="checks" style="margin-top:12px">
        <div class="bad"><b>!</b><span>any amount can leave in one send</span></div>
        <div class="bad"><b>!</b><span>void is not audited yet</span></div>
        <div><b>ok</b><span class="mut">fees don't change: they're per send, not per dollar</span></div>
        <div><b>ok</b><span class="mut">every send is still simulated and shown first</span></div>
        <div><b>ok</b><span class="mut">sends over $1,000 get an extra warning</span></div>
      </div>
      <label class="chk"><input type="checkbox" id="ack">i check every address before i sign.</label>
      ${err()}
      <div class="grow"></div>
      ${holdBtn('off', 'HOLD: TURN OFF LIMIT')}
    </div>`, {
      async off() {
        if (!$('#ack').checked) { setHole('glitch'); return setErr('tick the box first'); }
        settings.limitUsd = 0; await local.set('settings', settings); toast('no send limit'); go('settings');
      },
    });
  },

  async sites() {
    const sites = (await local.get('sites')) || {}, list = Object.entries(sites);
    render(`<div class="scr">
      ${top('settings', 'CONNECTED SITES')}
      <div class="list" style="margin-top:10px">${list.length ? list.map(([o, s]) => `<div class="li"><span style="flex:1">${esc(hostOf(o))}</span><span class="xs mut" style="margin-right:12px">${[s.sol && 'sol', s.eth && 'eth'].filter(Boolean).join(' · ')}</span><button type="button" class="lnk xs red" data-act="rm" data-o="${esc(o)}">[ x ]</button></div>`).join('') : '<p class="mut" style="margin:30px 0;text-align:center">none.</p>'}</div>
      <p class="xs mut" style="margin:12px 0 0">a connected site sees your address and can ask you to sign. it can't sign or move anything by itself.</p>
    </div>`, {
      async rm(b) { delete sites[b.dataset.o]; await local.set('sites', sites); toast('disconnected'); go('sites'); },
    });
  },
});



// ---------- why swaps stay on one chain ----------
Object.assign(SCREENS, {
  xchain() {
    const rows = [
      ['BRIDGES GET HACKED', 'moving value between chains needs a bridge. bridges are the most-robbed thing in crypto: billions taken (ronin, wormhole, nomad, multichain).'],
      ['TWO STEPS, TWO RISKS', 'your coins leave one chain and arrive on another minutes later. if the bridge fails or pauses, they can be stuck halfway.'],
      ['WE CAN\'T CHECK IT', 'void simulates every swap before you sign. a bridge\'s other half runs somewhere void can\'t see, so that check would be blind.'],
      ['DO THIS INSTEAD', 'swap to USDC on one chain, send it to an exchange you trust, withdraw on the other chain. slower, but each step is visible.'],
    ];
    render(`<div class="scr">
      ${top('swap', 'CROSS-CHAIN')}
      <h1 style="margin-top:10px"><b>&gt;</b> swaps stay on one chain</h1>
      <div class="list" style="margin-top:10px">${rows.map(([k, v]) => `<div class="li" style="align-items:flex-start;padding:8px 0;flex-direction:column;gap:2px"><span class="sm red">${k}</span><span class="xs">${v}</span></div>`).join('')}</div>
      <p class="xs mut" style="margin:8px 0 0">sol ⇄ sol tokens and eth ⇄ eth tokens work. if bridges get safer, void will add them with the same checks.</p>
      <div class="grow"></div>
      <button type="button" class="btn" data-go="swap" style="margin-top:12px">[ GOT IT ]</button>
    </div>`);
  },
});
// ---------- the quantum vault (program/src/lib.rs, src/vault.js) ----------
// One vault per wallet. Each action is signed once by key #seq, which names
// key #seq+1. Small amounts leave at once (a daily allowance per asset);
// bigger ones wait out the time lock and can be cancelled meanwhile.
let QVS = null; // last scan: { net, prog, at, address, p, rent, assets, prior, mine }
// the vault program: your own from SET → vault program, else the one built into this release
const qvProgram = () => (settings.vaultProgram?.[net()] || N().sol.vault || '').trim();
const qvMaster = () => W._qv || (W._qv = QV.vaultMaster(W.seed));
const qvSlot = () => net() + ':' + qvProgram();
const qvAddr = () => M().qvAddr?.[qvSlot()] || '';
async function setQvAddr(a) { M().qvAddr ||= {}; if (a) M().qvAddr[qvSlot()] = a; else delete M().qvAddr[qvSlot()]; await saveMeta(); }
const sol9 = (l, f = 4) => C.formatUnits(BigInt(l), 9, f);
const nowS = () => Math.floor(Date.now() / 1000);
const span = (s) => (s <= 0 ? 'ready' : s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h` : `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`);
const delayTxt = (s) => (s % 86400 === 0 ? s / 86400 * 24 + 'h' : span(s));
const door = (state, label = '', w = 312, opts) => vaultDoor(state === 'spin' ? 'sealed' : state, label, w, opts);
// sealed / open / empty / alert / none switch at once; 'unlock' and 'lock'
// play the mechanism; 'spin' dials the combination while work happens.
function setDoor(state, label) {
  const d = $('#vd'); if (!d) return Promise.resolve();
  if (label != null) $('#vdl').textContent = label;
  if (state == null) return Promise.resolve();
  if (state === 'spin') { spinDial(d); return Promise.resolve(); }
  return playDoor(d, state);
}
// tapping the vault shows what it does: the jet fires, then dies down
async function tapDoor() {
  const d = $('#vd'); if (!d || d.classList.contains('moving') || d.classList.contains('working') || /s-(none|alert)/.test(d.className)) return;
  if (/s-(open|empty)/.test(d.className)) return playDoor(d, 'lock');
  await playDoor(d, 'unlock'); await sleep(900);
  if ($('#vd') === d) await playDoor(d, 'lock');
}

// what the vault holds: SOL above its rent, plus every token account it owns
function vaultAssets(p, toks, rent) {
  const n = net();
  return [
    { id: 'sol', sym: 'SOL', mint: QV.SOL_MINT, decimals: 9, cg: 'solana', balance: p.lamports > rent ? p.lamports - rent : 0n, token: null },
    ...toks.map((t) => {
      const k = KNOWN_SPL[n][t.mint];
      return { id: 'spl:' + t.mint, sym: k?.sym || t.mint.slice(0, 4) + '…', mint: t.mint, decimals: t.decimals, cg: k?.cg, balance: t.balance, unknown: !k, token: { account: t.account, program: t.program, mint: t.mint } };
    }),
  ];
}
// a waiting request always carries a source field (all zeros for SOL), so its
// token flag decides; a signed message only has a source when it moves a token
const qvAsset = (st, x) => {
  const tok = typeof x.token === 'boolean' ? x.token : !!(x.src || x.token);
  const acct = x.src || x.token?.account;
  return st.assets.find((a) => (tok ? a.token?.account === acct : a.id === 'sol')) || null;
};

async function qvScan(force) {
  const prog = qvProgram();
  if (!prog) return null;
  if (!force && QVS && QVS.net === net() && QVS.prog === prog && Date.now() - QVS.at < 15000) return QVS;
  const rpc = R.sol();
  const rent = await rpc.call('getMinimumBalanceForRentExemption', [QV.VAULT_LEN]).then(BigInt);
  let address = qvAddr();
  if (!address) { // restored wallet: look for a vault this wallet made or took over
    const found = await QV.findVaults(rpc, prog, W.sol, qvMaster(), 200).catch(() => []);
    if (found.length) { address = found[0].address; await setQvAddr(address); }
  }
  let p = { state: 'none', lamports: 0n }, assets = [], prior = null, mine = false;
  if (address) {
    const [acct] = await rpc.multi([address]);
    p = QV.parseVault(acct, prog);
    if (p.state === 'active') {
      assets = vaultAssets(p, await rpc.tokens(address, splMints()).catch(() => []), rent);
      mine = QV.controls(p, qvMaster());
      if (mine) {
        const local = M().qvPending?.[address];
        prior = local && String(local.seq) === String(p.seq) ? local : await QV.priorMessage(rpc, prog, address, p.vk, p.seq).catch(() => null);
      }
    }
  }
  QVS = { net: net(), prog, at: Date.now(), address, p, rent, assets, prior, mine };
  return QVS;
}

async function confirmSol(sig, secs = 60) {
  const rpc = R.sol();
  for (let i = 0; i < secs / 2; i++) {
    await sleep(2000);
    const s = await rpc.status(sig).catch(() => null);
    if (s?.err) throw new Error('failed on-chain');
    if (s && ['confirmed', 'finalized'].includes(s.confirmationStatus)) return;
  }
  throw new Error('not confirmed yet · check the log');
}
async function simulateOrThrow(tx) {
  const sim = await R.sol().simulate(tx);
  if (sim.err) {
    const code = /custom program error: 0x(\w+)/.exec((sim.logs || []).join(' '))?.[1];
    throw new Error(QV.ERR[code ? parseInt(code, 16) : 0] || 'simulation failed: ' + JSON.stringify(sim.err).slice(0, 80));
  }
  return sim;
}
const sendPlain = async (ixs) => {
  const rpc = R.sol(), t = QV.signAll(S.compileMessage(W.sol, ixs, await rpc.blockhash()), { [W.sol]: W.solPriv });
  await simulateOrThrow(t.tx); await rpc.send(t.tx); await confirmSol(t.signature);
  return t;
};

// The one place key #seq signs. Its message is saved BEFORE it leaves this
// popup, so whatever happens next (failed send, crash, restore elsewhere)
// the key can only ever send that same message again. Main-key transactions
// are never simulated: a simulation would hand the signature to the node.
// The checks the program makes are done here first instead.
async function qvSendMain(m, token = null) {
  const st = QVS, rpc = R.sol();
  if (st.prior && !QV.sameMessage(st.prior, m)) throw new Error('this key already signed something else · finish that first');
  const cuPrice = isMain() && !token ? await rpc.priorityFee().catch(() => 0n) : 0n;
  const base = { payer: W.sol, payerPriv: W.solPriv, program: st.prog, vault: st.address, master: qvMaster(), seq: st.p.seq, blockhash: await rpc.blockhash() };
  const t = m.kind === 'cancel' ? QV.cancelTx({ ...base, slot: m.slot }) : QV.spendTx({ ...base, mode: m.mode, dest: m.dest, amount: BigInt(m.amount), token, cuPrice });
  M().qvPending ||= {}; M().qvPending[st.address] = t.intent; await saveMeta();
  st.prior = t.intent;
  await rpc.send(t.tx);
  await confirmSol(t.signature);
  delete M().qvPending[st.address]; await saveMeta();
  return t;
}

Object.assign(SCREENS, {
  async qvault() {
    const prog = qvProgram();
    const shell = (doorState, label, body, acts = {}, look) => render(`<div class="scr" style="padding-bottom:12px">
      <div class="top"><span class="mini">VAULT <span class="xs ${isMain() ? 'red' : 'mut'}" style="font-weight:400">${N().label}</span></span><button type="button" class="lnk xs" data-act="refresh">[ refresh ]</button></div>
      <div style="margin-top:6px">${door(doorState, label, 264, look)}</div>${body}</div>${nav('qvault')}`, { tapDoor, refresh() { QVS = null; go('qvault'); }, ...acts });
    if (!prog) {
      return shell('none', 'NO PROGRAM', `
        <h1 style="margin-top:16px;text-align:center"><b>&gt;</b> vault isn't live on ${isMain() ? 'mainnet' : 'testnet'} yet</h1>
        <p class="xs mut" style="text-align:center;margin:6px 0 0">it's coming in an update. your coins are safe in the wallet meanwhile.</p>
        <div class="grow"></div><button type="button" class="btn" data-go="qvHow">[ HOW THE VAULT WORKS ]</button>
        <button type="button" class="lnk xs mut" data-go="qvcfg" style="margin:10px auto 0;display:block">[ advanced: use my own vault program ]</button>`);
    }
    if (!QVS || QVS.net !== net() || QVS.prog !== prog) { shell('sealed', 'SCANNING', '<p class="xs mut" style="text-align:center;margin-top:16px">reading your vault…</p>'); setDoor('spin'); }
    let st;
    try { st = await qvScan(); } catch (e) {
      if (screen !== 'qvault') return;
      return shell('alert', 'UNREACHABLE', `<p class="xs red" style="text-align:center;margin-top:14px">! ${esc(e.message.slice(0, 90))}</p><div class="grow"></div><button type="button" class="btn" data-act="refresh">[ RETRY ]</button>`);
    }
    if (screen !== 'qvault') return;
    const { p, prior } = st;
    if (p.state !== 'active') {
      return shell('empty', 'NO VAULT', `
        <p class="xs mut" style="text-align:center;margin:10px 0 0">${p.state === 'foreign' ? '! the saved address is not a vault. ' : ''}coins in the vault sit behind hash-based keys. quantum computers can't reverse them. big withdrawals wait ${delayTxt(QV.DAY)} so a thief can't rush them out.</p>
        <div class="grow"></div>
        <button type="button" class="btn hot" data-go="qvNew">[ CREATE VAULT ]</button>
        <div style="display:flex;justify-content:space-between;margin-top:10px"><button type="button" class="lnk xs" data-go="qvHow">[ how it works ]</button><button type="button" class="lnk xs mut" data-go="qvRecover">[ recover a vault ]</button></div>`);
    }
    if (!st.mine) {
      return shell('alert', 'LOCKED OUT', `
        <h1 style="margin-top:14px;text-align:center"><b>&gt;</b> this phrase no longer controls it</h1>
        <p class="xs mut" style="text-align:center;margin:6px 0 0">someone used your phrase, or the vault moved to another wallet. ${p.hasRecovery ? 'your recovery code can cancel every request and take it back.' : 'it has no recovery code.'}</p>
        <div class="grow"></div>
        ${p.hasRecovery ? '<button type="button" class="btn hot" data-go="qvRecover">[ USE RECOVERY CODE ]</button>' : ''}`);
    }
    const now = nowS();
    const total = st.assets.reduce((s, a) => s + (usdOf(a) || 0), 0);
    const rows = st.assets.filter((a) => a.id === 'sol' || a.balance > 0n).map((a) => {
      const left = QV.instantLeft(p, a.mint, now);
      return `<div class="li"><span class="k" style="font-size:13px">${esc(a.sym)}</span><span class="v xs mut">${left > 0n ? fmtA(a, left) + ' instant' : 'time-locked'}</span><span style="font-size:13px">${hideBal ? '•••' : fmtA(a, a.balance)}</span></div>`;
    }).join('');
    const pend = p.pending.map((x) => {
      const a = qvAsset(st, x), left = x.ready - now;
      return `<div class="li" style="gap:8px"><span class="k xs ${left > 0 ? 'red' : ''}" style="width:auto">${left > 0 ? span(left) : 'READY'}</span><span class="v xs" style="flex:1">${a ? fmtA(a, x.amount) + ' ' + esc(a.sym) : x.amount} → ${esc(short(x.dest))}</span>
        ${left > 0 ? `<button type="button" class="lnk xs red" data-act="cancel" data-slot="${x.slot}" ${prior ? 'disabled' : ''}>[cancel]</button>` : `<button type="button" class="lnk xs" data-act="release" data-slot="${x.slot}" ${prior?.kind === 'cancel' && prior.slot === x.slot ? 'disabled' : ''}>[release]</button>`}</div>`;
    }).join('');
    const priorTxt = prior && (prior.kind === 'cancel' ? 'a cancel' : `${fmtA(qvAsset(st, prior) || { decimals: 9 }, BigInt(prior.amount))} ${esc(qvAsset(st, prior)?.sym || '')} → ${esc(short(prior.dest))}`);
    // the disk is the balance; a waiting withdrawal turns it into a clock
    const waiting = p.pending.filter((x) => x.ready > now).sort((x, y) => x.ready - y.ready)[0];
    const look = { bal: balSize(isMain() && B.px ? total : 0, Number(st.assets[0].balance) / 1e9), lock: waiting && !prior ? (waiting.ready - now) / Math.max(1, p.delay) : undefined };
    shell(prior ? 'alert' : 'sealed', prior ? 'UNFINISHED' : 'SEALED', `
      <button type="button" class="vbal big" data-act="hide" style="display:block;margin:2px auto 0">${hideBal ? '••••' : isMain() && B.px ? usd(total) : sol9(st.assets[0].balance) + ' SOL'}</button>
      <div class="vnum">KEY #${p.seq} UNUSED · ${delayTxt(p.delay)} LOCK${p.hasRecovery ? ' · RECOVERY ON' : ''}</div>
      <div class="list" style="margin-top:4px">${rows}</div>
      ${pend ? `<div class="sm mut" style="margin-top:8px">WAITING</div><div class="list">${pend}</div>` : ''}
      ${prior ? `<p class="xs red" style="margin:8px 0 0">! key #${p.seq} signed ${priorTxt} but it didn't land. it can only go out exactly as signed.</p>` : ''}
      <div class="grow"></div>
      ${prior ? '<button type="button" class="btn hot" data-act="finish" style="margin-top:10px">[ FINISH IT ]</button>'
        : `<div class="row2" style="margin-top:10px"><button type="button" class="btn" data-go="qvIn">[ DEPOSIT ]</button><button type="button" class="btn" data-go="qvOut">[ WITHDRAW ]</button></div>`}
      <div style="display:flex;justify-content:space-between;margin-top:8px"><button type="button" class="lnk xs mut" data-act="copy">${short(st.address)} [ copy ]</button>${p.hasRecovery ? '<button type="button" class="lnk xs mut" data-go="qvRecover">[ recovery ]</button>' : ''}</div>`, {
      hide() { hideBal = !hideBal; go('qvault'); },
      async copy() { await navigator.clipboard.writeText(st.address); toast('vault address copied'); },
      finish() { return prior.kind === 'cancel' ? this.cancel({ dataset: { slot: prior.slot } }) : go('qvOut', { resend: prior }); },
      async cancel(b) {
        const slot = +b.dataset.slot;
        setDoor('spin', 'CANCELLING');
        try {
          const t = await qvSendMain({ kind: 'cancel', slot });
          await setDoor('lock', 'CANCELLED');
          addLog({ kind: 'vault cancel', chain: 'sol', amount: '#' + slot, sym: 'REQUEST', id: t.signature });
          toast('request cancelled'); QVS = null; await sleep(600); go('qvault');
        } catch (e) { setDoor('alert', 'FAILED'); toast(e.message.slice(0, 70)); QVS = null; }
      },
      async release(b) {
        const x = p.pending.find((y) => y.slot === +b.dataset.slot), a = qvAsset(st, x);
        setDoor('spin', 'RELEASING');
        try {
          const rpc = R.sol();
          const t = QV.executeTx({ payer: W.sol, payerPriv: W.solPriv, program: st.prog, vault: st.address, dest: x.dest, slot: x.slot, token: x.token ? a.token : null, blockhash: await rpc.blockhash() });
          await simulateOrThrow(t.tx); await rpc.send(t.tx);
          const opened = setDoor('unlock', 'OPENING');
          await confirmSol(t.signature); await opened;
          setDoor(null, 'PAYING OUT'); await playStack($('#vd'), 'out');
          await setDoor('lock', 'SEALED');
          addLog({ kind: 'vault release', chain: 'sol', amount: fmtA(a, x.amount), sym: a.sym, to: x.dest, id: t.signature });
          QVS = null; B.at = null; await sleep(600); go('qvault');
        } catch (e) { setDoor('alert', 'FAILED'); toast(e.message.slice(0, 70)); }
      },
    }, look);
  },

  // ---- create: settings, recovery code, one transaction ----
  qvNew(a = {}) {
    const step = a.step || 'set';
    const stables = Object.entries(KNOWN_SPL[net()]).filter(([, k]) => ['usd-coin', 'tether'].includes(k.cg));
    const opts = isMain() ? [0, 100, 1000, 10000] : [0, 1, 10, 100];
    const o = (QVN ||= { instant: isMain() ? 1000 : 10, delay: QV.DAY, recovery: true, code: '' });
    if (step === 'set') {
      return render(`<div class="scr">
        ${top('qvault', 'NEW VAULT · ' + N().label, 0)}
        <div style="margin-top:4px">${door('empty', 'NEW VAULT', 200)}</div>
        ${o.custom ? '' : `<div class="qsum">
          <div><span class="mut">instant</span><b>${o.instant ? (isMain() ? usd(o.instant) : o.instant) + ' / day' : 'none'}</b></div>
          <div><span class="mut">bigger amounts wait</span><b>${o.delay / 3600}h · cancel anytime</b></div>
          <div><span class="mut">recovery code</span><b class="${o.recovery ? 'red' : ''}">${o.recovery ? 'on' : 'off'}</b></div>
        </div>
        <button type="button" class="lnk xs" data-act="custom" style="margin:8px auto 0;display:block">[ customize ]</button>`}
        ${o.custom ? `<label class="f">INSTANT PER DAY <span class="mut" style="float:right">${isMain() ? 'per asset · usd' : 'per asset · test units'}</span></label>
        <div class="seg">${opts.map((v) => `<button type="button" data-act="instant" data-v="${v}" class="${o.instant === v ? 'on' : ''}">${v === 0 ? 'none' : isMain() ? '$' + (v >= 1000 ? v / 1000 + 'k' : v) : v}</button>`).join('')}</div>
        <label class="f">BIGGER AMOUNTS WAIT</label>
        <div class="seg">${[QV.DAY, 3 * QV.DAY, 7 * QV.DAY].map((v) => `<button type="button" data-act="delay" data-v="${v}" class="${o.delay === v ? 'on' : ''}">${v / 3600}h</button>`).join('')}</div>
        <button type="button" class="li btnrow" data-act="rec" style="margin-top:10px"><span style="flex:1">recovery code <span class="xs mut">12 words, kept off this device</span></span><span class="${o.recovery ? 'red' : 'mut'}">[${o.recovery ? 'x' : ' '}]</span></button>` : ''}
        <p class="xs mut" style="margin:8px 0 0">${o.instant ? `up to ${isMain() ? usd(o.instant) : o.instant + ' SOL / ' + o.instant + ' USDC'} a day leaves at once` : 'everything waits'}; the rest waits ${o.delay / 3600}h and can be cancelled. these can't be changed later.</p>
        ${err()}
        <div class="grow"></div>
        <button type="button" class="btn hot" data-act="next">[ NEXT ]</button>
      </div>`, {
        custom() { o.custom = true; go('qvNew'); },
        instant(b) { o.instant = +b.dataset.v; go('qvNew'); },
        delay(b) { o.delay = +b.dataset.v; go('qvNew'); },
        rec() { o.recovery = !o.recovery; go('qvNew'); },
        next() {
          if (isMain() && o.instant && pxNow()?.solana == null) return setErr("can't price SOL right now · retry");
          if (o.recovery) { o.code ||= C.newRecoveryCode(); o.ask = 1 + Math.floor(Math.random() * 12); return go('qvNew', { step: 'code' }); }
          go('qvNew', { step: 'make' });
        },
      });
    }
    if (step === 'code') {
      return render(`<form class="scr" data-form="qvCode" autocomplete="off">
        ${top('qvNew', 'RECOVERY CODE', 0)}
        <p class="xs" style="margin:10px 0 0">if your phrase is ever stolen, this code cancels the thief's withdrawals and moves the vault to a new wallet. void never stores it.</p>
        <div class="words" style="margin-top:12px">${o.code.split(' ').map((w, i) => `<span><i>${i + 1}</i>${esc(w)}</span>`).join('')}</div>
        <p class="xs" style="margin:12px 0 0">we recommend you write this down physically. keep it apart from your phrase.</p>
        <label class="f" for="w">WORD #${o.ask}</label>
        <input class="in" id="w" spellcheck="false" autocapitalize="off">
        ${err()}
        <div class="grow"></div>
        <button type="submit" class="btn hot" style="margin-top:12px">[ I WROTE IT DOWN ]</button>
      </form>`, {
        submit() {
          if ($('#w').value.trim().toLowerCase() !== o.code.split(' ')[o.ask - 1]) return setErr('that word doesn\'t match');
          go('qvNew', { step: 'make' });
        },
      });
    }
    // step 'make'
    const limits = [];
    if (o.instant) {
      const solDaily = isMain() ? BigInt(Math.floor((o.instant / pxNow().solana) * 1e9)) : BigInt(o.instant) * 1_000_000_000n;
      limits.push({ mint: QV.SOL_MINT, daily: solDaily });
      for (const [m, k] of stables.slice(0, 3)) limits.push({ mint: m, daily: BigInt(o.instant) * 10n ** BigInt(k.decimals) });
    }
    render(`<div class="scr">
      ${top(o.recovery ? 'qvNew' : 'qvNew', 'NEW VAULT · ' + N().label, 0)}
      <div style="margin-top:4px">${door('empty', 'READY', 240)}</div>
      <div class="list" style="margin-top:8px">
        <div class="li"><span class="k">instant</span><span class="v" style="flex:1;text-align:right">${limits.length ? limits.map((l) => l.mint === QV.SOL_MINT ? sol9(l.daily, 3) + ' SOL' : C.formatUnits(l.daily, 6, 0) + ' ' + KNOWN_SPL[net()][l.mint].sym).join(' · ') + ' /day' : 'none'}</span></div>
        <div class="li"><span class="k">time lock</span><span class="v" style="flex:1;text-align:right">${o.delay / 3600}h · cancel anytime</span></div>
        <div class="li"><span class="k">recovery</span><span class="v ${o.recovery ? '' : 'red'}" style="flex:1;text-align:right">${o.recovery ? 'code written down' : 'none'}</span></div>
        <div class="li"><span class="k">cost</span><span class="v" style="flex:1;text-align:right">~0.0052 SOL rent, kept by the vault</span></div>
      </div>
      ${err()}
      <div class="grow"></div>
      ${holdBtn('make', 'HOLD TO BUILD')}
    </div>`, {
      tapDoor,
      async make() {
        setErr(''); setDoor('spin', 'FORGING KEYS');
        try {
          const rpc = R.sol(), rvk = o.recovery ? QV.recoveryKey(QV.recoveryMaster(C.seedOf(o.code)), 0).vk : null;
          const t = QV.createTx({ payer: W.sol, payerPriv: W.solPriv, program: qvProgram(), master: qvMaster(), rvk, delay: o.delay, limits, blockhash: await rpc.blockhash() });
          await simulateOrThrow(t.tx); await rpc.send(t.tx);
          const opened = setDoor('unlock', 'BUILDING');
          await confirmSol(t.signature); await opened;
          await setQvAddr(t.address);
          await setDoor('lock', 'SEALED');
          addLog({ kind: 'vault create', chain: 'sol', amount: '', sym: 'VAULT', id: t.signature });
          QVN = null; QVS = null; toast('vault built'); await sleep(600); go('qvIn');
        } catch (e) { setDoor('alert', 'FAILED'); setErr(e.message.slice(0, 120)); }
      },
    });
  },

  // ---- deposit (also the auto-seal target) ----
  async qvIn(a = {}) {
    const st = QVS?.address && QVS.net === net() ? QVS : await qvScan(true).catch(() => null);
    if (!st?.mine) return go('qvault');
    const list = B.assets.filter((x) => x.chain === 'sol' && (x.id === 'sol' || x.balance > 0n));
    const asset = list.find((x) => x.id === (a.id || 'sol')) || list[0];
    const room = (x) => (x.id === 'sol' ? (x.balance > QV.FEE_RESERVE + 10000n ? x.balance - QV.FEE_RESERVE - 10000n : 0n) : x.balance || 0n);
    const max = room(asset);
    render(`<form class="scr" data-form="qvIn" autocomplete="off">
      ${top('qvault', 'DEPOSIT · ' + N().label, 0)}
      <div style="margin-top:4px">${door('sealed', a.seal ? 'AUTO-SEAL' : 'VAULT', 220)}</div>
      <div class="tabs" style="margin-top:8px;justify-content:center">${list.map((x) => `<button type="button" data-act="pick" data-id="${esc(x.id)}" class="${x.id === asset.id ? 'on' : ''}">${esc(x.sym)}</button>`).join('')}</div>
      <label class="f" for="amt">AMOUNT · ${esc(asset.sym)} <span class="mut" style="float:right">free ${fmtA(asset, max)} <button type="button" class="lnk" data-act="max">[ max ]</button></span></label>
      <input class="in" id="amt" inputmode="decimal" placeholder="0.0" value="${a.amount ? fmtA(asset, BigInt(a.amount), asset.decimals) : ''}" autofocus>
      ${quickHtml(asset)}
      <p class="xs mut" style="margin:8px 0 0">${asset.id === 'sol' ? '0.01 SOL stays outside to pay fees.' : 'tokens go to a token account the vault owns.'}${a.seal ? ' auto-seal: keeps ' + esc(sealTxt()) + ' outside.' : ''}</p>
      ${err()}
      <div class="grow"></div>
      ${holdBtn('seal', 'HOLD TO SEAL')}
    </form>`, {
      tapDoor,
      pick(b) { go('qvIn', { id: b.dataset.id }); },
      max() { $('#amt').value = fmtA(asset, max, asset.decimals); },
      quick(b) { $('#amt').value = fmtA(asset, quickUnits(asset, +b.dataset.v), asset.decimals); },
      async seal() {
        setErr('');
        const amount = C.parseUnits($('#amt').value, asset.decimals);
        if (!amount) return setErr('enter an amount');
        if (amount > max) return setErr('more than you have free');
        setDoor('spin', 'WORKING');
        try {
          const ixs = asset.id === 'sol' ? [S.ix.transfer(W.sol, st.address, amount)] : S.sendInstructions(W.sol, asset, st.address, amount);
          const rpc = R.sol(), t = QV.signAll(S.compileMessage(W.sol, ixs, await rpc.blockhash()), { [W.sol]: W.solPriv });
          await simulateOrThrow(t.tx); await rpc.send(t.tx);
          const opened = setDoor('unlock', 'OPENING');
          await confirmSol(t.signature); await opened;
          setDoor(null, 'DEPOSITING'); await playStack($('#vd'), 'in');
          await setDoor('lock', 'SEALING');
          setDoor('sealed', 'SEALED');
          addLog({ kind: 'vault deposit', chain: 'sol', amount: fmtA(asset, amount), sym: asset.sym, id: t.signature });
          QVS = null; B.at = null;
          await sleep(700);
          go('qvault');
        } catch (e) { setDoor('alert', 'FAILED'); setErr(e.message.slice(0, 120)); }
      },
    });
  },

  // ---- withdraw: instant within today's allowance, otherwise a time-locked request ----
  async qvOut(a = {}) {
    const st = QVS;
    if (!st?.mine) return go('qvault');
    const resend = a.resend || (st.prior?.kind === 'spend' ? st.prior : null);
    const list = st.assets.filter((x) => x.balance > 0n);
    if (!list.length) { toast('the vault is empty'); return go('qvault'); }
    const asset = resend ? qvAsset(st, resend) : list.find((x) => x.id === a.id) || list[0];
    if (!asset) { toast("can't match the signed send"); return go('qvault'); }
    const now = nowS(), left = QV.instantLeft(st.p, asset.mint, now);
    // a resend shows who it was really for: the wallet, not its token account
    const resendTo = resend ? (asset.token ? (await R.sol().multi([resend.dest]).then(([x]) => (x ? base58.encode(x.data.slice(32, 64)) : resend.dest)).catch(() => resend.dest)) : resend.dest) : null;
    render(`<form class="scr" data-form="qvOut" autocomplete="off">
      ${top('qvault', 'WITHDRAW · ' + N().label, 0)}
      <div style="margin-top:4px">${door('sealed', 'KEY #' + st.p.seq, 200)}</div>
      ${resend ? '<p class="xs red" style="margin:8px 0 0">! resending what this key already signed. it can\'t be changed.</p>'
        : `<div class="tabs" style="margin-top:8px;justify-content:center">${list.map((x) => `<button type="button" data-act="pick" data-id="${esc(x.id)}" class="${x.id === asset.id ? 'on' : ''}">${esc(x.sym)}</button>`).join('')}</div>`}
      <label class="f" for="to">TO</label>
      <input class="in" id="to" value="${esc(resendTo || W.sol)}" ${resend ? 'readonly' : ''} spellcheck="false">
      <label class="f" for="amt">AMOUNT · ${esc(asset.sym)} <span class="mut" style="float:right">in vault ${fmtA(asset, asset.balance)} ${resend ? '' : '<button type="button" class="lnk" data-act="max">[ max ]</button>'}</span></label>
      <input class="in" id="amt" inputmode="decimal" placeholder="0.0" value="${resend ? fmtA(asset, BigInt(resend.amount), asset.decimals) : ''}" ${resend ? 'readonly' : 'autofocus'}>
      ${resend ? '' : quickHtml(asset)}
      <div class="list" style="margin-top:8px"><div class="li"><span class="k xs">today</span><span class="v xs" id="mode" style="flex:1;text-align:right">${fmtA(asset, left)} ${esc(asset.sym)} instant · more waits ${delayTxt(st.p.delay)}</span></div></div>
      ${err()}
      <div class="grow"></div>
      ${holdBtn('open', resend ? 'HOLD TO RESEND' : isMain() ? 'HOLD TO SIGN · REAL' : 'HOLD TO SIGN')}
    </form>`, {
      tapDoor,
      pick(b) { go('qvOut', { id: b.dataset.id }); },
      max() { $('#amt').value = fmtA(asset, asset.balance, asset.decimals); this.input(); },
      quick(b) { $('#amt').value = fmtA(asset, quickUnits(asset, +b.dataset.v), asset.decimals); this.input(); },
      input() {
        const v = C.parseUnits($('#amt').value || '0', asset.decimals) || 0n;
        $('#mode').innerHTML = v > left ? `<span class="red">waits ${delayTxt(st.p.delay)} · you can cancel it</span>` : `instant · ${fmtA(asset, left - v)} left today`;
      },
      async open() {
        setErr('');
        const to = $('#to').value.trim(), amount = C.parseUnits($('#amt').value, asset.decimals);
        if (!S.validSolAddress(to)) return setErr('not a solana address');
        if (!amount) return setErr('enter an amount');
        if (amount > asset.balance) return setErr('more than the vault holds');
        if (to === st.address) return setErr("that's the vault");
        const mode = resend ? resend.mode : amount > left ? 1 : 0;
        if ((mode === 1 || asset.token) && st.p.pending.length >= QV.MAX_PENDING && !resend) return setErr('four payouts already waiting');
        const rpc = R.sol();
        try {
          if (isMain() && to !== W.sol && mode === 0) {
            const blk = limitCheck([], usdOf(asset, amount), usdOf(asset, amount) == null);
            if (blk) throw new Error(blk);
          }
          let dest = to;
          if (asset.token) {
            dest = S.ataOf(to, asset.mint, asset.token.program);
            const [d] = await rpc.multi([dest]);
            if (!d) { setDoor('spin', 'TOKEN ACCOUNT'); await sendPlain([S.ix.createAtaIdempotent(W.sol, dest, to, asset.mint, asset.token.program)]); }
          } else {
            const [d] = await rpc.multi([to]);
            if (!d && amount < 890880n) throw new Error('new address needs at least 0.00089 SOL');
            // programs and sysvars can't be written to: a payout there could never land, and the key would be stuck on it
            if (d && /^(NativeLoader1|Sysvar1|BPFLoader)/.test(d.owner)) throw new Error("that's a program address · it can't receive SOL");
          }
          const m = { kind: 'spend', mode, dest, src: asset.token?.account || null, amount };
          if (resend && !QV.sameMessage(resend, m)) throw new Error('only the signed send can go out');
          setDoor('spin', 'SIGNING');
          const t = await qvSendMain(m, asset.token);
          if (mode === 0 && asset.token) {
            // tokens: the signed spend recorded the payout; this releases it (TransferChecked, so fee tokens work)
            setDoor('spin', 'RELEASING');
            const [acct] = await rpc.multi([st.address]);
            const slot = QV.readySlot(QV.parseVault(acct, st.prog), m, nowS() + 120);
            if (slot == null) throw new Error('payout recorded · release it from the vault screen');
            const e = QV.executeTx({ payer: W.sol, payerPriv: W.solPriv, program: st.prog, vault: st.address, dest, slot, token: asset.token, blockhash: await rpc.blockhash() });
            await simulateOrThrow(e.tx); await rpc.send(e.tx); await confirmSol(e.signature);
          }
          if (mode === 1) {
            await setDoor('lock', 'TIME-LOCKED');
            addLog({ kind: 'vault request', chain: 'sol', amount: fmtA(asset, amount), sym: asset.sym, to, id: t.signature });
            toast(`waits ${delayTxt(st.p.delay)} · cancel anytime`);
          } else {
            const opened = setDoor('unlock', 'OPENING'); await opened;
            setDoor(null, 'PAYING OUT'); await playStack($('#vd'), 'out');
            await setDoor('lock', 'SEALED');
            addLog({ kind: 'vault withdraw', chain: 'sol', amount: fmtA(asset, amount), sym: asset.sym, to, id: t.signature });
            toast('sent · key #' + (st.p.seq + 1n) + ' guards the rest');
          }
          QVS = null; B.at = null;
          await sleep(800);
          go('qvault');
        } catch (e) { setDoor('alert', 'STOPPED'); setErr(e.message.slice(0, 140)); }
      },
    });
    $('#amt')?.addEventListener('input', () => acts.input?.());
  },

  // ---- recovery code: cancel everything, or move the vault to this wallet ----
  async qvRecover() {
    render(`<form class="scr" data-form="qvRecover" autocomplete="off">
      ${top('qvault', 'RECOVER VAULT', 0)}
      <label class="f" for="va">VAULT ADDRESS</label>
      <input class="in" id="va" value="${esc(QVS?.address || qvAddr())}" spellcheck="false" placeholder="from your old wallet's vault tab">
      <label class="f" for="rc">RECOVERY CODE</label>
      <textarea class="in" id="rc" rows="3" spellcheck="false" autocapitalize="off" placeholder="12 words"></textarea>
      <p class="xs mut" style="margin:8px 0 0">cancel stops every waiting withdrawal. move also cancels them and hands the vault to this wallet's phrase, so the old one stops working.</p>
      ${err()}
      <div class="grow"></div>
      <div class="row2" style="margin-top:12px"><button type="button" class="btn" data-act="go0">[ CANCEL ALL ]</button>${holdBtn('go1', 'MOVE HERE')}</div>
    </form>`, {
      go0() { return this.run(0); },
      go1() { return this.run(1); },
      async run(action) {
        setErr('');
        const va = $('#va').value.trim(), code = C.normalizePhrase ? C.normalizePhrase($('#rc').value) : $('#rc').value.trim().toLowerCase().split(/\s+/).join(' ');
        if (!S.validSolAddress(va)) return setErr('not a solana address');
        if (code.split(' ').length !== 12 || !C.validPhrase(code)) return setErr('the recovery code is 12 words');
        try {
          const rpc = R.sol(), prog = qvProgram();
          const [acct] = await rpc.multi([va]);
          const p = QV.parseVault(acct, prog);
          if (p.state !== 'active') throw new Error('no vault at that address on ' + N().label.toLowerCase());
          if (!p.hasRecovery) throw new Error('this vault was made without a recovery code');
          const rmaster = QV.recoveryMaster(C.seedOf(code));
          if (!QV.recoveryControls(p, rmaster)) throw new Error("that code doesn't match this vault");
          // the recovery key signs once too: a retry must be the same action
          // and its message is saved before it leaves, so a retry signs the very same bytes
          let rp = M().qvRecPending?.[va];
          if (rp && (rp.rseq !== String(p.rseq) || !rp.newSeq)) rp = null; // that one landed (or predates this program version)
          if (rp && (rp.action !== action || rp.wallet !== W.sol)) throw new Error('finish the earlier ' + (rp.action ? 'move' : 'cancel') + ' first' + (rp.wallet !== W.sol ? ', from the wallet that started it' : ''));
          const newSeq = rp ? BigInt(rp.newSeq) : action === 1 ? p.seq : 0n;
          M().qvRecPending ||= {}; M().qvRecPending[va] = { rseq: String(p.rseq), action, newSeq: String(newSeq), wallet: W.sol }; await saveMeta();
          const t = QV.recoverTx({ payer: W.sol, payerPriv: W.solPriv, program: prog, vault: va, rmaster, rseq: p.rseq, action, newMaster: qvMaster(), newSeq, blockhash: await rpc.blockhash() });
          await rpc.send(t.tx); await confirmSol(t.signature);
          delete M().qvRecPending[va];
          if (action === 1) await setQvAddr(va); else await saveMeta();
          addLog({ kind: action ? 'vault moved' : 'vault cancel all', chain: 'sol', amount: '', sym: 'VAULT', id: t.signature });
          QVS = null; toast(action ? 'vault moved to this wallet' : 'every request cancelled'); go('qvault');
        } catch (e) { setErr(e.message.slice(0, 140)); }
      },
    });
  },

  qvHow() {
    const steps = [
      ['DEPOSIT', 'move coins in. they sit behind a hash-based key: the kind quantum computers can\'t crack.'],
      ['WITHDRAW', 'every withdrawal uses up one key and turns on the next. a used key is worthless to anyone.'],
      ['TIME LOCK', `small amounts leave at once. big ones wait (${delayTxt(QV.DAY)} by default) and you can cancel while they wait. a thief can't empty it fast.`],
      ['RECOVERY', 'an optional 12-word code, kept on paper. it cancels anyone\'s withdrawals and moves the vault back to you.'],
    ];
    render(`<div class="scr">
      ${top(screen === 'qvHow' && arg === 'cfg' ? 'qvcfg' : 'qvault', 'THE VAULT', 0)}
      <div style="margin-top:2px">${hole('lens', 86)}</div>
      <p class="xs" style="text-align:center;margin:0 0 6px">a safe inside your wallet, for coins you're keeping.</p>
      <div class="how">${steps.map(([h, d], i) => `<div class="how-i" style="--d:${i}"><b>${i + 1}</b><span><em>${h}</em>${d}</span></div>`).join('')}</div>
      <p class="xs mut" style="margin:8px 0 0">solana coins and tokens only. your normal balance stays for spending.</p>
      <div class="grow"></div>
      <button type="button" class="btn" data-go="qvault" style="margin-top:10px">[ GOT IT ]</button>
    </div>`);
  },

  qvcfg() {
    const cur = settings.vaultProgram[net()] || '';
    render(`<form class="scr" data-form="qvcfg" autocomplete="off">
      ${top('settings', 'VAULT PROGRAM')}
      <label class="f" for="pid">PROGRAM ADDRESS · ${N().label}</label>
      <input class="in" id="pid" value="${esc(cur)}" placeholder="paste after deploying" spellcheck="false">
      <p class="xs mut" style="margin:10px 0 0">the vault is a small solana program (void-vault-program). deploy it once per network:</p>
      <pre class="msg" style="margin-top:6px">solana program deploy \\
  dist/void_vault.so \\
  --url ${isMain() ? 'mainnet-beta' : 'devnet'}</pre>
      <p class="xs ${isMain() ? 'red' : 'mut'}" style="margin:8px 0 0">${isMain() ? '! unaudited. whoever holds the upgrade key can change the program. make it final (--final) only after an audit.' : 'devnet first. the deploy prints the address.'}</p>
      ${err()}
      <div class="grow"></div>
      <button type="submit" class="btn" style="margin-top:12px">[ SAVE ]</button>
    </form>`, {
      async submit() {
        const v = $('#pid').value.trim();
        if (v && !S.validSolAddress(v)) return setErr('not a solana address');
        if (v) {
          try {
            const r = await R.sol().call('getAccountInfo', [v, { encoding: 'base64' }]);
            if (!r.value?.executable) return setErr('no program at that address on ' + N().label.toLowerCase());
          } catch (e) { return setErr("couldn't check: " + e.message.slice(0, 60)); }
        }
        settings.vaultProgram[net()] = v; await local.set('settings', settings); QVS = null;
        toast(v ? 'vault program saved' : 'cleared'); go('qvault');
      },
    });
  },

  // ---- auto-seal: keep a set amount outside, seal the rest ----
  sealcfg() {
    const opts = isMain() ? ['', '50', '200', '1000'] : ['', '0.5', '2', '10'];
    const cur = settings.autoSeal[net()] || '';
    render(`<div class="scr">
      ${top('settings', 'AUTO-SEAL')}
      <p class="xs" style="margin:10px 0 0">keep a little outside for spending. when your SOL goes over it, home shows a one-tap button to seal the rest into the vault.</p>
      <label class="f">KEEP OUTSIDE · ${isMain() ? 'USD of SOL' : 'SOL'}</label>
      <div class="seg">${opts.map((v) => `<button type="button" data-act="pick" data-v="${v}" class="${cur === v ? 'on' : ''}">${v === '' ? 'off' : isMain() ? '$' + v : v}</button>`).join('')}</div>
      <p class="xs mut" style="margin:10px 0 0">nothing moves without you holding the button.</p>
      <div class="grow"></div>
    </div>`, {
      async pick(b) { settings.autoSeal[net()] = b.dataset.v; await local.set('settings', settings); toast(b.dataset.v ? 'auto-seal on' : 'auto-seal off'); go('sealcfg'); },
    });
  },
});
let QVN = null; // the vault being made
// ---------- chain picker: one card per chain, a light slides to the one you pick ----------
const CHAIN_ICON = {
  sol: '<path d="M5 5.5h11l-2 2.2H3zM3 9h11l2 2.2H5zM5 12.6h11l-2 2.2H3z"/>',
  btc: '<circle cx="10" cy="10" r="7.5"/><path d="M8 6.2v7.6M8 6.2h3a1.8 1.8 0 0 1 0 3.6H8h3.5a1.9 1.9 0 0 1 0 3.8H8M9.2 5v1.2M9.2 13.8V15M11 5v1.2M11 13.8V15"/>',
  evm: '<path d="M10 2.5 15 10l-5 3-5-3z"/><path d="M5 11.4 10 17.5l5-6.1-5 3z"/>',
  vault: '<circle cx="10" cy="10" r="3"/><ellipse cx="10" cy="10" rx="8" ry="3.3" transform="rotate(-18 10 10)"/>',
};
const chainKind = (c) => (isEvm(c) ? 'evm' : c);
const ci = (k) => `<svg class="ci" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">${CHAIN_ICON[chainKind(k)] || CHAIN_ICON.evm}</svg>`;
const BAR_WAS = {};
// items: [[key, NAME, sub line]]; each card carries data-act="chain" data-c=key (or data-go=go with data-arg=key)
function chainBar(id, items, on, goTo) {
  const i = Math.max(0, items.findIndex(([k]) => k === on)), from = BAR_WAS[id] ?? i;
  BAR_WAS[id] = i;
  return `<div class="cbar ${items.length > 4 ? 'wrap' : ''}" role="tablist" style="--n:${items.length};--i:${i};--from:${from}">${items.length > 4 ? '' : '<span class="cbar-lit" aria-hidden="true"></span>'}${items.map(([k, name, sub], j) => `<button type="button" role="tab" aria-selected="${k === on}" class="${k === on ? 'on' : ''}" ${goTo ? `data-go="${goTo}" data-arg="${k}"` : `data-act="chain" data-c="${k}"`} style="--d:${j}">${ci(k)}<b>${name}</b>${sub ? `<small>${sub}</small>` : ''}</button>`).join('')}</div>`;
}
const EVM_NAMES = () => EVM.map((c) => N()[c].name.replace(/ (sepolia|testnet)$/, ''));
const groupOf = (a) => (isEvm(a.chain) ? 'evm' : a.chain);
const GROUPS = [['sol', 'SOLANA', 'sol + tokens'], ['btc', 'BITCOIN', 'btc'], ['evm', 'EVM', `0x · ${EVM.length} chains`]];
const recvTabs = (c) => chainBar('recv', [['sol', 'SOLANA', 'sol + tokens'], ['btc', 'BITCOIN', 'btc only'], ['eth', 'EVM', `0x · ${EVM.length} chains`], ['vault', 'VAULT', 'quantum-safe']], c, 'receive');
const recvTabsOld = (c) => `<div class="tabs" style="margin-top:10px;justify-content:center">${['sol', 'eth', 'btc', 'vault'].map((k) => `<button type="button" data-go="receive" data-arg="${k}" class="${c === k ? 'on' : ''}">${k === 'eth' ? 'EVM' : k === 'vault' ? 'VAULT' : FEE_SYM[k]}</button>`).join('')}</div>`;
const sealTxt = () => { const v = settings.autoSeal?.[net()]; return v ? (isMain() ? '$' + v : v + ' SOL') : ''; };
// SOL above the keep-outside amount, in lamports, or 0n
function sealExcess() {
  const v = settings.autoSeal?.[net()], sol = assetById('sol');
  if (!v || !qvAddr() || sol?.balance == null) return 0n;
  let keep;
  if (isMain()) { if (!pxNow()?.solana) return 0n; keep = BigInt(Math.floor((+v / pxNow().solana) * 1e9)); } else keep = C.parseUnits(v, 9);
  const free = sol.balance - QV.FEE_RESERVE - 10000n - keep;
  return free > 10_000_000n ? free : 0n; // ignore dust under 0.01 SOL
}
// ---------- events ----------
document.addEventListener('click', (ev) => {
  touch();
  const m = ev.target.closest('[data-more]');
  if (m) { const open = m.dataset.more === '1' && !document.body.classList.contains('more'); document.body.classList.toggle('more', open); $('.nav [data-more]')?.setAttribute('aria-expanded', open); return; }
  document.body.classList.remove('more');
  const g = ev.target.closest('[data-go]');
  if (g && !g.disabled) { ev.preventDefault(); return go(g.dataset.go, g.dataset.arg); }
  const a = ev.target.closest('[data-act]');
  if (!a || a.disabled) return;
  if (a.dataset.act === 'tapHole') {
    const h = a.querySelector('.bh'), cur = MODES.indexOf(h.className.replace(/.*m-(\w+).*/, '$1'));
    const next = MODES[(cur + 1) % MODES.length]; morphHole(h, next, true);
    return;
  }
  acts[a.dataset.act]?.(a);
});
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && document.body.classList.contains('more')) { document.body.classList.remove('more'); ev.stopPropagation(); } });
document.addEventListener('submit', (ev) => { ev.preventDefault(); touch(); acts.submit?.(); });
document.addEventListener('pointerdown', (ev) => { const b = ev.target.closest('[data-hold]'); if (b) { ev.preventDefault(); holdStart(b, ev.timeStamp); } });
['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => document.addEventListener(t, (ev) => { const b = ev.target.closest?.('[data-hold]'); if (b) holdStop(b, ev.timeStamp); }, true));
document.addEventListener('keydown', (ev) => { const b = ev.target.closest?.('[data-hold]'); if (b && (ev.key === ' ' || ev.key === 'Enter') && !ev.repeat) { ev.preventDefault(); holdStart(b); } });
document.addEventListener('keyup', (ev) => { const b = ev.target.closest?.('[data-hold]'); if (b && (ev.key === ' ' || ev.key === 'Enter')) holdStop(b); });

// ---------- boot ----------
(async function boot() {
  [vault, meta, settings] = await Promise.all([local.get('vault'), local.get('meta'), local.get('settings')]);
  settings = { lockMin: 15, net: 'test', limitUsd: 100, tokens: { test: [], main: [] }, slip: 50, jupKey: '', nftImages: false, nfts: { test: [], main: [] }, vaultProgram: { test: '', main: '' }, autoSeal: { test: '', main: '' }, ...(settings || {}) };
  settings.vaultProgram ||= { test: '', main: '' };
  setMotion(); startHoles(motionOn); startVaultHole(motionOn);
  // v0.2 kept one set of testnet nodes
  if (!settings.rpc || settings.rpc.sol) settings.rpc = { test: { ...DEFAULT_RPC('test'), ...(settings.rpc?.sol ? { sol: settings.rpc.sol, eth: settings.rpc.eth } : {}) }, main: DEFAULT_RPC('main') };
  for (const n of ['test', 'main']) settings.rpc[n] = { ...DEFAULT_RPC(n), ...settings.rpc[n] };
  if (settings.rpc.main.sol === 'https://api.mainnet-beta.solana.com') { settings.rpc.main.sol = DEFAULT_RPC('main').sol; await local.set('settings', settings); } // that node refuses extensions
  if (meta && meta.v !== 2) meta = { ...freshMeta(), test: { ethIndex: meta.ethIndex || 0, book: meta.book || [], log: meta.log || [] } };
  if (!vault && REQ) return noWallet();
  if (FULL) document.body.classList.add('full');
  if (!vault) {
    settings.net = 'test';
    if (await resumeDraft()) return;
    if (FULL === 'create') return go('pw', 'create');
    if (FULL === 'import') return go('import');
    if (!(await local.get('seenWhy'))) { await local.set('seenWhy', 1); return go('why', 'welcome'); }
    return go('welcome');
  }
  dropDraft();
  meta = meta || freshMeta();
  const s = await session.get('s');
  if (s && s.until > Date.now()) {
    try { const key = C.hexToBytes(s.key), secret = C.openWithKey(key, vault); W = makeWallet(secret.mnemonic); KEY = key; await touch(); return go(homeOr()); }
    catch { /* stale */ }
  }
  await session.del('s');
  go('lock');
})();
