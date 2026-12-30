#!/bin/bash
# Builds the images of infra/stack as graph-<service>:build, before the job has any access to AWS.
set -euo pipefail
cd "$(dirname "$0")/../.."
export DOCKER_DEFAULT_PLATFORM=linux/amd64 # graph-node exists for nothing else
for service in graph-node postgres kubo-proxy; do
  docker build --quiet --tag "graph-$service:build" "infra/stack/$service"
done
docker build --quiet --tag graph-kubo:build --file infra/stack/kubo/Dockerfile .
docker build --quiet --tag graph-gateway:build \
  --build-arg NODE_IMAGE=node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 \
  infra/query-gateway
