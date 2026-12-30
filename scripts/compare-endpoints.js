// Asks two query gateways the same questions and says where their answers differ. For the day a new server takes over.
// The questions are in compare-queries.json: the app's own queries, over every badge, user and community.
//   A_URL=http://127.0.0.1:8081/graphql A_TOKEN=… B_URL=http://127.0.0.1:8082/graphql B_TOKEN=… node scripts/compare-endpoints.js
const { isDeepStrictEqual } = require("node:util");
const { setTimeout: sleep } = require("node:timers/promises");
const { PERSISTED_DOCUMENTS } = require("../infra/query-gateway/generated/registry");

const PAGE = 1000;
const AT_ONCE = 8;

async function ask(endpoint, operation, variables) {
  const response = await fetch(endpoint.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(endpoint.token && { authorization: `Bearer ${endpoint.token}` }),
    },
    body: JSON.stringify({ operationName: operation, query: PERSISTED_DOCUMENTS[operation].query, variables }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = {};
  }
  if (!response.ok || body.errors || !body.data) {
    throw new Error(`${endpoint.name} answered ${response.status} ${body.errors?.[0]?.message ?? ""}`.trim());
  }
  return body.data;
}

/** The first place where two answers differ, such as badges.3.name, or undefined. */
function firstDifference(a, b, path = "") {
  if (isDeepStrictEqual(a, b)) return undefined;
  if (a && b && typeof a === "object" && typeof b === "object") {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const found = firstDifference(a[key], b[key], path ? `${path}.${key}` : key);
      if (found) return found;
    }
  }
  const short = (value) => (JSON.stringify(value) ?? "nothing").slice(0, 80);
  return `${path}: ${short(a)} and ${short(b)}`;
}

function fill(value, id) {
  if (value === "$id") return id;
  if (Array.isArray(value)) return value.map((item) => fill(item, id));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fill(item, id)]));
  }
  return value;
}

async function each(items, work) {
  const waiting = [...items];
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      while (waiting.length > 0) await work(waiting.shift());
    }),
  );
}

async function compare(a, b, queries, { rounds = 4, waitMs = 15_000, log = console.log } = {}) {
  const ids = {};
  const unread = []; // lists that could not be read to their end: what they would have led to was never compared
  let open = [];
  let asked = 0;

  function both(operation, variables) {
    asked += 1;
    return Promise.all([ask(a, operation, variables), ask(b, operation, variables)]);
  }

  /** Asks both, and notes the question if the answers differ. */
  async function same(operation, variables, answers = both(operation, variables)) {
    const difference = await answers.then(([one, two]) => firstDifference(one, two)).catch((error) => error.message);
    if (difference) open.push({ operation, variables, difference });
  }

  /** Reads a list to its end on both sides and keeps the ids that either has. A page that fails is asked again. */
  async function readList(operation, variables) {
    ids[operation] ??= new Set();
    for (let skip = 0; ; skip += PAGE) {
      const page = { ...variables, first: PAGE, skip };
      let answers;
      for (let left = rounds; !answers; left--) {
        try {
          answers = await both(operation, page);
        } catch (error) {
          if (left === 0) {
            unread.push(`${operation} ${JSON.stringify(page)}: not read to its end: ${error.message}`);
            return;
          }
          await sleep(waitMs);
        }
      }
      await same(operation, page, Promise.resolve(answers));
      const lists = answers.map((data) => Object.values(data)[0]);
      for (const row of lists.flat()) ids[operation].add(row.id);
      if (lists.every((rows) => rows.length < PAGE)) return;
    }
  }

  for (const query of queries) {
    const list = typeof query.forEach === "string" ? [...(ids[query.forEach] ?? [])] : (query.forEach ?? [undefined]);
    await each(list, (id) => (query.paged ? readList : same)(query.operation, fill(query.variables, id)));
    log(`${query.operation}: ${query.forEach ? `${list.length} times` : `${ids[query.operation]?.size ?? 0} rows so far`}`);
  }
  // The two follow the chain at their own pace, so a difference counts only if it stays.
  for (let round = 1; open.length > 0 && round <= rounds; round++) {
    log(`${open.length} answers differ. Asking those again.`);
    await sleep(waitMs);
    const again = open;
    open = [];
    await each(again, ({ operation, variables }) => same(operation, variables));
  }
  const differences = open.map(({ operation, variables, difference }) => `${operation} ${JSON.stringify(variables)}: ${difference}`);
  differences.push(...unread);
  for (const operation of new Set(queries.filter(({ paged, forEach }) => paged && !forEach).map((query) => query.operation))) {
    if (ids[operation].size === 0) differences.push(`Nothing to compare: ${operation} is empty.`);
  }
  return { asked, differences };
}

async function main(env) {
  const endpoint = (name) => {
    if (!env[`${name}_URL`]) throw new Error(`${name}_URL is missing`);
    return { name, url: env[`${name}_URL`], token: env[`${name}_TOKEN`] };
  };
  const [a, b] = [endpoint("A"), endpoint("B")];
  for (const one of [a, b]) {
    const { _meta } = await ask(one, "Status", undefined);
    console.log(`${one.name} is at block ${_meta.block.number}`);
  }
  const { asked, differences } = await compare(a, b, require("./compare-queries.json"));
  for (const difference of differences) console.error(`Different: ${difference}`);
  console.log(differences.length ? `${differences.length} differences` : `No difference in ${asked} questions`);
  if (differences.length) process.exitCode = 1;
}

if (require.main === module) {
  main(process.env).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { compare, firstDifference };
