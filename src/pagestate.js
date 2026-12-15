// What a website may see: the current network, and this wallet's addresses only if the site is connected.
import { base58 } from '@scure/base';
import { NETS } from './net.js';

export const solChain = (net) => (net === 'main' ? 'solana:mainnet' : 'solana:devnet');
export const ethChainHex = (net) => '0x' + NETS[net].eth.chainId.toString(16);

export function snapshot(origin, { pub, sites, settings }) {
  const net = settings?.net === 'main' ? 'main' : 'test', site = sites?.[origin] || {}, p = pub?.[net];
  return {
    net,
    eth: { chainId: ethChainHex(net), accounts: site.eth && p?.eth ? [p.eth.toLowerCase()] : [] },
    sol: { chain: solChain(net), accounts: site.sol && p?.sol ? [{ address: p.sol, pk: [...base58.decode(p.sol)] }] : [] },
  };
}
export const readState = async () => chrome.storage.local.get(['pub', 'sites', 'settings']);
// Websites may connect over https, or plain http on this computer only.
export const allowedOrigin = (o) => /^https:\/\/[^/]+$/.test(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
