#!/bin/sh
# Runs at every start, before kubo itself.
set -e
# Metadata from the web app isn't pinned, so it goes when there is too much of it. The compiled subgraph is pinned.
ipfs config Datastore.StorageMax 500MB
ipfs config Datastore.GCPeriod 10m
cd "/subgraph/$OUTPOST_ENV/files"
# The files are named after their address. Another one would mean that this kubo adds files in another way.
[ "$(ipfs add --quiet --pin ./*)" = "$(ls)" ] || { echo 'The addresses of the subgraph files are wrong' >&2; exit 1; }
