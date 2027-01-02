#!/bin/bash
# Tests the images that .github/scripts/stack-build.sh made: starts the whole stack on this machine against an empty
# local chain, and removes it again. Needs Docker and nothing else.
set -euo pipefail
cd "$(dirname "$0")"
fail() { echo "FAILED: $*" >&2; exit 1; }

work=$(mktemp -d)
export COMPOSE_PROJECT_NAME=stack-test COMPOSE_FILE=compose.yml:test.compose.yml COMPOSE_PROGRESS=quiet
export OUTPOST_ENV=staging STACK_ROOT=/unused GATEWAY_IP=127.0.0.1
trap 'docker compose down --volumes --timeout 5; rm -rf "$work"' EXIT
cp compose.yml test.compose.yml check.sh "$work"
cd "$work"
for service in graph-node postgres gateway kubo kubo-proxy; do
  export "$(tr a-z- A-Z_ <<< "$service")_IMAGE=graph-$service:build"
done
mkdir env
token=$(openssl rand -hex 32)
password=$(openssl rand -hex 24)
echo "POSTGRES_PASSWORD=$password" | tee env/postgres.env > env/graph-node.env
echo "GRAPH_QUERY_GATEWAY_TOKEN=$token" > env/gateway.env
limit=$(sed -n 's/^x-start-limit: *\([0-9]\{1,\}\).*/\1/p' compose.yml) # read as the server does
[[ -n $limit ]] || fail 'compose.yml has no start limit'
docker compose up --detach --wait --wait-timeout "$limit" || { docker compose logs --tail 50; fail 'the stack did not start'; }

[[ $(docker compose exec --no-TTY postgres psql --no-align --tuples-only --command \
  "select rolsuper or rolcreaterole or rolcreatedb from pg_roles where rolname = 'graph'") == f ]] || fail 'graph has too many rights'
[[ $(docker compose exec --no-TTY postgres psql --no-align --tuples-only --command \
  "select rolpassword is null from pg_authid where rolname = 'postgres'") == t ]] || fail 'the superuser can sign in with a password'

docker compose exec --no-TTY chain cast rpc anvil_mine 100 > /dev/null
filebase_away() {
  docker compose exec --no-TTY graph-node sh -c \
    'mkdir -p /tmp/bin; printf "#!/bin/sh\nexit 1\n" > /tmp/bin/filebase-answers; chmod +x /tmp/bin/filebase-answers'
}
filebase_away
if ./check.sh 2> refused; then fail 'a new subgraph was taken while Filebase is away'; fi
grep --quiet 'Filebase does not answer' refused || { cat refused; fail 'refused for another reason'; }
[[ $(docker compose exec --no-TTY graph-node graphman info society 2> /dev/null) != *Qm* ]] || fail 'the refused subgraph is there'
docker compose exec --no-TTY graph-node rm -r /tmp/bin
./check.sh || { docker compose logs --tail 50 graph-node; fail 'graph-node did not take the subgraph'; }

filebase_away
./check.sh > /dev/null || fail 'a subgraph that is already there needs Filebase'

if docker compose exec --no-TTY kubo-proxy nc -z -w 3 graph-node 8020; then fail "kubo-proxy reaches graph-node's admin port"; fi
docker compose exec --no-TTY gateway bash -c '</dev/tcp/graph-node/8020' || fail "graph-node's admin port is not where this test looks"
[[ $(docker compose exec --no-TTY postgres psql --no-align --tuples-only --command 'show synchronous_commit') == on ]] ||
  fail 'a database crash could lose blocks that graph-node takes for stored'

# From where the web app is: only one call gets through to kubo
docker compose exec --no-TTY --env "TOKEN=$token" gateway node --input-type=module - <<'JS' || fail 'the web app sees the wrong things'
import assert from "node:assert/strict";
const proxy = "http://kubo-proxy:5002";
const add = (query, size) => {
  const form = new FormData();
  form.append("file", new Blob(["x".repeat(size)]), "metadata.json");
  return fetch(`${proxy}/api/v0/add${query}`, { method: "POST", body: form });
};
const added = await add("?cid-version=1&raw-leaves=false&pin=true", 5);
assert.deepEqual([added.status, (await added.json()).Hash], [200, "bafybeibg7jwe6xiqyqxatqkwus2acljxkkcgccav7ejpoy3d3sthggcrwi"]);
assert.equal((await add("", 300_000)).status, 413);
assert.equal((await fetch(`${proxy}/api/v0/add`)).status, 403);
for (const path of ["/api/v0/id", "/api/v0/pin/rm?arg=x", "/api/v0/add/../id", "/api/v0/add%2f..%2fid", "/ipfs/x"]) {
  assert.equal((await fetch(proxy + path, { method: "POST" })).status, 404, path);
}
const query = "query Status {\n  _meta {\n    block {\n      number\n    }\n  }\n}";
const ask = async () =>
  (
    await fetch("http://127.0.0.1:8080/graphql", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${process.env.TOKEN}` },
      body: JSON.stringify({ query }),
    })
  ).json();
for (let left = 30; ; left--) {
  const { data } = await ask();
  if (data?._meta.block.number > 0) break;
  assert.ok(left > 0, "The gateway has no answer from graph-node");
  await new Promise((resolve) => setTimeout(resolve, 2000));
}
JS
echo 'All passed.'
