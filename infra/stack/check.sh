#!/bin/bash
# Runs on the server once the services are up: gives graph-node the subgraph of this release, which is in the kubo image.
# Indexing goes on after this script ends. graph-node switches to the new version by itself, once it has caught up.
set -euo pipefail
cd "$(dirname "$0")"
id=$(docker compose exec --no-TTY kubo sh -c 'cat "/subgraph/$OUTPOST_ENV/id"')
graphman() { docker compose exec --no-TTY graph-node graphman "$@" 2> /dev/null; }
graphman deploy society "$id" > /dev/null || true
# graphman does not say when graph-node refuses a subgraph, so look
state=$(graphman info --used --status society || true)
[[ $state == *"$id"* ]] || { echo "graph-node did not take the subgraph $id. The reason is in its log." >&2; exit 1; }
echo "$state"
