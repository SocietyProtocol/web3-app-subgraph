#!/bin/bash
# Builds the images of infra/stack as graph-<service>:build, all at the same time and without any access to AWS.
set -euo pipefail
cd "$(dirname "$0")/../.."
export DOCKER_DEFAULT_PLATFORM=linux/amd64 # graph-node exists for nothing else
builds=()
build() { # build <service> <arguments of docker build>
  docker build --quiet --tag "graph-$1:build" "${@:2}" &
  builds+=("$!:$1")
}
for service in graph-node postgres kubo-proxy; do
  build "$service" "infra/stack/$service"
done
build kubo --file infra/stack/kubo/Dockerfile .
build gateway \
  --build-arg NODE_IMAGE=node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 \
  infra/query-gateway
failed=0
for one in "${builds[@]}"; do # each by its id, because a plain wait hides a failure
  wait "${one%%:*}" || { echo "FAILED: the image of ${one#*:}" >&2; failed=1; }
done
exit $failed
