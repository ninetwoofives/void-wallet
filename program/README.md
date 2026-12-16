# Void vault program (v2)

SOL and Solana tokens held behind one-time, hash-based keys (DKKW25
target-sum Winternitz over Keccak-256, the `solana-winternitz` 0.3.0 crate).
A quantum computer that breaks ed25519 gets nothing here: no curve key
controls the vault.

One vault per wallet, at a program address derived from
`keccak("void-vault/v2/id" | first key | settings)`, so nobody can create it
first with looser settings. SOL sits in the vault account itself; tokens sit
in token accounts the vault owns. Each action is signed once by the current
key (#seq) and names the next key, which replaces it.

Settings fixed at creation: a daily **instant** amount per asset (up to 4),
a **time lock** (up to 30 days) for everything above it, and an optional
**recovery key** from a separate 12-word code.

- **create** `[0][key 41][bump][has_rec][recovery key 41][delay i64][n][n × (mint 32, daily u64)]`
- **spend** `[1][mode][amount 8][next key 41][signature 849]` – accounts: vault,
  destination, then for tokens the vault's token account and token program.
  Mode 0 is within today's allowance: SOL pays out at once, a token payout is
  recorded ready now. Mode 1 records a payout that is ready after the time lock.
  4 payout slots.
- **execute** `[2][slot]` – anyone, once a payout is ready. For tokens: vault
  token account, mint, token program, then any transfer-hook accounts. Pays
  with TransferChecked, so Token-2022 transfer-fee tokens work.
- **cancel** `[3][slot][next key 41][signature 849]` – the main key drops a request.
  Cancelling a slot that is already empty still succeeds and rotates the key, so a
  signed cancel that arrives late can't lock the main key.
- **recover** `[4][action][new seq u64][new key 41][next recovery key 41][signature 849]` –
  the recovery key cancels every request (action 0) and can also hand the
  vault to a new main key (action 1), starting at the counter `new seq` named in the
  signed message. Spends that land in between don't change the message, so a retry
  signs exactly the same bytes.

Custom errors: 1 bad signature, 4 not enough, 5 wrong vault address,
7 over today's instant amount, 8 no free request slot, 9 still time-locked,
10 wrong destination, 11 no recovery key, 12 not a vault token account,
13 empty slot, 14 bad settings.

Why two steps for tokens: the 849-byte signature leaves no room in one
transaction for the mint account that TransferChecked needs. A token spend
fills the transaction, so it carries no priority fee. Transfer-hook tokens
need extra accounts the wallet doesn't look up yet.

## Deploy (devnet first)

Needs the Solana CLI and a devnet keypair with ~1 SOL (`solana airdrop 1 --url devnet`).

```bash
solana program deploy dist/void_vault.so --url devnet
```

It prints a program address: paste it in Void under SET → vault program.
`dist/void_vault.so` is what `cargo build-sbf` produced (sha256 in
`dist/SHA256SUMS`). To build it yourself: `cargo build-sbf`, then deploy
`target/deploy/void_vault.so`.

## Before mainnet

- Unaudited. The keys use the fixed 0.3.0 scheme, not the 0.1 vault whose
  missing checksum allowed forgeries.
- Whoever holds the program's upgrade key can replace the program and take the
  funds. Keep it on devnet until audited, then deploy to mainnet and run
  `solana program set-upgrade-authority <ADDRESS> --final`.

## Test

```bash
cargo run -p void-vault-vectors > ../test/vectors/wots.json   # reference vectors for the JS signer
cargo build-sbf --sbf-out-dir dist && cd .. && node --test test/vault.test.mjs  # the compiled program in LiteSVM
```
