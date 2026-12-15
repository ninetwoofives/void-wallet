// Runs in the page. Gives websites an Ethereum provider (EIP-1193, announced with EIP-6963)
// and a Solana wallet (Wallet Standard). Every request goes to the extension; nothing here can sign.
(() => {
  if (window.__voidWallet) return;
  const ICON = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="#000"/><circle cx="64" cy="64" r="40" fill="#000" stroke="#FF3344" stroke-width="6"/></svg>');
  const origin = location.origin;
  let seq = 0, state = null;
  const waits = new Map();
  const b64e = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
  const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const rpcError = (e) => Object.assign(new Error(e?.message || 'Void error'), { code: e?.code ?? -32603 });
  const send = (chain, method, params) => new Promise((resolve, reject) => {
    const id = `v${++seq}-${Math.random().toString(36).slice(2)}`;
    waits.set(id, { resolve, reject });
    window.postMessage({ __void: 'req', id, chain, method, params }, origin);
  });

  // ---------- Ethereum ----------
  const listeners = {};
  const eth = {
    isVoid: true, chainId: null, networkVersion: null, selectedAddress: null, _connected: false,
    on(ev, fn) { (listeners[ev] ||= []).push(fn); return eth; },
    once(ev, fn) { const w = (...a) => { eth.removeListener(ev, w); fn(...a); }; return eth.on(ev, w); },
    removeListener(ev, fn) { listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn); return eth; },
    off(ev, fn) { return eth.removeListener(ev, fn); },
    removeAllListeners(ev) { if (ev) delete listeners[ev]; else Object.keys(listeners).forEach((k) => delete listeners[k]); return eth; },
    emit(ev, ...a) { (listeners[ev] || []).slice().forEach((f) => { try { f(...a); } catch (e) { setTimeout(() => { throw e; }); } }); return true; },
    isConnected: () => true,
    async request(args) {
      if (!args || typeof args.method !== 'string') throw rpcError({ code: -32600, message: 'request needs a method' });
      return send('eth', args.method, args.params ?? []);
    },
    enable() { return eth.request({ method: 'eth_requestAccounts' }); },
    sendAsync(payload, cb) { eth.request(payload).then((result) => cb(null, { id: payload.id, jsonrpc: '2.0', result }), (e) => cb(e, { id: payload.id, jsonrpc: '2.0', error: e })); },
    send(a, b) {
      if (typeof a === 'string') return eth.request({ method: a, params: b });
      if (typeof b === 'function') return eth.sendAsync(a, b);
      throw rpcError({ code: 4200, message: 'use request()' });
    },
  };
  const ethInfo = Object.freeze({ uuid: crypto.randomUUID(), name: 'Void Wallet', icon: ICON, rdns: 'app.voidwallet' });
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info: ethInfo, provider: eth }) }));
  window.addEventListener('eip6963:requestProvider', announce);
  announce();
  if (!window.ethereum) { try { Object.defineProperty(window, 'ethereum', { value: eth, configurable: true, writable: false }); } catch { /* another wallet owns it */ } }

  // ---------- Solana (Wallet Standard) ----------
  const solListeners = { change: [] };
  const accountCache = new Map();
  let solAccounts = [];
  const SOL_FEATURES = ['solana:signAndSendTransaction', 'solana:signTransaction', 'solana:signMessage'];
  const account = (a, chain) => {
    const k = a.address + chain;
    if (!accountCache.has(k)) accountCache.set(k, Object.freeze({ address: a.address, publicKey: new Uint8Array(a.pk), chains: Object.freeze([chain]), features: Object.freeze(SOL_FEATURES.slice()), label: 'Void', icon: ICON }));
    return accountCache.get(k);
  };
  const solEmit = (props) => solListeners.change.slice().forEach((f) => { try { f(props); } catch { /* listener error */ } });
  const txsOf = (inputs) => ({ txs: inputs.map((i) => b64e(i.transaction)), chain: inputs[0]?.chain, options: inputs[0]?.options });
  const solWallet = {
    version: '1.0.0', name: 'Void', icon: ICON,
    get chains() { return ['solana:mainnet', 'solana:devnet']; },
    get accounts() { return solAccounts.slice(); },
    features: {
      'standard:connect': { version: '1.0.0', async connect(input) {
        const r = await send('sol', 'connect', { silent: !!input?.silent });
        applySol(r); return { accounts: solAccounts.slice() };
      } },
      'standard:disconnect': { version: '1.0.0', async disconnect() { await send('sol', 'disconnect', {}); applySol({ accounts: [], chain: state?.sol.chain }); } },
      'standard:events': { version: '1.0.0', on(ev, fn) { (solListeners[ev] ||= []).push(fn); return () => { solListeners[ev] = solListeners[ev].filter((f) => f !== fn); }; } },
      'solana:signTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], async signTransaction(...inputs) {
        const r = await send('sol', 'signTransaction', txsOf(inputs)); return r.map((t) => ({ signedTransaction: b64d(t) }));
      } },
      'solana:signAndSendTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], async signAndSendTransaction(...inputs) {
        const r = await send('sol', 'signAndSendTransaction', txsOf(inputs)); return r.map((s) => ({ signature: b64d(s) }));
      } },
      'solana:signMessage': { version: '1.0.0', async signMessage(...inputs) {
        const r = await send('sol', 'signMessage', { msgs: inputs.map((i) => b64e(i.message)) });
        return r.map((s, k) => ({ signedMessage: inputs[k].message, signature: b64d(s), signatureType: 'ed25519' }));
      } },
    },
  };
  function applySol(s) {
    const next = (s?.accounts || []).map((a) => account(a, s.chain));
    if (next.length !== solAccounts.length || next.some((a, i) => a !== solAccounts[i])) { solAccounts = next; solEmit({ accounts: solAccounts.slice() }); }
  }
  const register = (api) => { try { api.register(solWallet); } catch { /* app refused */ } };
  try { window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: register })); } catch { /* old browser */ }
  window.addEventListener('wallet-standard:app-ready', (e) => register(e.detail));

  // ---------- replies and state from the extension ----------
  function applyState(s) {
    const prev = state; state = s;
    const chainChanged = !prev || prev.eth.chainId !== s.eth.chainId;
    eth.chainId = s.eth.chainId; eth.networkVersion = String(parseInt(s.eth.chainId, 16));
    eth.selectedAddress = s.eth.accounts[0] || null;
    if (!eth._connected) { eth._connected = true; eth.emit('connect', { chainId: s.eth.chainId }); }
    else if (chainChanged) eth.emit('chainChanged', s.eth.chainId);
    if (prev && prev.eth.accounts.join() !== s.eth.accounts.join()) eth.emit('accountsChanged', s.eth.accounts.slice());
    if (prev && prev.sol.chain !== s.sol.chain) { accountCache.clear(); solAccounts = []; }
    applySol(s.sol);
  }
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== origin) return;
    const d = e.data;
    if (d?.__void === 'state' && d.state) return applyState(d.state);
    if (d?.__void !== 'res' || !waits.has(d.id)) return;
    const w = waits.get(d.id); waits.delete(d.id);
    d.error ? w.reject(rpcError(d.error)) : w.resolve(d.result);
  });
  window.postMessage({ __void: 'hello' }, origin);
  Object.defineProperty(window, '__voidWallet', { value: Object.freeze({ ethereum: eth, solana: solWallet }) });
})();
