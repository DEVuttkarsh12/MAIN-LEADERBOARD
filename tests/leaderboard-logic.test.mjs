import assert from "node:assert/strict";
import test from "node:test";
import { leaderboardPeriods, monthlyLeaderboardPeriods, periodDate } from "../lib/leaderboard-periods.ts";
import { LUXDROP, REELS, activePlatform, isPlatformActive, prizePoolFor } from "../lib/platforms.ts";
import { fetchLeaderboard, leaderboardRefreshMs } from "../app/leaderboard-request.ts";

const at = (date) => Date.parse(`${date}T00:00:00Z`);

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

test("Reels calendar months use London boundaries through rollover, daylight saving, and leap years", () => {
  const december = monthlyLeaderboardPeriods("2026-12-01", at("2026-12-31"));
  assert.deepEqual(december.current, { id: "2026-12-01", from: at("2026-12-01"), to: at("2027-01-01") });
  assert.deepEqual(december.completed, []);
  const january = monthlyLeaderboardPeriods("2026-12-01", at("2027-01-01"));
  assert.equal(january.current.id, "2027-01-01");
  assert.deepEqual(january.completed, [december.current]);
  const march = monthlyLeaderboardPeriods("2026-12-01", at("2027-03-15")).current;
  assert.equal(new Date(march.to).toISOString(), "2027-03-31T23:00:00.000Z");
  assert.equal(periodDate(march.to - 1, "Europe/London"), "2027-03-31");
  const october = monthlyLeaderboardPeriods("2026-12-01", at("2027-10-15")).current;
  assert.equal(new Date(october.from).toISOString(), "2027-09-30T23:00:00.000Z");
  assert.equal(new Date(october.to).toISOString(), "2027-11-01T00:00:00.000Z");
  const february = monthlyLeaderboardPeriods("2026-12-01", at("2028-02-15")).current;
  assert.equal((february.to - february.from) / 86400000, 29);
  assert.equal(monthlyLeaderboardPeriods("bad", at("2026-12-27")).current.id, "2026-12-01");
  assert.equal(prizePoolFor(REELS), 1000);
  assert.deepEqual(REELS.defaultPrizes, [500, 250, 150, 50, 50]);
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

test("LuxDrop and Reels never share cached data for the same period id", async (t) => {
  t.mock.method(Date, "now", () => at("2028-01-01"));
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    urls.push(url);
    assert.equal(options.method, "GET");
    return Response.json({ platform: String(url).includes("platform=reels") ? "reels" : "luxdrop", players: [] });
  });
  const [luxdrop, reels] = await Promise.all([
    fetchLeaderboard("2026-12-01"), fetchLeaderboard("2026-12-01", "reels"),
  ]);
  assert.equal(luxdrop.platform, "luxdrop");
  assert.equal(reels.platform, "reels");
  assert.equal((await fetchLeaderboard("2026-12-01", "reels")).platform, "reels");
  assert.deepEqual(urls, ["/api/leaderboard?period=2026-12-01", "/api/leaderboard?period=2026-12-01&platform=reels"]);
});
