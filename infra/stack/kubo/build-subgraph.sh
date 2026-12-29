#!/bin/bash
# Builds the subgraph for one network and keeps the files as IPFS knows them: <folder>/files/<address> and
# <folder>/id, the address of the manifest, which is also the name of the version. No network needed.
# Usage: build.sh mainnet|sepolia <folder>
set -euo pipefail
mkdir -p "$2/files"
export IPFS_PATH
IPFS_PATH=$(mktemp -d)
ipfs init > /dev/null
ipfs daemon --offline > /tmp/ipfs.log &
trap 'kill %1; wait' EXIT
until ipfs --api /ip4/127.0.0.1/tcp/5001 id > /dev/null 2>&1; do sleep 0.2; done

node scripts/prepare.js "$1"
npx --no-install graph codegen
npx --no-install graph build --ipfs http://127.0.0.1:5001 | tee /tmp/build.log
id=$(grep --only-matching --extended-regexp '\bQm[1-9A-HJ-NP-Za-km-z]{44}\b' /tmp/build.log | tail -n 1)
echo "$id" > "$2/id"
# The manifest names every other file as /ipfs/<address>
for file in "$id" $(ipfs cat "$id" | grep --only-matching --extended-regexp 'Qm[1-9A-HJ-NP-Za-km-z]{44}' | sort --unique); do
  ipfs cat "$file" > "$2/files/$file"
done
