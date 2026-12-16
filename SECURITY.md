# Security

Void Wallet holds keys that control real money. If you find a way to steal funds, leak a key or
phrase, bypass a check (send limit, simulation, website approval, the vault's time lock), or break
the vault program, please report it privately first.

## How to report
Use GitHub's private vulnerability reporting: the **Security** tab of this repository →
**Report a vulnerability**. Please don't open a public issue for a security bug.

Include what you found, how to reproduce it (testnet or devnet if you can), and what an attacker
could do with it. You'll get a reply within a few days.

## Scope
- The extension (`src/`, `static/`)
- The Solana vault program (`program/`)

## Status
Unaudited. Mainnet is opt-in and every send shows warnings. Don't keep more in it than you can afford to lose.
