# Void Wallet (v0.5.0)

A Chrome extension wallet for Solana, Ethereum and Bitcoin, with post-quantum keys and an exposed-key shield.

> **Not audited.** Mainnet is real money, and a bug can lose it. Mainnet stays off until you turn it on,
> and each send is capped (default $100, adjustable up to $10k or off). Start with amounts you can afford to lose.

## Install
1. Unzip `void-wallet.zip`. Make sure `manifest.json` is directly inside the folder you pick, not in a nested folder.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose that folder.

## Networks
| | Testnet (default) | Mainnet (opt-in) |
|---|---|---|
| Solana | devnet | mainnet-beta |
| Ethereum | Sepolia | Ethereum mainnet |
| Bitcoin | signet | Bitcoin mainnet |

To turn on mainnet, go to **SET → network**, tick the box, then hold the button. Each network keeps its own log, address book and tokens.

The public Solana mainnet node is slow and rate-limited. For daily use, paste your own RPC URL (Helius, QuickNode, Triton…) under **SET → own node**.
The wallet checks the genesis hash or chain id before it uses that node.

## What it does
| Part | How |
|---|---|
| Recovery phrase | 24-word BIP-39 phrase. Import takes 12 or 24 words, or 2 of 3 shards |
| Vault | Argon2id (64 MiB, 3 passes) + XChaCha20-Poly1305. Only ciphertext is stored |
| Solana | SLIP-10 `m/44'/501'/0'/0'`, the same address as Phantom. SOL, plus SPL tokens on Token and Token-2022 (the recipient's token account is opened automatically) |
| Ethereum | BIP-32 `m/44'/60'/0'/0/i`. ETH plus ERC-20 (USDC, USDT and DAI built in; add others by contract address) |
| Bitcoin | BIP-84 native SegWit (`bc1q…`). A fresh receive address each time, change to a fresh address, fee from mempool.space |
| Post-quantum keys | ML-DSA-65 and ML-KEM-768, derived from the phrase. A signed proof file links them to your SOL, ETH and BTC addresses |
| Shield | ETH: once the key has signed on-chain, moves tokens and ETH to the next unused key. BTC: sweeps coins sitting on addresses that have already spent. SOL: flagged only (see limits) |
| Before you sign | Each send is simulated on the node first (Solana `simulateTransaction`, Ethereum `eth_estimateGas`). Also checks the address, flags first-time and lookalike addresses, warns on unknown tokens, and on mainnet checks the USD send limit |
| Quick amounts | $5 · $20 · $100 · $500 · $2k · $10k buttons fill the amount on mainnet. You can always type any amount |
| Send limit | A per-send USD cap on mainnet: $100 (default), $500, $2k, $10k or off. Turning it off needs a tick and a hold; sends over $1,000 still get a warning. Fees are per send, so one big send costs no more than a small one |
| Swaps (mainnet) | Solana: SOL ↔ Solana tokens via Jupiter. Ethereum: ETH ↔ ERC-20 via KyberSwap. Each swap transaction is checked before you sign: Jupiter swaps may only call Jupiter, token and system programs; KyberSwap swaps must go to its known router; approvals are for the exact amount, never unlimited. Same-chain only, no bridges |
| NFTs | Solana NFTs listed by themselves (DAS if your node has it, else on-chain metadata). Ethereum ERC-721 added by contract and id. Pictures are off until you turn them on, because they load from each NFT's server. Programmable and compressed NFTs are shown but can't be sent yet |
| Websites | Pages can find Void as a Solana wallet (Wallet Standard) and an Ethereum wallet (EIP-1193, announced via EIP-6963). Every connect and signature opens an approval window. Solana transactions are simulated and show your balance changes; Ethereum transactions are simulated and decoded. Known drainer patterns (assigning your account away, changing a token account's owner) are blocked; approvals, permits and "approve all NFTs" get red warnings; a sign-in message for a different site is blocked. Disconnect sites under SET → connected sites |
| Quantum vault (SOL) | SOL held behind one-time hash-based keys ([program/](program/README.md)), not behind your Solana address's curve key. Each vault's key comes from your phrase. Withdrawing signs once with that vault's key, pays the recipient and seals the change in the next vault; the old vault is retired and anything sent to it later can be forwarded on. A signed send that didn't land can only be resent exactly as signed, even from another device. The vault door animates what's happening: sealed, signing (dial spins), opening (bolts pull, wheel turns, door swings) and sealing again |
| Auto-lock | 5, 15 or 60 minutes. The unlocked key lives in `chrome.storage.session` and is gone when the browser closes |

## Limits
- **Not audited.** Treat mainnet as a beta.
- No chain accepts post-quantum signatures for normal accounts yet. The PQ keys and proof are ready for when one does.
- A Solana address *is* its public key, so the shield can't hide it. Use the quantum vault for SOL you hold.
- The vault program is unaudited and must be deployed once per network (devnet first). Whoever holds its upgrade key could replace it, so make it final only after an audit. Vault spends need the regular SOL account to pay a tiny fee, so 0.01 SOL stays outside. Tokens can't go in the vault yet, only SOL.
- Ethereum moves leave a few cents of ETH behind on the old key, because gas has to be reserved at the worst-case price.
- Prices come from CoinGecko. If there's no price, a mainnet send is blocked rather than sent unchecked.
- Swaps use outside services (Jupiter, KyberSwap) to find routes; they see your address and the swap. Jupiter's keyless host is free but rate-limited; a free key from developers.jup.ag goes in SET → swap settings.
- No cross-chain swaps on purpose: they need bridges, the most-hacked part of crypto (the swap screen explains this to users).
- Not built yet: Bitcoin connections to websites, ERC-1155 NFTs, sending programmable or compressed Solana NFTs.

## Develop
- `npm install`
- `npm test`: unit and chain tests. They check:
  - matches against @solana/web3.js, ethers, bitcoinjs and the SLIP-10 and BIP-84 vectors
  - SPL sends executed on the real Token and Token-2022 programs (LiteSVM)
  - Bitcoin signatures verified with libsecp256k1
  - the vault's one-time signer matches the solana-winternitz 0.3.0 crate byte for byte
  - the compiled vault program (`program/dist/void_vault.so`) in LiteSVM: open, spend, forward, and forged, replayed and overdrawn spends refused
- `npm run zip`: builds `dist/` and `void-wallet.zip`
- `npm run e2e`: the full flow in Chromium on testnet and mainnet, including swaps, NFTs and a test website, against these nodes:
  - Solana sends go to LiteSVM and really execute.
  - The Ethereum mock checks signer, nonce and balances.
  - The Bitcoin mock verifies every input signature.
