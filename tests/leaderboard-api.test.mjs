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

test("CSBolt uses private header authentication, coin units, and the provider's board window", async (t) => {
  process.env.CSBOLT_API_KEY = "csbolt-test-only-key";
  let now = Date.parse("2026-12-19T12:00:00Z");
  t.mock.method(Date, "now", () => now);
  let status = "live";
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (input, options) => {
    calls++;
    const upstream = new Request(input, options);
    assert.equal(upstream.url, "https://csbolt.gg/api/v1/leaderboard");
    assert.equal(upstream.method, "GET");
    assert.equal(upstream.body, null);
    assert.equal(upstream.headers.get("x-api-key"), "csbolt-test-only-key");
    return Response.json({
      streamer: { name: "DirtyGamblers" },
      currency: "coins",
      coinsPerUsd: 1.75,
      updatedAt: "2026-12-19T12:00:00Z",
      leaderboard: {
        status,
        startsAt: "2026-12-18T22:15:00Z",
        endsAt: "2027-01-01T22:15:00Z",
        secondsLeft: 3600,
        prizePool: 50000,
        prizePoolUsd: 285.71,
        prizesPaidBy: "streamer",
      },
      entries: [
        { place: 2, name: "PrivateName", hidden: true, wagered: 50000, wageredUsd: 285.71 },
        { place: 1, name: "PublicPlayer", hidden: false, wagered: 100000, wageredUsd: 571.43 },
        { place: 6, name: "SixthPlayer", hidden: false, wagered: 1250 },
      ],
    });
  });

  const { default: worker } = await import("../dist/server/index.js");
  const request = (path) => worker.fetch(new Request(`http://localhost${path}`), {}, { waitUntil() {}, passThroughOnException() {} });
  for (status of ["live", "upcoming", "paused", "ended"]) {
    now += 61000;
    const response = await request("/api/leaderboard?platform=csbolt");
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.platform, "csbolt");
    assert.equal(data.currency, "coins");
    assert.equal(data.prizePool, 500);
    assert.equal(data.totalWagered, 1512.5);
    assert.deepEqual(data.players.map((player) => player.rank), [1, 2, 6]);
    assert.equal(data.players[0].points, 1000);
    assert.equal(data.players[0].winnings, "250 coins");
    assert.equal(data.players[1].name, "Hidden");
    assert.equal(data.players[1].winnings, "150 coins");
    assert.equal(data.players[2].winnings, "0 coins");
    assert.equal(data.sourceWindow.from, Date.parse("2026-12-18T22:15:00Z"));
    assert.equal(data.sourceWindow.to, Date.parse("2027-01-01T22:15:00Z"));
    assert.equal(data.leaderboardStatus, status);
    assert.equal(data.secondsLeft, 3600);
    assert.equal(data.prizePoolLabel, "14-DAY PRIZE POOL");
    assert.equal(data.payoutNote, "Prizes paid by DirtyGamblers.");
    assert.deepEqual(data.completedPeriods, []);
    assert.equal(JSON.stringify(data).includes("csbolt-test-only-key"), false);
    assert.equal(JSON.stringify(data).includes("PrivateName"), false);
  }
  assert.equal(calls, 4);
  assert.equal((await request("/api/leaderboard?platform=csbolt&period=2026-12-01")).status, 404);
  assert.equal((await request("/api/leaderboard?platform=unknown")).status, 400);
  assert.equal(calls, 4);
});
