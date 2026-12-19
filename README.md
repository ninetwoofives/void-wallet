<p align="center"><img src="assets/logo.svg" width="160" alt="Void Wallet logo"></p>

# Void Wallet (v0.11.4)

> [!WARNING]
> **Unaudited. Use only what you can afford to lose.** No outside security review has been done yet.
> Mainnet is real money, and a bug can lose it. Mainnet stays off until you turn it on, and each send
> is capped (default $100, adjustable up to $10k or off). Found a security bug? See [SECURITY.md](SECURITY.md).

A Chrome extension wallet for Solana, Bitcoin and seven EVM chains (Ethereum, Base, BNB Chain, HyperEVM,
Robinhood Chain, Arc, Ink), with post-quantum keys, a quantum vault for Solana and an exposed-key shield.

## Install
1. Unzip `void-wallet.zip`. Make sure `manifest.json` is directly inside the folder you pick, not in a nested folder.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose that folder.
4. Pin Void and open it. **CREATE WALLET** opens in its own tab, so clicking elsewhere (to write the words down) doesn't close it. If a window closes mid-way anyway, open Void again within 30 minutes: you're back on the same step, with the same words. That progress is held in memory only (`chrome.storage.session`) and cleared once the vault is sealed.

## Networks
| | Testnet (default) | Mainnet (opt-in) |
|---|---|---|
| Solana | devnet | mainnet-beta |
| Ethereum | Sepolia | Ethereum mainnet |
| Base | Base Sepolia (84532) | Base (8453) |
| BNB Chain | BNB testnet (97) | BNB Chain (56) |
| HyperEVM (HYPE) | HyperEVM testnet (998) | HyperEVM (999) |
| Robinhood Chain | Robinhood testnet (46630) | Robinhood Chain (4663) |
| Arc (Circle) | Arc testnet (5042002) | Arc (5042) |
| Ink (Kraken) | Ink Sepolia (763373) | Ink (57073) |
| Bitcoin | signet | Bitcoin mainnet |

To turn on mainnet, go to **SET → network**, tick the box, then hold the button. Each network keeps its own log, address book and tokens.

Solana's own public mainnet node refuses browser extensions, so Void uses PublicNode's free Solana node (`solana-rpc.publicnode.com`) by default. It won't list token accounts, so Void reads the token accounts of known tokens (and any you've held) directly; a token it has never seen won't show until you add your own node. For daily use, paste your own RPC URL (Helius, QuickNode, Triton…) under **SET → own node**.
The wallet checks the genesis hash or chain id before it uses that node.

## What it does
| Part | How |
|---|---|
| Recovery phrase | 24-word BIP-39 phrase. Import takes 12 or 24 words, or 2 of 3 shards |
| Vault | Argon2id (64 MiB, 3 passes) + XChaCha20-Poly1305. Only ciphertext is stored |
| Solana | SLIP-10 `m/44'/501'/0'/0'`, the same address as Phantom. SOL, plus SPL tokens on Token and Token-2022 (the recipient's token account is opened automatically) |
| Ethereum | BIP-32 `m/44'/60'/0'/0/i`. ETH plus ERC-20 (USDC, USDT and DAI built in; add others by contract address) |
| Robinhood Chain · Arc · Ink | The same 0x key and address again. Robinhood Chain and Ink pay gas in ETH (Ink adds the same Ethereum data fee as Base). Arc pays gas in **USDC**: on Arc, USDC is the chain's own coin (18 decimals) and the token at 0x3600…0000 is the same money seen through a 6-decimal window, so the wallet shows it once and refuses to add the window as a second token. EURC is built in on Arc. Robinhood Chain's tokenized stocks can carry country or account restrictions set by their issuer, so some may not move freely |
| Base · BNB Chain · HyperEVM | The same 0x key and address as Ethereum. Native coin (ETH on Base, BNB, HYPE) plus tokens: USDC built in on each (and USDT on BNB, USDT0 on HyperEVM); add others by contract under SET → tokens, picking the chain. Base's extra Ethereum data fee is read from its fee oracle and counted. A chain only shows on HOME once it holds something. Because one key signs on all four chains, a signature on any of them exposes it on all; the shield moves funds on every one |
| Bitcoin | BIP-84 native SegWit (`bc1q…`). A fresh receive address each time, change to a fresh address, fee from mempool.space |
| Post-quantum keys | ML-DSA-65 and ML-KEM-768, derived from the phrase. A signed proof file links them to your SOL, ETH and BTC addresses |
| Shield | ETH: once the key has signed on-chain, moves tokens and ETH to the next unused key. BTC: sweeps coins sitting on addresses that have already spent. SOL: flagged only (see limits) |
| Before you sign | Each send is simulated on the node first (Solana `simulateTransaction`, Ethereum `eth_estimateGas`). Also checks the address, flags first-time and lookalike addresses, warns on unknown tokens, and on mainnet checks the USD send limit. With a limit set, a token with no fresh price (under 5 minutes old) can't be sent until you turn the limit off. Tokens sent to a token's own contract are blocked; other contract addresses get a warning |
| Quick amounts | $5 · $20 · $100 · $500 · $2k · $10k buttons fill the amount on mainnet. You can always type any amount |
| Send limit | A per-send USD cap on mainnet: $100 (default), $500, $2k, $10k or off. Turning it off needs a tick and a hold; sends over $1,000 still get a warning. Fees are per send, so one big send costs no more than a small one |
| Burn | Its own BURN tab: coins, tokens and NFTs in one list. Solana tokens and NFTs are burned by the token program (supply goes down); burning all of one closes its account and returns ~0.002 SOL rent. SOL goes to the incinerator (`1nc1nerator…`), ETH, ERC-20 and ERC-721 to `0x…dEaD`, BTC into an `OP_RETURN` output that can never be spent. Needs the word BURN typed and a hold; the send limit doesn't apply because nothing can be taken by anyone |
| Swaps (mainnet) | Solana: SOL ↔ Solana tokens via Jupiter. Ethereum, Base, BNB Chain, HyperEVM, Robinhood Chain and Arc: the chain's coin ↔ its tokens via KyberSwap (same router address on all six). Ink has no in-app swaps: KyberSwap doesn't serve it. Each swap transaction is checked before you sign: Jupiter swaps may only call Jupiter, token and system programs; KyberSwap swaps must go to its known router; approvals are for the exact amount, never unlimited. Same-chain only, no bridges |
| NFTs | Solana NFTs listed by themselves (DAS if your node has it, else on-chain metadata). Ethereum ERC-721 added by contract and id. Pictures are off until you turn them on, because they load from each NFT's server. Programmable and compressed NFTs are shown but can't be sent yet |
| Websites | Pages can find Void as a Solana wallet (Wallet Standard) and an Ethereum wallet (EIP-1193, announced via EIP-6963). Every connect and signature opens an approval window. Solana transactions are simulated and show your balance changes; Ethereum transactions are simulated and decoded. Known drainer patterns (assigning your account away, changing a token account's owner) are blocked; approvals, permits and "approve all NFTs" get red warnings; a sign-in message for a different site is blocked. Disconnect sites under SET → connected sites |
| Quantum vault | SOL and Solana tokens held behind one-time hash-based keys ([program/](program/README.md)), not behind your Solana address's curve key. One vault per wallet; every action signs once with key #n from your phrase and hands control to key #n+1. A signed action that didn't land can only be resent exactly as signed, even from another device. The vault is drawn as a black hole whose glowing disk is your balance: deposits spiral in, withdrawals leave on the jet, and a waiting withdrawal dims the disk ring by ring like a clock |
| Time lock | Set when the vault is made, enforced by the program: a daily instant amount per asset (none, 1, 10 or 100 test units; $100, $1k or $10k on mainnet). Anything bigger becomes a request that waits 24h, 72h or 7 days and can be cancelled while it waits. Up to 4 payouts waiting at once |
| Recovery code | Optional 12 words shown once when the vault is made and never stored. It can cancel every waiting request and move the vault to a new phrase, so a stolen phrase can be locked out before its withdrawals pay |
| Auto-seal | SET → auto-seal: keep $50 / $200 / $1k of SOL outside (0.5 / 2 / 10 SOL on testnet). Home shows "seal it" when you're over; one hold moves the rest in |
| Receive into the vault | RECV has a VAULT tab with the vault's address and QR code |
| Trade | TRADE tab: top, trending and most-traded Solana tokens, search by name, ticker or address, price with 5m/1h/6h/24h moves, market cap, liquidity, volume, holders and plain safety notes (verified, fixed supply, can't be frozen, liquidity, holder concentration). BUY and SELL open a Jupiter swap. Data from Jupiter's token API; token icons aren't loaded so no third-party image host sees you |
| Motion | Warp starfield, screens that fly in with a scan line, numbers that decode, glitch hover on buttons, a charging hold button, and black-hole changes that cross-fade with a shockwave. The vault door wears the black hole: spinning accretion ring and sparks around the door, a vortex with orbiting coins inside. SET → animations turns it off; the system's reduce-motion setting is respected |
| Black hole | Ray-traced live on the GPU (WebGL2): each pixel follows a light ray through curved spacetime, so the disk behind the hole bends over and under it, the photon ring and shadow sit where physics puts them, starlight is lensed, and the side spinning toward you is Doppler-brightened. The 20 moods are changes inside that simulation (jets, a pulsar beam, orbiting bodies, a star torn apart, gravitational-wave ripples, Hawking sparks…). Resolution and frame rate drop automatically on slow or software graphics; without WebGL2 the older CSS hole is used. |
| Auto-lock | 5, 15 or 60 minutes. The unlocked key lives in `chrome.storage.session` and is gone when the browser closes |

## Limits
- **Not audited.** Treat mainnet as a beta.
- No chain accepts post-quantum signatures for normal accounts yet. The PQ keys and proof are ready for when one does.
- A Solana address *is* its public key, so the shield can't hide it. Use the quantum vault for SOL you hold.
- The vault program is unaudited and must be deployed once per network (devnet first) with `bash program/deploy.sh devnet`; put the printed address in `src/net.js` (`sol.vault`) so users never see a setup step. Whoever holds its upgrade key could replace it, so make it final only after an audit. Vault actions need the regular SOL account to pay a tiny fee, so 0.01 SOL stays outside. Tokens leave the vault in two transactions (sign, then release with TransferChecked), so Token-2022 tokens with transfer fees work; tokens with transfer hooks don't yet. Losing both the phrase and the recovery code loses the vault.
- Ethereum moves leave a few cents of ETH behind on the old key, because gas has to be reserved at the worst-case price.
- Prices (mainnet) come from Pyth's price feed accounts on Solana, read through your own Solana node, so no price company sees you. Solana tokens without a fresh Pyth feed (BONK, for one) fall back to Jupiter's price API. DAI has no fresh Pyth feed on Solana, so its price is read from Chainlink's DAI / USD feed on Ethereum (`0xAed0c384…1ee9`), through your own Ethereum node, and used only if it updated in the last 3 hours. BNB's Pyth account on Solana is months stale too, so BNB uses Chainlink's BNB / USD feed on Ethereum (`0x14e613AC…540A`) the same way. HYPE has neither, so it is priced from a 1 HYPE → USDC quote on HyperEVM's own pools (KyberSwap), used only if the quote moves the price under 2%. If there's no price, a mainnet send is blocked rather than sent unchecked.
- Swaps use outside services (Jupiter, KyberSwap) to find routes; they see your address and the swap. Jupiter's keyless host is free but rate-limited; a free key from developers.jup.ag goes in SET → swap settings.
- Charts on TRADE come from GeckoTerminal (free, no key): candles from the token's busiest pool against SOL, USDC or USDT. Pools against anything else are ignored, because anyone can make a pool with a fake liquidity figure. Charts are display only; no amount you sign comes from them. GeckoTerminal sees which token you look at.
- Solana closed the devnet RPC faucet, so [ GET TEST SOL ] copies your address and opens https://faucet.solana.com.
- No cross-chain swaps on purpose: they need bridges, the most-hacked part of crypto (the swap screen explains this to users).
- Not built yet: Bitcoin connections to websites, ERC-1155 NFTs, sending programmable or compressed Solana NFTs.

## Develop
- `npm install`
- `npm test`: unit and chain tests. They check:
  - matches against @solana/web3.js, ethers, bitcoinjs and the SLIP-10 and BIP-84 vectors
  - SPL sends executed on the real Token and Token-2022 programs (LiteSVM)
  - Bitcoin signatures verified with libsecp256k1
  - the vault's one-time signer matches the solana-winternitz 0.3.0 crate byte for byte
  - the compiled vault program (`program/dist/void_vault.so`) in LiteSVM: create, instant SOL and token payouts, daily allowance reset, 24h requests, execute, cancel, recovery takeover, and forged, replayed, early and redirected actions refused
- `npm run zip`: builds `dist/` and `void-wallet.zip`
- `node preview/build.mjs`: builds `preview/dist/`, a web page that runs the real popup against pretend networks in the page (`preview/shim.js`; nothing leaves the page, the vault program is emulated without checking its one-time signatures)
- `npm run e2e`: the full flow in Chromium on testnet and mainnet, including swaps, NFTs and a test website, against these nodes:
  - Solana sends go to LiteSVM and really execute.
  - The Ethereum mock checks signer, nonce and balances.
  - The Bitcoin mock verifies every input signature.

### Coin pictures
Every coin shows a round picture. The main coins' pictures (SOL, ETH, BTC, BNB, HYPE, USDC, USDT, DAI, JUP, BONK) are built into the wallet, from Trust Wallet's MIT-licensed asset list, and are matched by the coin itself, never by a name a fake token could copy. Other tokens use the picture from Jupiter's token list, loaded from Jupiter's image host; SET → coin pictures from the web turns that off and shows a letter instead.

### Coin pages, selling and entry prices

Tap any coin on home to open its page: balance, value, price, a chart, and [ SELL ] [ BUY ] [ SEND ] [ RECEIVE ].
SELL picks how much (25% / 50% / 75% / ALL) and what you get back (the chain's own coin or USDC), shows an estimate,
then the usual review and hold-to-confirm. Selling and buying run on mainnet only.

For Solana tokens the page shows where you entered: the average price you paid, what it's worth now and your
profit or loss. Buys and sales made in Void are recorded as they happen; for coins bought elsewhere, Void reads the
token account's recent transactions once per session and works out what you paid (in USDC, or in SOL priced at
that hour from GeckoTerminal). Gifts and coin-for-coin swaps don't set an entry. Network fees are not counted.
The entry shows as a dotted line on the chart, with ▲ for buys and ▼ for sales.

### Bitcoin server

Bitcoin balances come from mempool.space. If it is busy or can't be reached, Void retries once and then uses
Blockstream's server (blockstream.info), which serves the same API. A server you type in SET is used alone.

### Tokens you bought elsewhere
The free mainnet node won't list every token a wallet holds. So Void looks at your last 25 transactions for tokens that arrived (a swap in Void, or a buy in another app like Axiom), remembers them, names them from Jupiter's verified list and prices them from Jupiter. Tokens you swap into inside Void are remembered straight away. With your own node (SET → node), every token shows without this. The free node also answers at most 10 accounts per request, so Void asks in groups of 10.

## Fees
Void Wallet charges one fee: **0.5% on swaps**. Sends, receives, burns, the vault and website signing are free.
The fee is shown on the swap review before you sign, and it's paid inside the swap transaction itself:
- **Solana (Jupiter):** taken from the token you receive and paid to the fee wallet's token account for that token. If the fee wallet has no account for that token, the swap has no fee.
- **EVM chains (KyberSwap):** taken from the token you pay with and sent to the fee address.

The wallet checks that each swap carries exactly this fee to exactly these addresses, or none, and refuses anything else.
The fee addresses live in `src/fee.js` (set: Solana `7XS3JXjYbxARyxnjAZShjkuMqfwoFyenLqeH7X8w4To8`, every EVM chain `0x9BfF076F90F2f98Ecf33De312941Aca23664d8cE`); leave one empty to turn the fee off on that side.
On Solana, Jupiter only pays the fee into a token account the fee wallet already has for the coin you receive (it refuses one for the coin you pay with). So the fee wallet should hold accounts for the coins people swap into most: wrapped SOL and USDC first.
Network fees (gas) and the swap pools' own fees are separate and go to the blockchain and the pools, not to Void Wallet.

## License
MIT. See [LICENSE](LICENSE).
