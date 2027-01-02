#!/bin/bash
# Tests entrypoint.sh inside the image graph-graph-node:build. Needs Docker and nothing else.
set -euo pipefail
fail() { echo "FAILED: $*" >&2; exit 1; }

# In place of graph-node a program that says when it starts and stops, an openssl that plays Filebase, and a disk of 10 MB
guard=stack-test-guard
trap 'docker rm --force "$guard" > /dev/null 2>&1' EXIT
fake='#!/bin/bash
trap "echo node stopped; exit 0" TERM
echo "node started with $*"
while true; do sleep 0.1; done'
openssl='#!/bin/bash
[[ ! -e /tmp/filebase ]] || printf "HTTP/1.1 412 Precondition Failed\r\n"'
docker run --detach --name $guard --user 0 --tmpfs /disk:size=10m --env OUTPOST_ENV=production --env CHECK_SECONDS=1 \
  --env FAKE="$fake" --env OPENSSL="$openssl" --entrypoint bash graph-graph-node:build \
  -c 'echo "$FAKE" > /usr/local/bin/graph-node; echo "$OPENSSL" > /usr/bin/openssl; exec entrypoint.sh' > /dev/null
expect() { # expect <how often> <text in the log>
  for _ in {1..40}; do
    [[ $(docker logs $guard 2>&1 | grep --count --fixed-strings "$2") != "$1" ]] || return 0
    sleep 0.5
  done
  docker logs $guard >&2
  fail "\"$2\" was not there $1 times"
}
expect 1 'Filebase does not answer'
expect 1 'node started with --ipfs http://kubo:5001'
docker exec $guard touch /tmp/filebase
expect 1 'node started with --ipfs http://kubo:5001 --ipfs https://ipfs.filebase.io'
docker exec $guard grep --quiet 'chains.mainnet' /tmp/graph-node.toml || fail 'the wrong network'
docker exec $guard dd if=/dev/zero of=/disk/a bs=1M count=8 status=none
docker exec $guard dd if=/dev/zero of=/disk/b bs=1M count=1 status=none
expect 1 'Stopping graph-node'
expect 2 'node stopped'
docker exec $guard rm /disk/b # 80 %, still too much to start again
sleep 3
expect 2 'node started'
docker exec $guard rm /disk/a
expect 3 'node started'
docker stop --time 10 $guard > /dev/null
docker rm --force $guard > /dev/null
echo 'All passed.'
