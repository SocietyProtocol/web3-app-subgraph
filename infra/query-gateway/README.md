# Society Graph Query Gateway

This is the only public ingress for GraphQL in the isolated Railway `outpost-graph`
project. It forwards an authenticated allowlist of read-only GraphQL operations to
one fixed graph-node subgraph URL. It does not enable CORS.

## Local development

From this directory:

```bash
npm ci
GRAPH_NODE_SUBGRAPH_URL=http://127.0.0.1:8000/subgraphs/name/society-mainnet \
GRAPH_QUERY_GATEWAY_TOKEN=replace-with-at-least-32-bytes \
PORT=8080 npm start
```

Run the deterministic built-in test suite with `npm test`. The service requires
Node `24.13.0` or a later Node 24 release.

## AWS deployment

Build the included `Dockerfile` on the AWS outpost. The image listens on
`0.0.0.0:$PORT` and runs as the non-root `node` user.

Production:

```text
NODE_ENV=production
GRAPH_NODE_SUBGRAPH_URL=http://prod-graph-node:8000/subgraphs/name/society-mainnet-v2
GRAPH_QUERY_GATEWAY_TOKEN=<random-secret-at-least-32-utf8-bytes>
PORT=8080
```

Staging uses `http://staging-graph-node:8000/subgraphs/name/society-sepolia`. The gateway and graph-node must share the Docker network so those names resolve. `/healthz` is unauthenticated. Clients send `Authorization: Bearer <GRAPH_QUERY_GATEWAY_TOKEN>` to `POST /graphql`.

In production the gateway only accepts those private graph-node hosts and the `society-mainnet`, `society-mainnet-v2`, and `society-sepolia` paths. The stack in `infra/stack` uses the host `graph-node` and the path `society`. Graph-node admin `8020`, PostgreSQL, and the Kubo API (`5001`) stay private.

The Dockerfile pins the Node base image to the explicit `24.13.0` patch tag and
runs the final layer as the non-root `node` user. CI must resolve that tag to a
reviewed immutable image digest before a Railway deployment; this repository does
not invent or claim a digest for the base image.

## Request policy

The gateway enforces a 128 KiB request limit and an 8 KiB query-string byte limit.
The largest current persisted document is `CommunityActivities` at 1,413 UTF-8 bytes; 8 KiB is
intentionally above that measured basis while remaining well below the request
cap. GraphQL parsing uses the standard parser with a strict 512-token ceiling.
Only the 14 canonical documents in `generated/registry.js` are accepted: each
request is parsed, normalized with `print(parse(query))`, and compared to its
immutable persisted source and SHA-256 hash. Same-name documents with altered
selections are rejected, as are mutations, subscriptions, and introspection.
A changed document therefore gets a new name, and the old one stays until no app
asks for it any more: `BadgeDetails` replaces `Badge`, whose bios of up to 1,000
holders no page shows. Release this gateway first, then the app. Remove `Badge`
when there is no going back to an app from before.

Clients always send and get exactly these documents. Upstream the gateway also
asks for the `id` of every `metadata` whose `imageUrl` is in the document, and
takes it out of the answer again. The id is the CID of the metadata file. Some
old files hold their picture as a data URI, which the subgraph drops;
`generated/image-metadata-cids.json` has the CID of each of them and the address
the picture has now. A member who changed or removed the picture has another
metadata file, so the old picture does not come back.

Variable names/types and limits are metadata on each exact persisted operation.
Undeclared variables are rejected; list pages, scalar values, arrays, filter depth,
filter keys, node counts, and variable payload bytes are capped per operation while
permitting the current client call sites (including 1,000-row badge/user pages
and the 11-row community-member sentinel page).

It forwards only `query`, `variables`, and `operationName`, never forwards the
client authorization header, and never copies upstream response headers such as
`Set-Cookie`. Upstream GraphQL error messages and extensions are replaced with a
generic safe error shape. Header/request/keep-alive timers and graceful SIGTERM
draining are enabled; client disconnects abort the upstream request.

## Upstream concurrency

At most `GRAPH_QUERY_GATEWAY_MAX_IN_FLIGHT` (default 32) queries are forwarded to
graph-node at once. A request over that cap is checked first, then waits in a
FIFO queue of at most `GRAPH_QUERY_GATEWAY_MAX_QUEUED` (default 128) requests for
up to `GRAPH_QUERY_GATEWAY_QUEUE_WAIT_MS` (default 3000) milliseconds. When the
queue is full or the wait runs out, the gateway answers `503` with
`Retry-After: 1`. A client that disconnects while queued leaves the queue, and
queued requests are answered `503` on shutdown. A request whose body finishes
after shutdown began, or whose client is already gone, is refused before it
queues and never reaches graph-node. A page that fires a few dozen queries
together, such as the accounts list, is served from the queue instead of being
refused.

graph-node's own database pool (`pool_size = 10` in
`infra/graph-node/graph-node.toml.template`) is smaller than the default
in-flight cap, so under full load up to 22 forwarded queries wait inside
graph-node rather than in the gateway queue, and that wait counts against the
gateway's 8 s upstream timeout. Graph queries are short, so this is fine for
page-sized bursts. If busy `503`s or upstream timeouts show up under multi-user
load, the ceiling is the graph-node pool and Postgres connection budget, not
this cap; raise those together rather than only raising
`GRAPH_QUERY_GATEWAY_MAX_IN_FLIGHT`.

Every refused or failed GraphQL request is logged on one line with the operation
name (or `-` before the document is accepted), the status, the public reason, the
in-flight and queued counts, and the queue or upstream time. Variables, queries
and headers are never logged:

```text
query-gateway error op=Users status=503 reason="Query gateway is busy" inFlight=32 queued=0 waitedMs=3001
```

## Token rotation

Both `GRAPH_QUERY_GATEWAY_TOKEN` and the optional
`GRAPH_QUERY_GATEWAY_NEXT_TOKEN` must be at least 32 UTF-8 bytes. To rotate without
an outage, set the new secret as `GRAPH_QUERY_GATEWAY_NEXT_TOKEN` and deploy. Once
all clients use the new secret, promote it to `GRAPH_QUERY_GATEWAY_TOKEN`, remove
`GRAPH_QUERY_GATEWAY_NEXT_TOKEN`, and deploy again. The gateway stores only
pre-hashed token values and compares them with timing-safe equality.
