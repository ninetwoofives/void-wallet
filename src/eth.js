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

// personal_sign (EIP-191), used to bind the post-quantum key to this address
export function personalSign(priv, message) {
  const m = utf8ToBytes(message);
  const sig = secp256k1.sign(keccak_256(concatBytes(utf8ToBytes(`\x19Ethereum Signed Message:\n${m.length}`), m)), priv, { prehash: false, format: 'recovered' });
  return '0x' + bytesToHex(concatBytes(sig.slice(1), Uint8Array.of(27 + sig[0])));
}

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
  };
}
