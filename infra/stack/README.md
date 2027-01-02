# The graph on a small server

graph-node, its own PostgreSQL, the query gateway and an IPFS node that is not connected to any other, for a server
with 2 GB of memory that also runs the web app. `docker-compose.yml` and `infra/graph-node` outside this folder belong
to other setups and know nothing of it.

| Service | Memory | What it does | Who reaches it |
| :-- | --: | :-- | :-- |
| `graph-node` | 768 MB | Reads the chain, answers queries | `gateway` |
| `postgres` | 256 MB | Its database | `graph-node` |
| `gateway` | 384 MB | Lets through the app's own queries only | The web app over the network `outpost-graph`, the forum over the server's private address |
| `kubo` | 192 MB | Holds the compiled subgraph and new metadata | `graph-node`, `kubo-proxy` |
| `kubo-proxy` | 32 MB | Lets the web app add a small file, nothing else | The web app, as `http://kubo-proxy:5002` |

These are limits, and with those of the web app (640 MB, its tunnel 96 MB) they add up to more than 2 GB. What was
really used in tests is about 2 GB, if every one is at its worst at the same moment: then the server swaps a little. The
most each one used, with up to 100 queries at a time for pages of 1,000 members who all have a bio of 500 characters,
the longest the app accepts. The web app was measured on its own, with 24 pages and 20 large pictures at a time. Whole
pages took the most, 532 MB; with half of them opened by a click inside the app it was 509 MB:

| graph-node | postgres | gateway (its limit) | kubo and kubo-proxy | web app | its tunnel (its limit) | the system (estimate) | Sum |
| --: | --: | --: | --: | --: | --: | --: | --: |
| 575 MB | 147 MB | 384 MB | 21 MB | 532 MB | 96 MB | 300 MB | **2,055 MB** |

All containers but the tunnel, running together without pictures, used 1,235 MB at the worst moment. This was on a
laptop, with graph-node emulated. **Not measured:** graph-node while it indexes, which it also does next to the old
version after an update, and the web app while it takes uploads. If graph-node then needs its whole 768 MB, the sum is
2,248 MB and the server has to swap.

The gateway handles 32 answers at once, much of it outside Node's heap (limited to 64 MB). With such bios an answer has
up to 3 MB and the gateway used at most 302 MB. It can still reach its limit and swap: it did when all texts were 500
Chinese characters (7 MB an answer). When 100 of the largest queries come at once and wait longer than 3 seconds, it
refuses some as busy. `GRAPH_QUERY_GATEWAY_MAX_IN_FLIGHT=10` would save memory, but then it refuses them sooner.

**Nothing here needs a backup.** With an empty disk, the next deploy indexes everything again from the chain. Mainnet
took 15 minutes and a database of 254 MB in a test on a laptop.

## Deploying

Every push deploys. On the branch `staging` it tests and builds everything, puts it on staging and shows a release
(`sha256:…`). On `main` it puts the release on production that ran on staging with exactly the same files, and fails if
there is none. To repeat a deploy, or to go back to an older release: Actions > **Deploy to the app server** > Run
workflow. Not "Re-run jobs": a re-run never deploys. Variable of the repo:
`AWS_REGION`. Secret of the repo, only so that GitHub masks it in the logs: `AWS_ACCOUNT_ID`. The role `outpost-<environment>-graph-deploy` accepts only this workflow.

A release is one small image with `compose.yml`, `settings.txt`, the hooks `before-deploy.sh` and `check.sh`, and
`images.env`, which names every image by digest. The scripts on the server that fetch settings, start a release and go
back when it fails are not in this repo. On the server:

```sh
sudo outpost-compose graph ps
sudo outpost-compose graph logs --tail 50 graph-node
```

All services together have 300 seconds to start (`x-start-limit` in `compose.yml`), or the server goes back to the release
from before. Docker checks a service every 3 seconds until it answers for the first time, then every 5 minutes. So one
that hangs is found and restarted within about 25 minutes, and one that stops at once.

## A new version of the subgraph

The kubo image contains the compiled subgraph for both networks. Production takes mainnet, staging Sepolia.

1. The deploy gives the new version to graph-node. It ends there, green, while the index is still being made.
2. The old version keeps answering until the new one has caught up. Then graph-node switches by itself. The very first
   version has nothing to wait for: until it has caught up, queries show an incomplete state.
3. How far it is: `Blocks behind` in

   ```sh
   sudo outpost-compose graph exec graph-node graphman info --used --status society
   ```

   `current` answers queries, `pending` is the next one. If the pending one says `Health | failed`, the old one stays.
   Read the log, repair the mapping and deploy again.

**Where the first index starts:** at the `startBlock` of each contract in `networks.json`. They are compiled into the
kubo image, so there is nothing to set on the server, and a server with an empty database reads the same blocks as any other.
Do not use `yarn build:staging` for this stack: it starts at the newest block and leaves out everything before. For a
new contract, put the block of its creation there. The addresses and blocks in a built image:

```sh
docker run --rm --entrypoint sh graph-kubo:build -c 'cd /subgraph/production; grep -E "address:|startBlock:" "files/$(cat id)"'
```

**Way back:** deploy the release from before. graph-node keeps a replaced version for two weeks, so it takes over at once
and reads the blocks it missed. After two weeks it is indexed from the start, and the present version answers meanwhile.

**Changing a query of the app too?** The gateway and its list of queries switch with the deploy, the subgraph only later.
So first deploy the new fields, then, when they are there, the queries that use them.

## Is the new server as good as the old one?

`scripts/compare-endpoints.js` asks two gateways the app's own queries, over every badge, user and community, and names
each difference that stays for a minute. A list that it can't read to the end, or that is empty, counts as a difference. Do this before the web app and the forum use a new server. Reach both through a tunnel,
and give the tokens as variables, not as arguments:

```sh
A_URL=http://127.0.0.1:8081/graphql B_URL=http://127.0.0.1:8082/graphql node scripts/compare-endpoints.js # with A_TOKEN, B_TOKEN
```

## A full disk

graph-node keeps only about 250 blocks (`GRAPH_ETHEREUM_CLEANUP_BLOCKS`). Its documentation calls that a setting for
development, because blocks may have to be fetched twice. For one subgraph on one chain that does no harm. But the blocks
pile up again, about 3 GB a day, while a version of the subgraph is stuck without having failed. So `entrypoint.sh`
stops graph-node when its disk is 85 % full, and starts it again below 75 %. Meanwhile queries fail. The alarm for a full
disk comes before that, above 80 %. The database and the rest of the server go on. To make room:

```sh
sudo outpost-compose graph exec graph-node graphman info --used --status society # what is stuck?
sudo outpost-compose graph exec graph-node graphman chain truncate mainnet       # removes the kept blocks
```

If that does not help, start from nothing: `sudo outpost-compose graph down`, empty `/opt/outpost/graph/data/postgres`,
deploy again.

## Settings

`settings.txt` has the list. **A new database password** goes to both places in the settings, then deploy:
`before-deploy.sh` changes it in the database. **A new gateway token** goes to `GRAPH_QUERY_GATEWAY_NEXT_TOKEN`, deploy;
then to the web app and the forum; then to `GRAPH_QUERY_GATEWAY_TOKEN`, remove the other one and deploy.

graph-node asks for new blocks every 6 seconds (`graph-node/graph-node.toml`).

## What each part may do

- graph-node's database role is no superuser. A superuser is needed once, for four extensions (`pg_trgm`, `btree_gist`,
  `postgres_fdw`, `pg_stat_statements`) and the right to use `postgres_fdw`. `postgres/init.sh` does that at the first
  start and then takes the superuser's password away, so it works only from inside the container.
- All containers run without root rights, with a read-only system and without extra Linux capabilities.
- graph-node has no password on its admin port. `gateway` and `kubo` share a network with it, so someone who takes over
  one of them could deploy another subgraph. `kubo-proxy` can't reach it.
- Metadata that the web app adds is not pinned. Above about 450 MB kubo throws it away, because Filebase has it too.

## Outgoing connections

| From | To | Port |
| :-- | :-- | :-- |
| graph-node | The host in `ETHEREUM_RPC_URL` | 443 |
| graph-node | `ipfs.filebase.io`, for metadata that kubo does not have | 443 |

graph-node refuses to start when one of its IPFS sources does not answer. So while Filebase is away, `entrypoint.sh`
starts it with kubo alone, and adds Filebase as soon as it answers again. Until then some names and pictures can be
missing.

graph-node switches to a new version of the subgraph when the blocks are read, even if metadata is still missing. So
`check.sh` refuses a new version while Filebase does not answer, and the deploy goes back; a release with a subgraph that
graph-node already has goes through. If Filebase goes away later, while the new version is catching up, nothing stops
the switch: names and pictures are then missing until Filebase answers again, or until you go back.

## Testing

```sh
.github/scripts/stack-build.sh && infra/stack/graph-node/entrypoint.test.sh && infra/stack/test.sh
```

The second one tests the script around graph-node. The third starts everything against an empty local chain. graph-node
exists only for x86, so on an ARM Mac it is emulated. The tests of the gateway (`npm test` there) and of the mappings
(`yarn test`) need no images.
