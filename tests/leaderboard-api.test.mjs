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
  for (const platform of ["csbolt", "unknown"]) {
    const response = await worker.fetch(new Request(`http://localhost/api/leaderboard?platform=${platform}`), {}, {
      waitUntil() {}, passThroughOnException() {},
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { players: [], error: "Unknown leaderboard platform." });
  }
  assert.equal(calls, 0);
});

test("Reels reads monthly USD wagers with private Bearer auth, original ranks, history, and safe failures", async (t) => {
  process.env.REELS_API_KEY = "reels-test-only-key";
  process.env.REELS_PERIOD_START = "2026-12-01";
  let now = Date.parse("2026-12-27T12:00:00Z");
  t.mock.method(Date, "now", () => now);
  let calls = 0;
  let mode = "valid";
  const windows = [];
  t.mock.method(globalThis, "fetch", async (input, options) => {
    calls++;
    const request = new Request(input, options);
    const url = new URL(request.url);
    assert.equal(request.method, "GET");
    assert.equal(request.body, null);
    assert.equal(request.headers.get("authorization"), "Bearer reels-test-only-key");
    assert.equal(request.headers.has("x-api-key"), false);
    assert.equal(url.origin + url.pathname, "https://cryptox-crm.up.railway.app/api/v1/creator-api/wager");
    assert.deepEqual([...url.searchParams.keys()], ["from", "to"]);
    windows.push([url.searchParams.get("from"), url.searchParams.get("to")]);
    if (mode === "failure") return new Response("reels-test-only-key: private upstream error", { status: 401 });
    return Response.json({
      from: mode === "bad-window" ? "2020-01-01" : url.searchParams.get("from"),
      to: url.searchParams.get("to"), timeZone: "Europe/London", currency: "USD",
      updatedAt: new Date(now).toISOString(), playerCount: 13, totalWager: "3210.98",
      players: Array.from({ length: 13 }, (_, index) => ({
        rank: index + 1, id: String(index + 1).padStart(16, "0"),
        nickname: index === 5 ? null : `Nickname${index + 1}`,
        wager: String(1000.25 - index),
      })).reverse(),
    });
  });
  const { default: worker } = await import("../dist/server/index.js");
  const request = (path) => worker.fetch(new Request(`http://localhost${path}`), {}, { waitUntil() {}, passThroughOnException() {} });
  const [first, coalesced] = await Promise.all([request("/api/leaderboard?platform=reels"), request("/api/leaderboard?platform=reels")]);
  assert.equal(first.status, 200);
  assert.equal(coalesced.status, 200);
  assert.equal(calls, 1);
  const data = await first.json();
  assert.equal(data.platform, "reels");
  assert.equal(data.currency, "USD");
  assert.equal(data.players.length, 11);
  assert.deepEqual(data.players.map((player) => player.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(data.players.slice(0, 6).map((player) => player.winnings), ["$500", "$250", "$150", "$50", "$50", "$0"]);
  assert.equal(data.players[0].points, 1000.25);
  assert.equal(data.players[5].name, "0000000000000006");
  assert.equal(data.prizePool, 1000);
  assert.equal(data.totalPlayers, 13);
  assert.equal(data.totalWagered, 3210.98);
  assert.equal(data.sourceWindow.from, Date.parse("2026-12-01T00:00:00Z"));
  assert.equal(data.sourceWindow.to, Date.parse("2027-01-01T00:00:00Z"));
  assert.equal(data.sourceWindow.timeZone, "Europe/London");
  assert.deepEqual(data.completedPeriods, []);
  assert.equal(JSON.stringify(data).includes("reels-test-only-key"), false);
  assert.equal((await request("/api/leaderboard?platform=reels&period=2026-11-01")).status, 404);
  assert.equal(calls, 1);
  now = Date.parse("2027-01-02T12:00:00Z");
  const current = await (await request("/api/leaderboard?platform=reels")).json();
  assert.deepEqual(current.completedPeriods.map((period) => period.id), ["2026-12-01"]);
  assert.equal((await request("/api/leaderboard?platform=reels&period=2026-12-01")).status, 200);
  assert.deepEqual(windows.slice(0, 3), [["2026-12-01", "2026-12-31"], ["2027-01-01", "2027-01-31"], ["2026-12-01", "2026-12-31"]]);
  now = Date.parse("2027-03-15T12:00:00Z");
  mode = "bad-window";
  assert.equal((await request("/api/leaderboard?platform=reels")).status, 502);
  assert.deepEqual(windows.at(-1), ["2027-03-01", "2027-03-31"]);
  mode = "failure";
  const failure = await request("/api/leaderboard?platform=reels");
  assert.equal(failure.status, 503);
  const failureText = await failure.text();
  assert.equal(failureText.includes("reels-test-only-key"), false);
  assert.equal(failureText.includes("private upstream error"), false);
});
