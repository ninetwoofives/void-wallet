// Website signing, swaps and NFT parsing, checked against @solana/web3.js and ethers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, AddressLookupTableAccount, Transaction } from '@solana/web3.js';
import { TypedDataEncoder, verifyTypedData, verifyMessage, Wallet, Interface, MaxUint256 } from 'ethers';
import { base58 } from '@scure/base';
import * as C from '../src/core.js';
import * as S from '../src/sol.js';
import * as E from '../src/eth.js';
import { parseMetadata, metadataPda, gateway, nftMeta } from '../src/nft.js';

const seed = C.seedOf('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');
const solPriv = C.solPriv(seed, 0), me = S.solAddress(solPriv);
const bh = base58.encode(new Uint8Array(32).fill(7));

test('v0 transaction with a lookup table: parse + sign matches web3.js', async () => {
  const rnd = () => new PublicKey(S.solAddress(C.randomBytes(32)));
  const other = { publicKey: rnd() }, table = rnd(), inTable = rnd();
  const lut = new AddressLookupTableAccount({ key: table, state: { deactivationSlot: 2n ** 64n - 1n, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, authority: undefined, addresses: [inTable] } });
  const msg = new TransactionMessage({ payerKey: new PublicKey(me), recentBlockhash: bh, instructions: [
    SystemProgram.transfer({ fromPubkey: new PublicKey(me), toPubkey: inTable, lamports: 5000 }),
    SystemProgram.transfer({ fromPubkey: other.publicKey, toPubkey: new PublicKey(me), lamports: 7 }),
  ] }).compileToV0Message([lut]);
  const vtx = new VersionedTransaction(msg);
  const bytes = vtx.serialize();
  const t = S.parseTx(bytes);
  assert.equal(t.version, 0); assert.equal(t.nSig, 2); assert.equal(t.keys[0], me); assert.equal(t.lookups.length, 1);
  assert.equal(t.ixs.length, 2); assert.equal(t.ixs[0].program, S.PROGRAM.system); assert.equal(t.ixs[0].accounts[1], null); // address comes from the table
  const { tx } = S.signWireTx(bytes, solPriv);
  const back = VersionedTransaction.deserialize(tx);
  assert.ok(await verify(back.signatures[0], back.message.serialize(), me));
  assert.deepEqual([...back.signatures[1]], new Array(64).fill(0)); // the other signer's slot is untouched
});

test('legacy transaction from web3.js: parse + sign', async () => {
  const tx = new Transaction({ feePayer: new PublicKey(me), recentBlockhash: bh }).add(SystemProgram.transfer({ fromPubkey: new PublicKey(me), toPubkey: new PublicKey(S.solAddress(C.randomBytes(32))), lamports: 1000 }));
  const bytes = new Uint8Array(await tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
  const t = S.parseTx(bytes);
  assert.equal(t.version, 'legacy'); assert.equal(t.blockhash, bh);
  const signed = await Transaction.from(S.signWireTx(bytes, solPriv).tx);
  assert.equal(await signed.verifySignatures(), true);
});

test('drainer patterns are flagged', () => {
  const assign = { programId: S.PROGRAM.system, keys: [{ pubkey: me, isSigner: true, isWritable: true }], data: Uint8Array.of(1, 0, 0, 0, ...new Uint8Array(32).fill(9)) };
  const ata = S.ataOf(me, S.PROGRAM.system);
  const setAuth = { programId: S.PROGRAM.token, keys: [{ pubkey: ata, isSigner: false, isWritable: true }, { pubkey: me, isSigner: true, isWritable: false }], data: Uint8Array.of(6, 2, 1, ...new Uint8Array(32).fill(3)) };
  const approve = { programId: S.PROGRAM.token, keys: [{ pubkey: ata, isSigner: false, isWritable: true }, { pubkey: S.solAddress(C.randomBytes(32)), isSigner: false, isWritable: false }, { pubkey: me, isSigner: true, isWritable: false }], data: Uint8Array.of(4, 1, 0, 0, 0, 0, 0, 0, 0) };
  const wire = (ixs) => { const m = S.compileMessage(me, ixs, bh); return S.signMessage(solPriv, m).tx; };
  assert.deepEqual(S.inspectTx(S.parseTx(wire([assign])), me).block, ['hands your account to a program (assign)']);
  assert.deepEqual(S.inspectTx(S.parseTx(wire([setAuth])), me).block, ['gives away control of one of your token accounts']);
  const a = S.inspectTx(S.parseTx(wire([approve])), me);
  assert.deepEqual(a.block, []); assert.deepEqual(a.warn, ['lets someone else spend your tokens (approve)']);
  const plain = S.inspectTx(S.parseTx(wire([S.ix.transfer(me, S.solAddress(C.randomBytes(32)), 5n)])), me);
  assert.deepEqual(plain, { programs: ['system'], block: [], warn: [] });
  assert.throws(() => S.parseTx(Uint8Array.of(1, 2, 3)));
});

test('EIP-712 hash and signature match ethers (Permit, nested structs, arrays)', () => {
  const priv = C.ethPriv(seed, 0), w = new Wallet('0x' + C.bytesToHex(priv));
  const cases = [
    { domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' }, primaryType: 'Permit',
      types: { Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
      message: { owner: w.address, spender: '0x000000000022D473030F116dDEE9F6B43aC78BA3', value: '115792089237316195423570985008687907853269984665640564039457584007913129639935', nonce: 0, deadline: '0x6553f100' } },
    { domain: { name: 'Ether Mail', version: '1', chainId: 11155111, verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC', salt: '0x' + 'ab'.repeat(32) }, primaryType: 'Mail',
      types: { Person: [{ name: 'name', type: 'string' }, { name: 'wallets', type: 'address[]' }], Mail: [{ name: 'from', type: 'Person' }, { name: 'to', type: 'Person[]' }, { name: 'contents', type: 'string' }, { name: 'tag', type: 'bytes4' }, { name: 'blob', type: 'bytes' }, { name: 'neg', type: 'int64' }, { name: 'ok', type: 'bool' }] },
      message: { from: { name: 'Cow', wallets: ['0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826'] }, to: [{ name: 'Bob', wallets: [] }, { name: 'Ann', wallets: ['0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB', '0xB0B0b0b0b0b0B000000000000000000000000000'] }], contents: 'Hello, Bob!', tag: '0xdeadbeef', blob: '0x0102', neg: -5, ok: true } },
  ];
  for (const c of cases) {
    const types = Object.fromEntries(Object.entries(c.types).filter(([k]) => k !== 'EIP712Domain'));
    assert.equal('0x' + C.bytesToHex(E.typedDataHash(c)), TypedDataEncoder.hash(c.domain, types, c.message));
    assert.equal(verifyTypedData(c.domain, types, c.message, E.signTypedData(priv, c)), w.address);
  }
});

test('personal_sign over bytes, and call decoding', () => {
  const priv = C.ethPriv(seed, 0), addr = E.ethAddress(priv);
  const raw = Uint8Array.of(0, 1, 2, 250);
  assert.equal(verifyMessage(raw, E.personalSign(priv, raw)), addr);
  const i = new Interface(['function approve(address,uint256)', 'function setApprovalForAll(address,bool)', 'function safeTransferFrom(address,address,uint256)']);
  const sp = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
  assert.deepEqual(E.decodeCall(i.encodeFunctionData('approve', [sp, MaxUint256])), { kind: 'approve', spender: sp, amount: MaxUint256, unlimited: true });
  assert.equal(E.decodeCall(i.encodeFunctionData('approve', [sp, 5n])).unlimited, false);
  assert.deepEqual(E.decodeCall(i.encodeFunctionData('setApprovalForAll', [sp, true])), { kind: 'approveAll', operator: sp, on: true });
  assert.equal(E.erc721.safeTransferFrom(addr, sp, 7n), i.encodeFunctionData('safeTransferFrom', [addr, sp, 7n]));
  assert.equal(E.erc20.approve(sp, 9n), i.encodeFunctionData('approve', [sp, 9n]));
  assert.deepEqual(E.decodeCall('0x12345678'), { kind: 'call', selector: '0x12345678' });
});

test('NFT metadata parsing and gateways', async () => {
  const str = (s, pad) => { const b = new TextEncoder().encode(s.padEnd(pad, '\0')); const o = new Uint8Array(4 + b.length); new DataView(o.buffer).setUint32(0, b.length, true); o.set(b, 4); return o; };
  const bytes = Uint8Array.from([4, ...new Uint8Array(64), ...str('Void #1', 32), ...str('VOID', 10), ...str('ipfs://bafy/1.json', 200), 1, 2, 3]);
  assert.deepEqual(parseMetadata(bytes), { name: 'Void #1', symbol: 'VOID', uri: 'ipfs://bafy/1.json' });
  assert.equal(gateway('ipfs://bafy/1.json'), 'https://ipfs.io/ipfs/bafy/1.json');
  assert.equal(gateway('ar://abc'), 'https://arweave.net/abc');
  assert.equal(gateway('http://plain.example/x'), '');
  assert.equal(gateway('javascript:alert(1)'), '');
  const MP = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
  const ref = await PublicKey.findProgramAddress([new TextEncoder().encode('metadata'), MP.toBytes(), new PublicKey(S.PROGRAM.token).toBytes()], MP);
  const pda = (ref[0] ?? ref).toBase58();
  assert.equal(metadataPda(S.PROGRAM.token), pda);
  const onchain = 'data:application/json;base64,' + Buffer.from(JSON.stringify({ name: 'On chain', image: 'data:image/svg+xml;base64,PHN2Zz4=' })).toString('base64');
  assert.deepEqual(await nftMeta(onchain), { name: 'On chain', image: '' }); // svg data images are dropped
});

async function verify(sig, msg, addr) {
  const { ed25519 } = await import('@noble/curves/ed25519.js');
  return ed25519.verify(sig, msg, base58.decode(addr));
}

test('swap constants are well-formed', async () => {
  const SW = await import('../src/swap.js');
  assert.ok(E.validEthAddress(SW.ETH_NATIVE) && E.checksum(SW.ETH_NATIVE) === SW.ETH_NATIVE);
  assert.ok(E.validEthAddress(SW.KYBER_ROUTER) && E.checksum(SW.KYBER_ROUTER) === SW.KYBER_ROUTER);
  assert.ok(S.validSolAddress(SW.JUP_PROGRAM) && S.validSolAddress(SW.WSOL));
});
