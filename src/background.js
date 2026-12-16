// Background: auto-lock, and the router for website requests. Holds no keys: anything that needs
// a signature opens an approval window, and the signing happens there after the user holds the button.
import { NETS } from './net.js';
import { snapshot, readState, allowedOrigin } from './pagestate.js';

// ---------- auto-lock ----------
const check = async () => {
  const { s } = await chrome.storage.session.get('s');
  if (s && s.until < Date.now()) await chrome.storage.session.remove('s');
};
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create('autolock', { periodInMinutes: 1 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create('autolock', { periodInMinutes: 1 }));
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'autolock') check(); });

// ---------- website requests ----------
class RpcErr extends Error { constructor(code, message) { super(message); this.code = code; } }
const REJECTED = () => new RpcErr(4001, 'User rejected the request.');
const READ = new Set(['eth_blockNumber', 'eth_call', 'eth_estimateGas', 'eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_feeHistory', 'eth_getBalance', 'eth_getCode',
  'eth_getStorageAt', 'eth_getTransactionCount', 'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getBlockByNumber', 'eth_getBlockByHash', 'eth_getLogs',
  'eth_getBlockTransactionCountByNumber', 'eth_syncing', 'web3_clientVersion']);
const SOL_SIGN = new Set(['signTransaction', 'signAndSendTransaction', 'signMessage']);

async function ethRead(net, settings, method, params) {
  const url = settings?.rpc?.[net]?.eth || NETS[net].eth.rpc;
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new RpcErr(j.error.code ?? -32603, j.error.message);
  return j.result;
}
async function setSite(origin, chain, on) {
  const { sites = {} } = await chrome.storage.local.get('sites');
  const s = { ...(sites[origin] || {}), [chain]: on, at: Date.now() };
  if (!s.eth && !s.sol) delete sites[origin]; else sites[origin] = s;
  await chrome.storage.local.set({ sites });
}

// One approval window at a time; later requests wait their turn.
const pending = new Map();
let queue = Promise.resolve();
function ask(origin, kind, chain, params) {
  // the network the site saw when it asked: the approval window refuses the request if Void has switched since
  const netP = readState().then((s) => (s.settings?.net === 'main' ? 'main' : 'test'));
  const run = () => netP.then((net) => new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    chrome.storage.session.set({ ['req:' + id]: { id, origin, kind, chain, params, net, at: Date.now() } }).then(() =>
      chrome.windows.create({ url: chrome.runtime.getURL('popup.html?req=' + id), type: 'popup', width: 376, height: 640, focused: true }))
      .then((w) => pending.set(id, { resolve, reject, win: w.id }), reject);
  }));
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}
function settle(id, fn) {
  const p = pending.get(id); if (!p) return;
  pending.delete(id); chrome.storage.session.remove('req:' + id);
  fn(p);
  chrome.windows.remove(p.win).catch(() => {});
}
chrome.windows.onRemoved.addListener((wid) => { for (const [id, p] of pending) if (p.win === wid) settle(id, (x) => x.reject(REJECTED())); });
// Pages get the wallet's public state from here, never from chrome.storage: the
// content script doesn't touch storage, so a compromised page can't read or edit it.
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m?.type !== 'pageState') return;
  const origin = sender.origin;
  if (sender.id !== chrome.runtime.id || !origin || !allowedOrigin(origin) || sender.frameId !== 0 || !sender.tab) return;
  readState().then((st) => reply(snapshot(origin, st)), () => reply(null));
  return true;
});
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local' || !(ch.pub || ch.sites || ch.settings)) return;
  chrome.tabs.query({}).then((tabs) => { for (const tb of tabs) chrome.tabs.sendMessage(tb.id, { type: 'stateChanged' }, { frameId: 0 }).catch(() => {}); }, () => {});
});
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  // only the wallet's own pages may answer, never a content script
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('popup.html'))) return;
  if (m?.type === 'answer') { settle(m.id, (p) => (m.error ? p.reject(new RpcErr(m.error.code ?? 4001, m.error.message)) : p.resolve(m.result))); reply(true); }
});

async function handle(origin, { chain, method, params }) {
  const st = await readState(), snap = snapshot(origin, st), net = snap.net;
  if (chain === 'eth') {
    const acct = snap.eth.accounts, connected = acct.length > 0;
    const needConnected = () => { if (!connected) throw new RpcErr(4100, 'Not connected to Void. Call eth_requestAccounts first.'); };
    const mine = (a) => { if (typeof a !== 'string' || a.toLowerCase() !== acct[0]) throw new RpcErr(4100, 'That address is not the connected Void account.'); };
    switch (method) {
      case 'eth_chainId': return snap.eth.chainId;
      case 'net_version': return String(NETS[net].eth.chainId);
      case 'eth_accounts': return acct;
      case 'eth_coinbase': return acct[0] ?? null;
      case 'eth_requestAccounts': case 'wallet_requestPermissions': {
        if (!connected) { await ask(origin, 'connect', 'eth', {}); await setSite(origin, 'eth', true); }
        const now = snapshot(origin, await readState()).eth.accounts;
        return method === 'eth_requestAccounts' ? now : [{ parentCapability: 'eth_accounts', caveats: [] }];
      }
      case 'wallet_getPermissions': return connected ? [{ parentCapability: 'eth_accounts', caveats: [] }] : [];
      case 'wallet_revokePermissions': await setSite(origin, 'eth', false); return null;
      case 'wallet_switchEthereumChain': {
        if (String(params?.[0]?.chainId).toLowerCase() === snap.eth.chainId) return null;
        throw new RpcErr(4902, `Void is on ${NETS[net].eth.name}. Switch networks inside Void.`);
      }
      case 'wallet_addEthereumChain': throw new RpcErr(4200, 'Void supports Ethereum mainnet and Sepolia only.');
      case 'wallet_watchAsset': return false;
      case 'personal_sign': needConnected(); mine(params?.[1]); return ask(origin, 'ethSign', 'eth', { message: String(params[0]) });
      case 'eth_signTypedData_v4': {
        needConnected(); mine(params?.[0]);
        const typed = typeof params[1] === 'string' ? params[1] : JSON.stringify(params[1]);
        return ask(origin, 'ethTyped', 'eth', { typed });
      }
      case 'eth_sendTransaction': {
        needConnected(); const tx = params?.[0] || {}; mine(tx.from);
        if (!tx.to) throw new RpcErr(4200, 'Void does not deploy contracts.');
        return ask(origin, 'ethTx', 'eth', { tx: { to: tx.to, value: tx.value || '0x0', data: tx.data || tx.input || '0x', gas: tx.gas || tx.gasLimit || null } });
      }
      case 'eth_sign': case 'eth_signTransaction': case 'eth_signTypedData': case 'eth_signTypedData_v1': case 'eth_signTypedData_v3':
        throw new RpcErr(4200, `Void does not support ${method} (unsafe or outdated).`);
      default:
        if (READ.has(method)) return ethRead(net, st.settings, method, params);
        throw new RpcErr(4200, `Void does not support ${method}.`);
    }
  }
  if (chain === 'sol') {
    const connected = snap.sol.accounts.length > 0;
    if (method === 'connect') {
      if (connected || params?.silent) return snap.sol;
      await ask(origin, 'connect', 'sol', {}); await setSite(origin, 'sol', true);
      return snapshot(origin, await readState()).sol;
    }
    if (method === 'disconnect') { await setSite(origin, 'sol', false); return null; }
    if (SOL_SIGN.has(method)) {
      if (!connected) throw new RpcErr(4100, 'Not connected to Void.');
      if (params?.chain && params.chain !== snap.sol.chain) throw new RpcErr(4901, `Void is on ${snap.sol.chain}. Switch networks inside Void.`);
      const list = method === 'signMessage' ? params?.msgs : params?.txs;
      if (!Array.isArray(list) || !list.length || list.length > 20 || !list.every((x) => typeof x === 'string')) throw new RpcErr(-32602, 'bad request');
      return ask(origin, method === 'signMessage' ? 'solMsg' : 'solTx', 'sol', { ...params, send: method === 'signAndSendTransaction' });
    }
    throw new RpcErr(4200, `Void does not support ${method}.`);
  }
  throw new RpcErr(4200, 'unknown chain');
}

chrome.runtime.onConnect.addListener((port) => {
  const origin = port.sender?.origin;
  if (port.name !== 'void-page' || !origin || !allowedOrigin(origin) || port.sender.frameId !== 0) return port.disconnect();
  port.onMessage.addListener(async (m) => {
    let out;
    try { out = { id: m.id, result: (await handle(origin, m)) ?? null }; }
    catch (e) { out = { id: m.id, error: { code: e.code ?? -32603, message: String(e.message || e) } }; }
    try { port.postMessage(out); } catch { /* tab closed */ }
  });
});
