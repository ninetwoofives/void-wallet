// NFTs: Solana (DAS when the node has it, else token accounts + Metaplex metadata) and Ethereum ERC-721 added by hand.
import { base58 } from '@scure/base';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { findPda, PROGRAM } from './sol.js';
import { erc721 } from './eth.js';

export const METADATA_PROGRAM = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s';
export const metadataPda = (mint) => findPda([utf8ToBytes('metadata'), base58.decode(METADATA_PROGRAM), base58.decode(mint)], METADATA_PROGRAM);

// Metaplex Token Metadata account: key, update authority, mint, then name / symbol / uri as u32-length strings.
export function parseMetadata(bytes) {
  let p = 1 + 32 + 32;
  const str = (max) => {
    const n = new DataView(bytes.buffer, bytes.byteOffset + p).getUint32(0, true); p += 4;
    if (n > max) throw new Error('bad metadata');
    const s = new TextDecoder().decode(bytes.slice(p, p + n)).replace(/\0+$/, '').trim(); p += n; return s;
  };
  return { name: str(64), symbol: str(32), uri: str(400) };
}

// ipfs:// and ar:// to https gateways. Anything that is not https is dropped.
export function gateway(uri) {
  if (!uri) return '';
  if (uri.startsWith('ipfs://')) return 'https://ipfs.io/ipfs/' + uri.slice(7).replace(/^ipfs\//, '');
  if (uri.startsWith('ar://')) return 'https://arweave.net/' + uri.slice(5);
  return /^https:\/\//.test(uri) ? uri : '';
}

const SENDABLE = new Set(['V1_NFT', 'LEGACY_NFT', 'V2_NFT', 'NonFungible']);
export async function solNfts(rpc, owner) {
  try {
    const r = await rpc.call('getAssetsByOwner', { ownerAddress: owner, page: 1, limit: 200, displayOptions: { showFungible: false } });
    return (r.items || []).filter((a) => a.interface !== 'FungibleToken' && a.interface !== 'FungibleAsset' && !a.burnt).map((a) => {
      const compressed = !!a.compression?.compressed, frozen = !!a.ownership?.frozen;
      const why = compressed ? 'compressed' : a.interface === 'ProgrammableNFT' ? 'programmable' : a.interface === 'MplCoreAsset' ? 'core asset' : frozen ? 'frozen' : !SENDABLE.has(a.interface) ? a.interface : '';
      return {
        id: 'sol:' + a.id, chain: 'sol', mint: a.id, name: a.content?.metadata?.name || a.id.slice(0, 6), collection: a.grouping?.find((g) => g.group_key === 'collection')?.group_value || '',
        image: gateway(a.content?.links?.image || a.content?.files?.[0]?.uri || ''), uri: gateway(a.content?.json_uri || ''),
        program: a.token_info?.token_program || PROGRAM.token, sendable: !why, why,
      };
    });
  } catch { /* node has no DAS: read token accounts */ }
  const toks = (await rpc.tokens(owner)).filter((t) => t.decimals === 0 && t.balance === 1n);
  if (!toks.length) return [];
  const metas = await rpc.multi(toks.map((t) => metadataPda(t.mint)));
  return toks.map((t, i) => {
    let md = null; try { if (metas[i] && metas[i].owner === METADATA_PROGRAM) md = parseMetadata(metas[i].data); } catch { /* unreadable */ }
    if (!md) return null;
    return { id: 'sol:' + t.mint, chain: 'sol', mint: t.mint, name: md.name || t.mint.slice(0, 6), collection: md.symbol, image: '', uri: gateway(md.uri), program: t.program, sendable: !t.frozen, why: t.frozen ? 'frozen · programmable' : '' };
  }).filter(Boolean);
}

// ERC-721 the user added by contract + id. Checks it is theirs.
export async function ethNft(rpc, contract, id, owner) {
  const own = await rpc.call(contract, erc721.ownerOf(id)).catch(() => '0x');
  if (!own || own.length < 66) throw new Error('not an ERC-721 token id');
  if (('0x' + own.slice(-40)).toLowerCase() !== owner.toLowerCase()) throw new Error('that NFT is not in this wallet');
  let uri = '';
  try { const h = await rpc.call(contract, erc721.tokenURI(id)); uri = decodeAbiString(h); } catch { /* no uri */ }
  if (uri.includes('{id}')) uri = uri.replace('{id}', BigInt(id).toString(16).padStart(64, '0'));
  return { id: `eth:${contract.toLowerCase()}:${id}`, chain: 'eth', contract, tokenId: String(id), name: `#${id}`, image: '', uri: gateway(uri), sendable: true, why: '' };
}
function decodeAbiString(hex) {
  const h = hex.replace(/^0x/, ''); if (h.length < 128) return '';
  const len = parseInt(h.slice(64, 128), 16);
  return new TextDecoder().decode(Uint8Array.from(h.slice(128, 128 + len * 2).match(/../g) || [], (x) => parseInt(x, 16)));
}

// The JSON behind an NFT's uri, for its name and picture. data: URIs (on-chain art) are read without a request.
export async function nftMeta(uri, fetchFn = (...a) => fetch(...a)) {
  let j;
  if (uri.startsWith('data:application/json')) {
    const body = uri.slice(uri.indexOf(',') + 1);
    j = JSON.parse(uri.includes(';base64,') ? atob(body) : decodeURIComponent(body));
  } else {
    if (!uri) return {};
    const r = await fetchFn(uri, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok) throw new Error('metadata ' + r.status);
    j = await r.json();
  }
  const img = typeof j.image === 'string' ? j.image : '';
  return { name: typeof j.name === 'string' ? j.name.slice(0, 60) : '', image: img.startsWith('data:image/') && !img.startsWith('data:image/svg') ? img : gateway(img) };
}
