#!/usr/bin/env bash
# Puts the Void vault program on Solana, once per network. Run it on your own computer
# (Mac or Linux; on Windows, inside WSL):
#
#   bash program/deploy.sh devnet          # free test run first
#   bash program/deploy.sh mainnet-beta    # real money: only after an audit
#
# It checks the program file, installs the Solana command-line tools if they're missing,
# makes a deploy key, waits for you to fund it, deploys, and prints the program address.
# Send that address to be built into Void, or paste it under SET → vault program.
set -euo pipefail

NET="${1:-devnet}"
case "$NET" in devnet | mainnet-beta) ;; *) echo "usage: bash program/deploy.sh devnet|mainnet-beta" >&2; exit 2 ;; esac
cd "$(dirname "$0")"

say() { printf '\n\033[31m//\033[0m %s\n' "$*"; }

say "checking the program file"
if command -v sha256sum >/dev/null; then (cd dist && sha256sum -c SHA256SUMS); else (cd dist && shasum -a 256 -c SHA256SUMS); fi

if ! command -v solana >/dev/null; then
  say "installing the Solana command-line tools (from release.anza.xyz)"
  sh -c "$(curl -sSfL https://release.anza.xyz/stable/install)"
  export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"
fi

KEY="$HOME/.config/solana/void-deployer.json"
PROG="$HOME/.config/solana/void-vault-$NET.json"
mkdir -p "$(dirname "$KEY")"
if [ ! -f "$KEY" ]; then
  say "making a deploy key at $KEY"
  solana-keygen new --no-bip39-passphrase --silent --outfile "$KEY"
fi
[ -f "$PROG" ] || solana-keygen new --no-bip39-passphrase --silent --outfile "$PROG"
ADDR="$(solana address -k "$KEY")"
PROGRAM_ID="$(solana address -k "$PROG")"

NEED=0.8 # rent for the program (~0.65 SOL) plus fees; most of it comes back if the program is ever closed
bal() { solana balance "$ADDR" --url "$NET" | awk '{print $1}'; }
say "deploy key: $ADDR"
while B="$(bal)"; awk -v b="$B" -v n="$NEED" 'BEGIN { exit !(b < n) }'; do
  if [ "$NET" = devnet ]; then
    echo "   send at least $NEED test SOL to it: open https://faucet.solana.com, paste the address above, pick devnet."
  else
    echo "   send at least $NEED SOL to it from an exchange or your Void wallet."
  fi
  echo "   balance now: $B SOL · checking again in 15s (ctrl-c to stop)"
  sleep 15
done

say "deploying to $NET as $PROGRAM_ID"
FEE=()
[ "$NET" = mainnet-beta ] && FEE=(--with-compute-unit-price 20000)
solana program deploy dist/void_vault.so --url "$NET" --keypair "$KEY" --program-id "$PROG" ${FEE[@]+"${FEE[@]}"} # macOS bash 3.2 chokes on an empty array under set -u

say "done. vault program on $NET:"
echo
echo "   $PROGRAM_ID"
echo
echo "   send this address so it can be built into Void, or paste it under SET → vault program."
echo "   keep $KEY safe: it is the only key that can upgrade the program."
if [ "$NET" = mainnet-beta ]; then
  echo "   after an outside audit, lock it for good:"
  echo "   solana program set-upgrade-authority $PROGRAM_ID --final --url mainnet-beta --keypair $KEY"
fi
