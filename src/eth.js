// Ethereum: addresses, EIP-1559 (type 2) ETH transfers, JSON-RPC. Sepolia by default.
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes, concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';

export const ETH = { sym: 'ETH', decimals: 18, gas: 21000n };
export function checksum(addrHex) {
  const a = addrHex.toLowerCase().replace(/^0x/, ''), h = bytesToHex(keccak_256(utf8ToBytes(a)));
  return '0x' + [...a].map((c, i) => (parseInt(h[i], 16) >= 8 ? c.toUpperCase() : c)).join('');
}
export const ethAddress = (priv) => checksum(bytesToHex(keccak_256(secp256k1.getPublicKey(priv, false).slice(1)).slice(-20)));
export function validEthAddress(a) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return false;
  const body = a.slice(2);
  return body === body.toLowerCase() || body === body.toUpperCase() || checksum(a) === a; // mixed case must match EIP-55
}

// --- RLP ---
const big2b = (v) => { v = BigInt(v); if (v === 0n) return new Uint8Array(0); let h = v.toString(16); if (h.length % 2) h = '0' + h; return hexToBytes(h); };
const lenPrefix = (len, off) => { if (len < 56) return Uint8Array.of(off + len); const b = big2b(len); return concatBytes(Uint8Array.of(off + 55 + b.length), b); };
export function rlp(x) {
  if (Array.isArray(x)) { const body = concatBytes(...x.map(rlp)); return concatBytes(lenPrefix(body.length, 0xc0), body); }
  const b = x instanceof Uint8Array ? x : big2b(x);
  if (b.length === 1 && b[0] < 0x80) return b;
  return concatBytes(lenPrefix(b.length, 0x80), b);
}

export function signTransfer(priv, { chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gas = ETH.gas, to, value = 0n, data = '0x' }) {
  const fields = [BigInt(chainId), BigInt(nonce), BigInt(maxPriorityFeePerGas), BigInt(maxFeePerGas), BigInt(gas), hexToBytes(to.slice(2).toLowerCase()), BigInt(value), hexToBytes(data.slice(2)), []];
  const unsigned = concatBytes(Uint8Array.of(2), rlp(fields));
  const sig = secp256k1.sign(keccak_256(unsigned), priv, { prehash: false, format: 'recovered', lowS: true });
  const yParity = BigInt(sig[0]), r = BigInt('0x' + bytesToHex(sig.slice(1, 33))), s = BigInt('0x' + bytesToHex(sig.slice(33, 65)));
  const raw = concatBytes(Uint8Array.of(2), rlp([...fields, yParity, r, s]));
  return { raw: '0x' + bytesToHex(raw), hash: '0x' + bytesToHex(keccak_256(raw)) };
}
// ---------- ERC-20 ----------
const word = (hex) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');
export const erc20 = {
  transfer: (to, amount) => '0xa9059cbb' + word(to) + word(BigInt(amount).toString(16)),
  balanceOf: (owner) => '0x70a08231' + word(owner),
  approve: (spender, amount) => '0x095ea7b3' + word(spender) + word(BigInt(amount).toString(16)),
  allowance: (owner, spender) => '0xdd62ed3e' + word(owner) + word(spender),
  symbol: '0x95d89b41', decimals: '0x313ce567',
  // symbol() returns a string, or bytes32 on some old tokens
  decodeString(hex) {
    const b = hexToBytes(hex.replace(/^0x/, ''));
    if (b.length === 32) return new TextDecoder().decode(b).replace(/\0+$/, '');
    if (b.length < 64) return '';
    const len = Number(BigInt('0x' + bytesToHex(b.slice(32, 64))));
    return new TextDecoder().decode(b.slice(64, 64 + Math.min(len, 32)));
  },
  // the recipient and amount of an ERC-20 transfer, read back for the review screen
  decodeTransfer(data) {
    if (!data.startsWith('0xa9059cbb') || data.length !== 138) return null;
    return { to: checksum('0x' + data.slice(34, 74)), amount: BigInt('0x' + data.slice(74)) };
  },
};

// ---------- ERC-721 ----------
export const erc721 = {
  ownerOf: (id) => '0x6352211e' + word(BigInt(id).toString(16)),
  tokenURI: (id) => '0xc87b56dd' + word(BigInt(id).toString(16)),
  name: '0x06fdde03',
  safeTransferFrom: (from, to, id) => '0x42842e0e' + word(from) + word(to) + word(BigInt(id).toString(16)),
};

// What a website's contract call does, for the approval screen.
const MAX_HALF = 1n << 255n;
export function decodeCall(data) {
  if (!data || data === '0x') return { kind: 'plain' };
  const sel = data.slice(0, 10).toLowerCase(), arg = (i) => data.slice(10 + 64 * i, 74 + 64 * i);
  const addr = (i) => checksum('0x' + arg(i).slice(24)), num = (i) => BigInt('0x' + (arg(i) || '0'));
  try {
    if (sel === '0x095ea7b3' && data.length >= 138) { const amount = num(1); return { kind: 'approve', spender: addr(0), amount, unlimited: amount >= MAX_HALF }; }
    if (sel === '0xa22cb465' && data.length >= 138) return { kind: 'approveAll', operator: addr(0), on: num(1) !== 0n };
    if (sel === '0xa9059cbb' && data.length >= 138) return { kind: 'transfer', to: addr(0), amount: num(1) };
    if (sel === '0x23b872dd' && data.length >= 202) return { kind: 'transferFrom', from: addr(0), to: addr(1), amount: num(2) };
    if ((sel === '0x42842e0e' || sel === '0xb88d4fde') && data.length >= 202) return { kind: 'nftTransfer', from: addr(0), to: addr(1), id: num(2) };
    if (sel === '0x39509351' || sel === '0xd505accf') return { kind: 'allowance+' };
  } catch { /* fall through */ }
  return { kind: 'call', selector: sel };
}

// ---------- EIP-712 typed data (eth_signTypedData_v4) ----------
const DOMAIN_FIELDS = [['name', 'string'], ['version', 'string'], ['chainId', 'uint256'], ['verifyingContract', 'address'], ['salt', 'bytes32']];
function typesOf(typed) {
  const types = { ...typed.types };
  if (!types.EIP712Domain) types.EIP712Domain = DOMAIN_FIELDS.filter(([k]) => typed.domain?.[k] !== undefined).map(([name, type]) => ({ name, type }));
  return types;
}
function encodeType(primary, types) {
  const deps = new Set();
  const walk = (t) => { const base = t.replace(/(\[\d*\])+$/, ''); if (deps.has(base) || !types[base]) return; deps.add(base); types[base].forEach((f) => walk(f.type)); };
  walk(primary); deps.delete(primary);
  return [primary, ...[...deps].sort()].map((t) => `${t}(${types[t].map((f) => `${f.type} ${f.name}`).join(',')})`).join('');
}
const pad32 = (b) => { const o = new Uint8Array(32); o.set(b, 32 - b.length); return o; };
const int256 = (v) => { let n = BigInt(v); if (n < 0n) n += 1n << 256n; return hexToBytes(n.toString(16).padStart(64, '0')); };
const asBytes = (v) => { if (typeof v !== 'string') return Uint8Array.from(v); const h = v.replace(/^0x/, ''); return hexToBytes(h.length % 2 ? '0' + h : h); };
function encodeValue(type, v, types) {
  if (types[type]) return hashStruct(type, v, types);
  const arr = type.match(/^(.*)\[(\d*)\]$/);
  if (arr) { if (!Array.isArray(v)) throw new Error('expected array for ' + type); return keccak_256(concatBytes(...v.map((x) => encodeValue(arr[1], x, types)))); }
  if (type === 'string') return keccak_256(utf8ToBytes(String(v)));
  if (type === 'bytes') return keccak_256(asBytes(v));
  if (type === 'bool') return int256(v === true || v === 'true' || v === 1 ? 1 : 0);
  if (type === 'address') { if (!/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Error('bad address ' + v); return pad32(hexToBytes(v.slice(2))); }
  if (/^u?int\d*$/.test(type)) return int256(typeof v === 'number' ? BigInt(v) : v);
  const bn = type.match(/^bytes(\d+)$/);
  if (bn) { const b = asBytes(v), o = new Uint8Array(32); if (b.length > +bn[1]) throw new Error('too long for ' + type); o.set(b); return o; }
  throw new Error('unknown type ' + type);
}
function hashStruct(type, v, types) {
  return keccak_256(concatBytes(keccak_256(utf8ToBytes(encodeType(type, types))), ...types[type].map((f) => encodeValue(f.type, v?.[f.name], types))));
}
export function typedDataHash(typed) {
  const types = typesOf(typed);
  const parts = [Uint8Array.of(0x19, 1), hashStruct('EIP712Domain', typed.domain || {}, types)];
  if (typed.primaryType !== 'EIP712Domain') parts.push(hashStruct(typed.primaryType, typed.message, types));
  return keccak_256(concatBytes(...parts));
}
const rsv = (sig) => '0x' + bytesToHex(concatBytes(sig.slice(1), Uint8Array.of(27 + sig[0])));
export const signTypedData = (priv, typed) => rsv(secp256k1.sign(typedDataHash(typed), priv, { prehash: false, format: 'recovered' }));

// personal_sign (EIP-191). Takes text or raw bytes.
export function personalSign(priv, message) {
  const m = typeof message === 'string' ? utf8ToBytes(message) : message;
  const sig = secp256k1.sign(keccak_256(concatBytes(utf8ToBytes(`\x19Ethereum Signed Message:\n${m.length}`), m)), priv, { prehash: false, format: 'recovered' });
  return '0x' + bytesToHex(concatBytes(sig.slice(1), Uint8Array.of(27 + sig[0])));
}

// Nobody holds the key for this address: what goes in never comes out.
export const DEAD = '0x000000000000000000000000000000000000dEaD';

export function ethRpc(url, fetchFn = (...a) => fetch(...a)) {
  let id = 0;
  const call = async (method, params = []) => {
    const r = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    if (!r.ok) throw new Error(`rpc ${r.status}`);
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || 'rpc error');
    return j.result;
  };
  return {
    chainId: async () => BigInt(await call('eth_chainId')),
    balance: async (a) => BigInt(await call('eth_getBalance', [a, 'latest'])),
    nonce: async (a, tag = 'latest') => BigInt(await call('eth_getTransactionCount', [a, tag])),
    fees: async () => {
      const [blk, tip] = await Promise.all([call('eth_getBlockByNumber', ['latest', false]), call('eth_maxPriorityFeePerGas').catch(() => '0x3b9aca00')]);
      const base = BigInt(blk.baseFeePerGas || '0x0'), t = BigInt(tip);
      return { maxPriorityFeePerGas: t, maxFeePerGas: base * 2n + t };
    },
    send: (raw) => call('eth_sendRawTransaction', [raw]),
    call: (to, data) => call('eth_call', [{ to, data }, 'latest']),
    estimateGas: async (tx) => BigInt(await call('eth_estimateGas', [{ from: tx.from, to: tx.to, value: '0x' + BigInt(tx.value || 0).toString(16), data: tx.data || '0x' }])),
    tokenBalance: async (token, owner) => BigInt((await call('eth_call', [{ to: token, data: erc20.balanceOf(owner) }, 'latest'])) || '0x0'),
    tokenInfo: async (token) => {
      const [s, d] = await Promise.all([call('eth_call', [{ to: token, data: erc20.symbol }, 'latest']), call('eth_call', [{ to: token, data: erc20.decimals }, 'latest'])]);
      const decimals = Number(BigInt(d || '0x0'));
      if (!d || d === '0x' || decimals > 36) throw new Error('not an ERC-20 token');
      return { sym: erc20.decodeString(s).replace(/[^\x20-\x7e]/g, '').slice(0, 11) || 'TOKEN', decimals };
    },
    receipt: (h) => call('eth_getTransactionReceipt', [h]),
    allowance: async (token, owner, spender) => BigInt((await call('eth_call', [{ to: token, data: erc20.allowance(owner, spender) }, 'latest'])) || '0x0'),
    code: (a) => call('eth_getCode', [a, 'latest']),
    // OP-stack chains (Base) also charge for posting the tx to Ethereum: ask the chain's fee oracle for the most it can be
    l1FeeBound: async (size) => BigInt((await call('eth_call', [{ to: '0x420000000000000000000000000000000000000F', data: '0xf1c7a58b' + BigInt(size).toString(16).padStart(64, '0') }, 'latest'])) || '0x0'),
  };
}
