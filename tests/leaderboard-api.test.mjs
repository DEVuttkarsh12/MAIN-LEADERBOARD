import assert from "node:assert/strict";
import test from "node:test";

const iso = (value) => new Date(`${value}T00:00:00Z`).toISOString();

function affiliateEntries() {
  return [
    { affiliateCode: "beta", userId: "user-2", totalWagered: 50 },
    { affiliateCode: "alpha", userId: "user-1", totalWagered: 100 },
    ...Array.from({ length: 11 }, (_, index) => ({
      affiliateCode: `player-${index + 3}`,
      userId: `user-${index + 3}`,
      totalWagered: 49 - index,
    })),
  ];
}

test("LUXDROP requests are read-only, scoped, and never leak the API key", async (t) => {
  process.env.LUXEDROP_API_KEY = "test-only-key";
  process.env.LUXEDROP_AFFILIATE_CODES = "alpha,beta";
  process.env.LUXEDROP_CODES_FORMAT = "repeat";
  process.env.LUXEDROP_PERIOD_START = "2026-12-01";
  t.mock.method(Date, "now", () => Date.parse("2027-01-15T00:00:00Z"));

  let calls = 0;
  let lastUrl;
  t.mock.method(globalThis, "fetch", async (input, options) => {
    calls += 1;
    const upstream = new Request(input, options);
    lastUrl = new URL(upstream.url);

    assert.equal(upstream.method, "GET");
    assert.equal(upstream.body, null);
    assert.equal(upstream.headers.get("x-api-key"), "test-only-key");
    assert.equal(lastUrl.origin, "https://api.luxdrop.com");
    assert.equal(lastUrl.pathname, "/external/affiliates");
    assert.deepEqual(lastUrl.searchParams.getAll("codes"), ["alpha", "beta"]);
    assert.equal(lastUrl.searchParams.has("apiKey"), false);

    const startDate = lastUrl.searchParams.get("startDate");
    const endDate = lastUrl.searchParams.get("endDate");
    return new Response(JSON.stringify({
      startDate,
      endDate: endDate ? iso(endDate) : undefined,
      updatedAt: "2027-01-15T00:00:00Z",
      affiliates: affiliateEntries(),
    }), { headers: { "content-type": "application/json" } });
  });

  const { default: worker } = await import("../dist/server/index.js");
  const request = (path) => worker.fetch(new Request(`http://localhost${path}`), {}, { waitUntil() {}, passThroughOnException() {} });

  const historical = await request("/api/leaderboard?period=2026-12-01");
  assert.equal(historical.status, 200, await historical.clone().text());
  const data = await historical.json();

  assert.equal(data.platform, "luxdrop");
  assert.equal(data.name, "LUXDROP");
  assert.equal(lastUrl.searchParams.get("startDate"), "2026-12-01");
  assert.equal(lastUrl.searchParams.get("endDate"), "2026-12-15");
  assert.equal(data.players.length, 11);
  assert.equal(data.players[0].name, "alpha");
  assert.equal(data.players[0].winnings, "$575");
  assert.equal(data.players[10].winnings, "$0");
  assert.deepEqual(data.players.map((player) => player.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(data.totalPlayers, 13);
  assert.equal(data.prizePool, 1250);
  assert.equal(JSON.stringify(data).includes("test-only-key"), false);

  const missing = await request("/api/leaderboard?period=2026-07-01");
  assert.equal(missing.status, 404);
  assert.equal(calls, 1);

  const live = await request("/api/leaderboard");
  assert.equal(live.status, 200);
  assert.equal(lastUrl.searchParams.get("startDate"), "2027-01-15");
  assert.equal(lastUrl.searchParams.has("endDate"), false);
  assert.deepEqual((await live.json()).completedPeriods.map((period) => period.id), ["2026-12-31", "2026-12-16", "2026-12-01"]);
});

test("removed and unknown leaderboard selectors never contact an upstream API", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    throw new Error("No upstream request is expected");
  });
  const { default: worker } = await import("../dist/server/index.js");
  for (const platform of ["csbolt", "reels", "gamba", "unknown"]) {
    const response = await worker.fetch(new Request(`http://localhost/api/leaderboard?platform=${platform}`), {}, {
      waitUntil() {}, passThroughOnException() {},
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { players: [], error: "Unknown leaderboard platform." });
  }
  assert.equal(calls, 0);
});

test("GEMBLR preserves USD payouts and provider dates, and coalesces and backs off reads", async (t) => {
  process.env.GEMBLR_API_KEY = "gemblr-test-only-key";
  let now = Date.parse("2026-12-28T12:00:00Z");
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  let fail = false;
  t.mock.method(globalThis, "fetch", async (input, options) => {
    calls++;
    const request = new Request(input, options);
    assert.equal(request.url, "https://api.gemblr.com/users/me/leaderboards");
    assert.equal(request.method, "GET");
    assert.equal(request.body, null);
    assert.equal(request.headers.get("authorization"), "Bearer gemblr-test-only-key");
    if (fail) return new Response("gemblr-test-only-key: private failure", { status: 429 });
    return Response.json([{ name: "DirtyGamblers $1,500 Monthly Race", endsAt: "2027-01-27T04:30:00+05:30", standings: [
      { position: 2, username: "SecondPlayer", wageredUsd: 120.4, prizeUsd: 300 },
      { position: 4, username: "FourthPlayer", wageredUsd: 10, prizeUsd: null },
      { position: 1, username: "FirstPlayer", wageredUsd: 500.25, prizeUsd: 750 },
    ] }]);
  });
  const { default: worker } = await import("../dist/server/index.js");
  const request = (path) => worker.fetch(new Request(`http://localhost${path}`), {}, { waitUntil() {}, passThroughOnException() {} });
  const [first, concurrent] = await Promise.all([request("/api/leaderboard?platform=gemblr"), request("/api/leaderboard?platform=gemblr")]);
  assert.equal(first.status, 200);
  assert.equal(concurrent.status, 200);
  assert.equal(calls, 1);
  const data = await first.json();
  assert.equal(data.platform, "gemblr");
  assert.equal(data.currency, "USD");
  assert.equal(data.prizePool, 1500);
  assert.equal(data.prizePoolLabel, "MONTHLY PRIZE POOL");
  assert.deepEqual(data.players.map((player) => player.rank), [1, 2, 4]);
  assert.deepEqual(data.players.map((player) => player.winnings), ["$750", "$300", "—"]);
  assert.equal(data.totalWagered, 630.65);
  assert.equal(data.totalPlayers, 3);
  assert.equal(data.sourceWindow.from, undefined);
  assert.equal(data.sourceWindow.to, Date.parse("2027-01-26T23:00:00Z"));
  assert.deepEqual(data.completedPeriods, []);
  assert.equal(JSON.stringify(data).includes("gemblr-test-only-key"), false);
  assert.equal((await request("/api/leaderboard?platform=gemblr&period=2026-12-01")).status, 404);
  assert.equal(calls, 1);
  now += 300001;
  fail = true;
  const stale = await (await request("/api/leaderboard?platform=gemblr")).json();
  assert.equal(stale.stale, true);
  assert.equal(stale.prizePool, 1500);
  assert.equal(calls, 2);
  assert.equal((await (await request("/api/leaderboard?platform=gemblr")).json()).stale, true);
  assert.equal(calls, 2);
});

const coldId = "019a5f3c-7e21-7c4a-9b1d-2f6e8a4c1d30";
const pastColdId = "019a5f3c-7e21-7c4a-9b1d-2f6e8a4c1d31";
function coldRace(overrides = {}) {
  return {
    id: coldId, name: "DGxCOLD 1", status: "active",
    startDate: "2026-12-26T21:00:00Z", endDate: "2027-01-09T21:00:00Z", prizePool: 125000,
    payoutDistribution: [60000, 30000, 17500, 7500, 5000, 5000].map((reward, index) => ({ rank: index + 1, reward })),
    participants: [
      { rank: 2, userDisplayName: "Second", points: 150000, wagered: 900000, reward: 30000 },
      { rank: 1, userDisplayName: "First", points: 250000, wagered: 100001, reward: 60000 },
    ], ...overrides,
  };
}
function coldBody(items) {
  return { success: true, data: { items, pagination: { page: 1, pageSize: 100, total: items.length, totalPages: items.length ? 1 : 0 } } };
}

test("COLDGG separates wager Points from prize Coins, shares history reads and respects Retry-After", async (t) => {
  process.env.COLD_API_KEY = "cold-test-only-key";
  t.after(() => { delete process.env.COLD_API_KEY; });
  let now = Date.parse("2026-12-29T12:00:00Z");
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  let fail = false;
  t.mock.method(globalThis, "fetch", async (input, options) => {
    calls++;
    const upstream = new Request(input, options);
    const url = new URL(upstream.url);
    assert.equal(url.origin, "https://cold.gg");
    assert.equal(url.pathname, "/api/public/v1/affiliate/races");
    assert.equal(url.searchParams.get("participantCount"), "11");
    assert.equal(url.searchParams.get("pageSize"), "100");
    assert.equal(url.searchParams.has("apiKey"), false);
    assert.equal(upstream.method, "GET");
    assert.equal(upstream.body, null);
    assert.equal(upstream.headers.get("authorization"), "Bearer cold-test-only-key");
    assert.equal(options.redirect, "error");
    if (fail) return new Response("cold-test-only-key private failure", { status: 429, headers: { "retry-after": "1200" } });
    return Response.json(coldBody([coldRace({ id: pastColdId, status: "finished", startDate: "2026-12-01T21:00:00Z", endDate: "2026-12-15T21:00:00Z" }), coldRace()]));
  });
  const { default: worker } = await import("../dist/server/index.js");
  const request = (query = "") => worker.fetch(new Request(`http://localhost/api/leaderboard?platform=coldgg${query}`), {}, { waitUntil() {}, passThroughOnException() {} });
  const responses = await Promise.all([request(), request(), request(`&period=${pastColdId}`)]);
  assert.equal(calls, 1);
  for (const response of responses) assert.equal(response.status, 200, await response.clone().text());
  const data = await responses[0].json();
  assert.equal(data.currency, "COINS");
  assert.equal(data.wagerUnit, "points");
  assert.equal(data.prizeUnit, "coins");
  assert.equal(data.prizePool, 1250);
  assert.deepEqual(data.prizes, [600, 300, 175, 75, 50, 50]);
  assert.deepEqual(data.players.map(({ name }) => name), ["First", "Second"]);
  assert.equal(data.players[0].racePoints, 250000);
  assert.equal(data.players[0].points, 1000.01);
  assert.equal(data.players[0].winnings, "600 Coins");
  assert.equal(data.players[1].winnings, "300 Coins");
  assert.equal(data.totalWagered, 10000.01);
  assert.equal(data.totalWageredLabel, "SHOWN PLAYERS WAGERED");
  assert.equal(data.raceStatus, "active");
  assert.equal(data.sourceWindow.to, Date.parse("2027-01-09T21:00:00Z"));
  assert.deepEqual(data.completedPeriods.map(({ id }) => id), [pastColdId]);
  const historical = await responses[2].json();
  assert.equal(historical.raceStatus, "finished");
  assert.equal(historical.players[0].winnings, "600 Coins");
  assert.equal(historical.wagerUnit, "points");
  assert.equal(JSON.stringify(data).includes("cold-test-only-key"), false);
  assert.equal((await request("&period=../../user/me")).status, 404);
  assert.equal((await request(`&period=${coldId}`)).status, 404);
  assert.equal(calls, 1);
  now += 300001;
  fail = true;
  assert.equal((await (await request()).json()).stale, true);
  assert.equal(calls, 2);
  now += 600001;
  assert.equal((await (await request()).json()).stale, true);
  assert.equal(calls, 2, "Retry-After greater than the regular five-minute cache must be honored");
  now += 600001;
  assert.equal((await (await request()).json()).stale, true);
  assert.equal(calls, 3);
});

test("COLDGG handles empty, upcoming, settling, final, null wagers and malformed data without inventing players", async (t) => {
  process.env.COLD_API_KEY = "cold-test-only-key";
  t.after(() => { delete process.env.COLD_API_KEY; });
  let now = Date.parse("2027-02-01T00:00:00Z");
  t.mock.method(Date, "now", () => now);
  let payload = coldBody([]);
  t.mock.method(globalThis, "fetch", async () => Response.json(payload));
  const { default: worker } = await import("../dist/server/index.js");
  const request = async () => {
    now += 300001;
    return worker.fetch(new Request("http://localhost/api/leaderboard?platform=coldgg"), {}, { waitUntil() {}, passThroughOnException() {} });
  };
  let data = await (await request()).json();
  assert.equal(data.raceStatus, "none");
  assert.deepEqual(data.players, []);
  assert.equal(data.prizePool, 1250);
  assert.equal(data.sourceWindow.from, undefined);
  assert.equal(data.sourceWindow.to, undefined);
  for (const status of ["upcoming", "settling", "finished"]) {
    payload = coldBody([coldRace({ status, participants: [] })]);
    data = await (await request()).json();
    assert.equal(data.raceStatus, status);
    assert.equal(data.completedPeriods.length, status === "finished" ? 1 : 0);
    assert.deepEqual(data.players, []);
  }
  payload = coldBody([coldRace({ participants: [{ rank: 1, userDisplayName: "PrivateWager", points: 3456, wagered: null, reward: 60000 }] })]);
  data = await (await request()).json();
  assert.equal(data.totalWagered, null);
  assert.equal(data.players[0].wagerUnavailable, true);
  assert.equal(data.players[0].racePoints, 3456);
  for (const bad of [
    coldBody([coldRace({ endDate: "invalid" })]),
    coldBody([coldRace({ participants: [{ rank: 1, userDisplayName: "Bad", points: -1, wagered: 100, reward: 0 }] })]),
    coldBody([coldRace({ payoutDistribution: [{ rank: 1, reward: 60000 }, { rank: 1, reward: 60000 }] })]),
    { success: false, error: { message: "cold-test-only-key private details" } },
  ]) {
    payload = bad;
    data = await (await request()).json();
    assert.equal(data.stale, true, "malformed data preserves the last successful snapshot");
    assert.equal(data.players[0].racePoints, 3456);
    assert.equal(JSON.stringify(data).includes("cold-test-only-key"), false);
  }
});
