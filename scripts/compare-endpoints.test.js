const assert = require("node:assert/strict");
const http = require("node:http");
const { test } = require("node:test");
const { compare, firstDifference } = require("./compare-endpoints");
const { readConfig, createGatewayServer } = require("../infra/query-gateway/server");

const TOKEN = "a-token-of-at-least-32-characters-for-tests";

async function listen(t, server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

/** A graph-node with these badges, behind a real gateway: so the queries of the list must pass its checks too. */
async function endpoint(t, name, answer) {
  const upstream = await listen(
    t,
    http.createServer(async (request, response) => {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      response.end(JSON.stringify(answer(JSON.parse(raw))));
    }),
  );
  const config = readConfig({ GRAPH_NODE_SUBGRAPH_URL: upstream, GRAPH_QUERY_GATEWAY_TOKEN: TOKEN });
  const url = await listen(t, createGatewayServer({ config, log: () => {} }));
  return { name, url: `${url}/graphql`, token: TOKEN };
}

const lists = {
  Badges: "badges", Users: "users", Communities: "communities",
  CommunityActivities: "communityActivityEvents", CommunityMembers: "communityMemberships", LockTransactions: "lockTransactions",
};
const ids = { Badges: ["1", "2"], Users: ["0xaa"], Communities: ["7"] };
const graph = (change = {}) => ({ operationName, variables }) => {
  if (lists[operationName]) {
    return { data: { [lists[operationName]]: (ids[operationName] ?? []).map((id) => ({ id })) } };
  }
  return { data: { [operationName.toLowerCase()]: { id: variables.id, name: change[`${operationName} ${variables.id}`] ?? "same" } } };
};
const quick = { rounds: 1, waitMs: 1, log: () => {} };

test("equal answers, with every query of the list accepted by the gateway", async (t) => {
  const [a, b] = [await endpoint(t, "A", graph()), await endpoint(t, "B", graph())];
  const { asked, differences } = await compare(a, b, require("./compare-queries.json"), quick);
  assert.deepEqual(differences, []);
  assert.equal(asked, 7 + 2 + 1 + 1 + 1 + 1 + 1 + 10);
});

test("names the place of a difference that stays", async (t) => {
  const [a, b] = [await endpoint(t, "A", graph()), await endpoint(t, "B", graph({ "Badge 2": "other" }))];
  const { differences } = await compare(a, b, require("./compare-queries.json"), quick);
  assert.deepEqual(differences, ['Badge {"id":"2"}: badge.name: "same" and "other"']);
});

test("a difference that goes away does not count", async (t) => {
  let first = true;
  const late = (request) => {
    const answer = graph(first && request.variables?.id === "2" ? { "Badge 2": "late" } : {})(request);
    if (request.variables?.id === "2") first = false;
    return answer;
  };
  const [a, b] = [await endpoint(t, "A", graph()), await endpoint(t, "B", late)];
  assert.deepEqual((await compare(a, b, require("./compare-queries.json"), quick)).differences, []);
});

test("an error or two empty answers are no success", async (t) => {
  const queries = [{ operation: "Badges", variables: { orderBy: "id", orderDirection: "asc" }, paged: true }];
  const good = await endpoint(t, "A", graph());
  const bad = await endpoint(t, "B", () => ({ errors: [{ message: "x" }] }));
  assert.match((await compare(good, bad, queries, quick)).differences[0], /B answered 200 Upstream GraphQL error/);
  const empty = await endpoint(t, "A", () => ({ data: { badges: [] } }));
  assert.match((await compare(empty, empty, queries, quick)).differences[0], /Nothing to compare/);
});

const badgesOnly = [
  { operation: "Badges", variables: { orderBy: "id", orderDirection: "asc" }, paged: true },
  { operation: "Badge", variables: { id: "$id" }, forEach: "Badges" },
];
/** Answers like the graph, but fails when `when` says so. */
const failing = (answer, when) => (request) => (when(request) ? { errors: [{ message: "busy" }] } : answer(request));

test("a list that fails once is asked again, and what depends on it is still compared", async (t) => {
  let failures = 1;
  const wrong = failing(graph({ "Badge 1": "wrong" }), ({ operationName }) => operationName === "Badges" && failures-- > 0);
  const [a, b] = [await endpoint(t, "A", graph()), await endpoint(t, "B", wrong)];
  const { differences } = await compare(a, b, badgesOnly, quick);
  assert.deepEqual(differences, ['Badge {"id":"1"}: badge.name: "same" and "wrong"']);
});

test("a list that could not be read to its end is no success, also when it answers later", async (t) => {
  let failures = 2; // the first question and its only repeat
  const late = failing(graph(), ({ operationName }) => operationName === "Users" && failures-- > 0);
  const [a, b] = [await endpoint(t, "A", graph()), await endpoint(t, "B", late)];
  const { differences } = await compare(a, b, require("./compare-queries.json"), quick);
  assert.equal(differences.length, 1);
  assert.match(differences[0], /^Users .*not read to its end: B answered/);
});

test("one empty list is no success, even when others are filled", async (t) => {
  const noUsers = (request) => (request.operationName === "Users" ? { data: { users: [] } } : graph()(request));
  const [a, b] = [await endpoint(t, "A", noUsers), await endpoint(t, "B", noUsers)];
  const { differences } = await compare(a, b, require("./compare-queries.json"), quick);
  assert.deepEqual(differences, ["Nothing to compare: Users is empty."]);
});

test("looks at what only one side has, and at every page of the longer list", async (t) => {
  const badges = Array.from({ length: 1001 }, (_, n) => ({ id: `${n}` }));
  const paged = (rows) => (request) => {
    if (request.operationName !== "Badges") return graph()(request);
    const { first, skip } = request.variables;
    return { data: { badges: rows.slice(skip, skip + first) } };
  };
  const [a, b] = [await endpoint(t, "A", paged(badges.slice(0, 999))), await endpoint(t, "B", paged(badges))];
  const { asked, differences } = await compare(a, b, badgesOnly, quick);
  assert.equal(asked, 2 + 1001 + 2); // two pages, every badge, both pages again
  assert.equal(differences.length, 2);
});

test("firstDifference looks into lists and missing values", () => {
  assert.equal(firstDifference({ a: [1, 2] }, { a: [1, 2] }), undefined);
  assert.equal(firstDifference({ a: [{ n: 1 }] }, { a: [{ n: 1 }, { n: 2 }] }), 'a.1: nothing and {"n":2}');
});
