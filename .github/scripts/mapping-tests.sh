#!/bin/bash
# Runs the tests of the mappings in tests/ on Ubuntu 22 or 24, x86. In place of `graph test`, which starts the program
# it downloads without looking at it. Another version: here, its checksum, and in package.json.
set -euo pipefail
cd "$(dirname "$0")/../.."
version=0.6.0
checksum=e11131536716f2a6daaa242beb7c3f89784017ba2a73128fcf80027296e80c85

yarn install --frozen-lockfile --ignore-scripts
yarn codegen:sepolia
matchstick=$(mktemp -d)/matchstick
curl --fail --silent --show-error --location --retry 3 --output "$matchstick" \
  "https://github.com/LimeChain/matchstick/releases/download/$version/binary-linux-22"
sha256sum --check <<< "$checksum  $matchstick"
chmod +x "$matchstick"
"$matchstick"
