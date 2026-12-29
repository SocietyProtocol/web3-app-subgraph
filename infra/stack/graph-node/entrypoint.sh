#!/bin/bash
# Starts graph-node, and stops it while its disk is too full: a database that can still write can be cleaned up,
# one on a full disk can't. The container stays, so graphman still works in it.
set -euo pipefail
stop_at=${DISK_STOP_AT:-85}
start_below=${DISK_START_BELOW:-75}

case ${OUTPOST_ENV:?} in
  production) network=mainnet ;;
  *) network=sepolia ;;
esac
sed "s/NETWORK/$network/" /etc/graph-node.toml > "$GRAPH_NODE_CONFIG"

node=
limit=$stop_at
trap '[[ -z $node ]] || { kill "$node"; wait "$node" || true; }; exit 0' TERM INT
while true; do
  used=$(df --output=pcent /disk | tail -n 1 | tr -dc 0-9)
  if [[ -z $node ]] && ((used < limit)); then
    limit=$stop_at
    graph-node --ipfs http://kubo:5001 --ipfs https://ipfs.filebase.io &
    node=$!
  elif [[ -z $node ]]; then
    echo "graph-node is stopped: its disk is $used % full. It starts again below $limit %."
  elif ((used >= stop_at)); then
    echo "Stopping graph-node: its disk is $used % full."
    kill "$node"
    wait "$node" || true
    node=
    limit=$start_below
  fi
  sleep "${DISK_CHECK_SECONDS:-30}" &
  if [[ -z $node ]]; then
    wait $!
  elif wait -n "$node" $! || true; ! kill -0 "$node" 2> /dev/null; then
    echo 'graph-node ended.' >&2
    exit 1 # Docker starts it again
  fi
done
