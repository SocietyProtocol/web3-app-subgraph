#!/bin/bash
# Starts graph-node and does two things it can't do itself:
# - It stops graph-node while its disk is too full. A database that can still write can be cleaned up, one on a full disk
#   can't. The container stays, so graphman still works in it.
# - It leaves Filebase out while Filebase does not answer, because graph-node would refuse to start.
set -euo pipefail
stop_at=${DISK_STOP_AT:-85}
start_below=${DISK_START_BELOW:-75}

case ${OUTPOST_ENV:?} in
  production) network=mainnet ;;
  *) network=sepolia ;;
esac
sed "s/NETWORK/$network/" /etc/graph-node.toml > "$GRAPH_NODE_CONFIG"

# kubo has the subgraph and new metadata, Filebase has all metadata
filebase=ipfs.filebase.io
filebase_answers() { # the question graph-node asks at its start; this image has no curl
  local answer
  answer=$(printf 'HEAD /ipfs/QmUNLLsPACCz1vLxQVkXqqLX5R1X345qqfHbsf67hvA3Nn HTTP/1.1\r\nHost: %s\r\nCache-Control: only-if-cached\r\nConnection: close\r\n\r\n' $filebase |
    timeout 10 openssl s_client -quiet -verify_return_error -verify_hostname $filebase -servername $filebase -connect $filebase:443 2> /dev/null) || true
  [[ $answer =~ ^HTTP/1\.1\ (200|412) ]]
}

node=
start() {
  sources=(--ipfs http://kubo:5001)
  if filebase_answers; then sources+=(--ipfs "https://$filebase"); else echo 'Filebase does not answer. Starting without it.'; fi
  graph-node "${sources[@]}" &
  node=$!
}
stop() {
  kill "$node" 2> /dev/null || true
  wait "$node" || true
  node=
}
trap '[[ -z $node ]] || stop; exit 0' TERM INT

limit=$stop_at
while true; do
  used=$(df --output=pcent /disk | tail -n 1 | tr -dc 0-9)
  if [[ -z $node ]] && ((used < limit)); then
    limit=$stop_at
    start
  elif [[ -z $node ]]; then
    echo "graph-node is stopped: its disk is $used % full. It starts again below $limit %."
  elif ((used >= stop_at)); then
    echo "Stopping graph-node: its disk is $used % full."
    stop
    limit=$start_below
  elif ((${#sources[@]} == 2)) && filebase_answers; then
    echo 'Filebase answers again. Restarting graph-node with it.'
    stop
    start
  fi
  sleep "${CHECK_SECONDS:-30}" &
  if [[ -z $node ]]; then
    wait $!
  elif wait -n "$node" $! || true; ! kill -0 "$node" 2> /dev/null; then
    echo 'graph-node ended.' >&2
    exit 1 # Docker starts it again
  fi
done
