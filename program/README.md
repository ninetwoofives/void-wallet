# Void vault program

SOL held behind one-time, hash-based keys (DKKW25 target-sum Winternitz over
Keccak-256, the `solana-winternitz` 0.3.0 crate). A quantum computer that
breaks ed25519 gets nothing here: the vault has no curve key that matters.

- **init** `[0][key 41]` – the wallet creates a 74-byte account owned by this
  program and stores the vault's one-time verifying key in it.
- **spend** `[1][amount 8][signature 849]` – verifies one signature over
  `keccak("void-vault/v1/spend" | program | vault | recipient | next | amount)`,
  pays `amount` to the recipient, moves everything else to `next` (an active
  vault) and leaves a tombstone pointing at `next`. The key never signs again.
- **forward** `[2]` – anyone can move lamports that land on a tombstone to its
  recorded `next`.

Custom errors: 1 bad signature, 2 already spent, 3 next vault not active,
4 amount too large, 5 not spent, 6 wrong next.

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
cargo build-sbf && cd .. && node --test test/vault.test.mjs  # the compiled program in LiteSVM
```
