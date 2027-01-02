# kubo with the compiled subgraph inside: graph-node reads those files from IPFS each time it starts.
# docker build -f infra/stack/kubo/Dockerfile . (from the root of the repo)
FROM ipfs/kubo:v0.43.2@sha256:31b965f24ee47e3cb3832a5e3973f5102dd643932a9621a8c2fd7dbe5a0a799b AS kubo

FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS source
WORKDIR /src
COPY --from=kubo /usr/local/bin/ipfs /usr/local/bin/
COPY package.json yarn.lock ./
RUN corepack yarn@1.22.22 install --frozen-lockfile --ignore-scripts
COPY . .

# A stage for each network, so that Docker builds both at the same time
FROM source AS production
RUN infra/stack/kubo/build-subgraph.sh mainnet /out

FROM source AS staging
RUN infra/stack/kubo/build-subgraph.sh sepolia /out

FROM kubo
COPY --from=production /out /subgraph/production
COPY --from=staging /out /subgraph/staging
COPY --chmod=755 infra/stack/kubo/init.sh /container-init.d/init.sh
# One folder for each storage format of kubo, so that the previous release still finds its own. If this stops the build,
# a new kubo has a new format: put its number here.
ENV IPFS_PATH=/data/ipfs/18
RUN [ "$(ipfs version --repo)" = "${IPFS_PATH##*/}" ]
USER 1000:100
CMD ["daemon", "--offline", "--enable-gc"]
