import assert from "node:assert/strict";
import test from "node:test";
import { leaderboardPeriods } from "../lib/leaderboard-periods.ts";
import { LUXDROP, GEMBLR, COLDGG, activePlatform, activePlatforms, isPlatformActive, prizePoolFor } from "../lib/platforms.ts";
import { formatLeaderboardAmount } from "../lib/leaderboard-format.ts";
import { fetchLeaderboard, leaderboardRefreshMs } from "../app/leaderboard-request.ts";
import { getGemblrLeaderboard } from "../lib/gemblr.ts";

const at = (date) => Date.parse(`${date}T00:00:00Z`);

test("GEMBLR accepts its documented response shapes and never invents missing race data", async (t) => {
  process.env.GEMBLR_API_KEY = "gemblr-test-only-key";
  t.after(() => { delete process.env.GEMBLR_API_KEY; delete process.env.GEMBLR_CAMPAIGN_CODE; });
  let payload = { name: "DirtyGamblers $1,500 Monthly Race", endsAt: null, standings: [] };
  let upstreamStatus = 200;
  let lastUrl;
  t.mock.method(globalThis, "fetch", async (input, options) => {
    const request = new Request(input, options);
    lastUrl = new URL(request.url);
    assert.equal(request.method, "GET");
    assert.equal(request.body, null);
    assert.equal(request.headers.get("authorization"), "Bearer gemblr-test-only-key");
    assert.equal(options.redirect, "error");
    return Response.json(payload, { status: upstreamStatus });
  });
  let result = await getGemblrLeaderboard(GEMBLR);
  assert.equal(result.status, 200);
  assert.equal(result.payload.prizePool, 1500);
  assert.equal(result.payload.sourceWindow.from, undefined);
  assert.equal(result.payload.sourceWindow.to, undefined);
  payload = [{ name: "Race without advertised pool", endsAt: null, standings: [
    { position: 1, username: "player", wageredUsd: 12.34, prizeUsd: null },
  ] }];
  result = await getGemblrLeaderboard(GEMBLR);
  assert.equal(result.status, 200);
  assert.equal(result.payload.prizePool, null);
  assert.equal(result.payload.players[0].winnings, "—");
  const validBoard = payload[0];
  payload = [validBoard, validBoard];
  assert.equal((await getGemblrLeaderboard(GEMBLR)).status, 409);
  process.env.GEMBLR_CAMPAIGN_CODE = "DIRTYGAMBLERS";
  payload = validBoard;
  assert.equal((await getGemblrLeaderboard(GEMBLR)).status, 200);
  assert.equal(lastUrl.searchParams.get("code"), "DIRTYGAMBLERS");
  for (const invalid of [
    { ...validBoard, endsAt: "invalid" },
    { ...validBoard, standings: [{ position: 1, username: "bad", wageredUsd: -1, prizeUsd: 10 }] },
    { ...validBoard, standings: [validBoard.standings[0], validBoard.standings[0]] },
  ]) {
    payload = invalid;
    assert.equal((await getGemblrLeaderboard(GEMBLR)).status, 502);
  }
  payload = [];
  assert.equal((await getGemblrLeaderboard(GEMBLR)).status, 404);
  upstreamStatus = 429;
  payload = { error: "gemblr-test-only-key: private provider details" };
  result = await getGemblrLeaderboard(GEMBLR);
  assert.equal(result.status, 503);
  assert.equal(result.payload.upstreamStatus, 429);
  assert.equal(JSON.stringify(result).includes("gemblr-test-only-key"), false);
});

test("the first 15-day phase stays live through its final day with no invented history", () => {
  for (const day of ["2026-12-01", "2026-12-02", "2026-12-15"]) {
    const periods = leaderboardPeriods("2026-12-01", at(day));
    assert.deepEqual(periods.current, { id: "2026-12-01", from: at("2026-12-01"), to: at("2026-12-16") });
    assert.deepEqual(periods.completed, []);
  }
});

test("rollover exposes completed 15-day phases newest first without gaps or overlaps", () => {
  const periods = leaderboardPeriods("2026-12-01", at("2027-01-15"));
  assert.equal(periods.current.id, "2027-01-15");
  assert.deepEqual(periods.completed.map((period) => period.id), ["2026-12-31", "2026-12-16", "2026-12-01"]);
  let nextStart = periods.current.from;
  for (const period of periods.completed) {
    assert.equal(period.to, nextStart);
    assert.equal((period.to - period.from) / 86400000, 15);
    nextStart = period.from;
  }
});

test("phase boundaries cross years and handle invalid settings", () => {
  const acrossYear = leaderboardPeriods("2027-12-31", at("2028-02-01"));
  assert.equal(acrossYear.current.to, at("2028-02-14"));
  assert.equal((acrossYear.current.to - acrossYear.current.from) / 86400000, 15);
  assert.equal(leaderboardPeriods("2026-02-30", at("2026-09-01")).current.id, "2026-08-31");
  assert.equal(leaderboardPeriods("2026-08-15", at("2026-09-15")).completed[0].to, at("2026-09-14"));
});

test("shared read-only requests coalesce, cache recent reads, and back off errors", async (t) => {
  let now = at("2026-08-31");
  let calls = 0;
  let fail = false;
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls += 1;
    assert.equal(options.method, "GET");
    assert.equal(options.body, undefined);
    assert.ok(url.startsWith("/api/leaderboard"));
    return new Response(JSON.stringify(fail ? { error: "Rate limited" } : { players: [] }), { status: fail ? 429 : 200 });
  });

  await Promise.all([fetchLeaderboard(), fetchLeaderboard()]);
  assert.equal(calls, 1);
  await fetchLeaderboard();
  assert.equal(calls, 1);
  now += leaderboardRefreshMs;
  await fetchLeaderboard();
  assert.equal(calls, 2);

  await fetchLeaderboard("2026-08-31");
  assert.equal(calls, 3);
  await fetchLeaderboard("2026-08-31");
  assert.equal(calls, 3);

  fail = true;
  now += leaderboardRefreshMs;
  await assert.rejects(fetchLeaderboard(), /Rate limited/);
  await assert.rejects(fetchLeaderboard(), /Rate limited/);
  assert.equal(calls, 4);
});

test("the LUXDROP platform pays the top seven and displays 11 players", () => {
  assert.equal(LUXDROP.id, "luxdrop");
  assert.equal(LUXDROP.maxPlayers, 11);
  assert.equal(prizePoolFor(LUXDROP), 1250);
  assert.deepEqual(LUXDROP.defaultPrizes, [575, 275, 150, 100, 50, 50, 50]);
});

test("a platform disappears as soon as its configured retirement time passes", () => {
  assert.equal(activePlatform(Date.parse("2026-12-01T00:00:00Z"))?.id, "luxdrop");
  const retired = { ...LUXDROP, retiresAt: "2026-12-01T00:00:00Z" };
  assert.equal(isPlatformActive(retired, Date.parse("2026-11-30T23:59:59Z")), true);
  assert.equal(isPlatformActive(retired, Date.parse("2026-12-01T00:00:00Z")), false);
  assert.equal(isPlatformActive(retired, Date.parse("2026-12-02T00:00:00Z")), false);
});

test("fetchLeaderboard scopes urls by period and keeps the default route stable", async (t) => {
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    urls.push(String(url));
    assert.equal(options.method, "GET");
    return new Response(JSON.stringify({ players: [] }), { status: 200 });
  });

  await fetchLeaderboard();
  await fetchLeaderboard("2026-08-31");

  assert.deepEqual(urls, [
    "/api/leaderboard",
    "/api/leaderboard?period=2026-08-31",
  ]);
});

test("LuxDrop, GEMBLR, and COLDGG keep their current request caches separate", async (t) => {
  t.mock.method(Date, "now", () => at("2028-01-01"));
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    urls.push(url);
    assert.equal(options.method, "GET");
    return Response.json({ platform: new URL(String(url), "http://localhost").searchParams.get("platform") ?? "luxdrop", players: [] });
  });
  const [luxdrop, gemblr, coldgg] = await Promise.all([
    fetchLeaderboard(), fetchLeaderboard(undefined, "gemblr"), fetchLeaderboard(undefined, "coldgg"),
  ]);
  assert.equal(luxdrop.platform, "luxdrop");
  assert.equal(gemblr.platform, "gemblr");
  assert.equal(coldgg.platform, "coldgg");
  assert.equal((await fetchLeaderboard(undefined, "gemblr")).platform, "gemblr");
  assert.equal((await fetchLeaderboard(undefined, "coldgg")).platform, "coldgg");
  assert.deepEqual(urls, ["/api/leaderboard", "/api/leaderboard?platform=gemblr", "/api/leaderboard?platform=coldgg"]);
});

test("COLDGG displays wager Points and pays 1,250 Coins across six places", () => {
  assert.deepEqual(activePlatforms().map(({ id }) => id), ["luxdrop", "gemblr", "coldgg"]);
  assert.equal(prizePoolFor(COLDGG), 1250);
  assert.deepEqual(COLDGG.defaultPrizes, [600, 300, 175, 75, 50, 50]);
  assert.equal(COLDGG.unit, "points");
  assert.equal(COLDGG.prizeUnit, "coins");
  assert.equal(formatLeaderboardAmount(1250, "points"), "1,250 Points");
  assert.equal(formatLeaderboardAmount(1250, "coins"), "1,250 Coins");
  assert.equal(formatLeaderboardAmount(0.01, "points"), "0.01 Points");
  assert.equal(formatLeaderboardAmount(1250), "$1,250");
});
