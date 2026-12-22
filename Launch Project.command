#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="$HOME/.rudi/bins:/opt/homebrew/bin:/usr/local/bin:$PATH"
command -v node >/dev/null || { echo "Install Node 24 first."; exit 1; }
command -v op >/dev/null || { echo "Install the 1Password CLI first."; exit 1; }
exec node cloudflare/keychain.mjs --serve
