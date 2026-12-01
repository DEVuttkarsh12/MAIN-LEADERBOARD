import assert from "node:assert/strict";
import test from "node:test";
import { biweeklyPeriods } from "../lib/leaderboard-periods.ts";
import { LUXEDROP, activePlatform, isPlatformActive, prizePoolFor } from "../lib/platforms.ts";
import { fetchLeaderboard, leaderboardRefreshMs } from "../app/leaderboard-request.ts";

const at = (date) => Date.parse(`${date}T00:00:00Z`);

test("the first 14-day phase stays live through its final day with no invented history", () => {
  for (const day of ["2026-08-31", "2026-09-01", "2026-09-13"]) {
    const periods = biweeklyPeriods("2026-08-31", at(day));
    assert.deepEqual(periods.current, { id: "2026-08-31", from: at("2026-08-31"), to: at("2026-09-14") });
    assert.deepEqual(periods.completed, []);
  }
});

test("rollover exposes completed biweekly phases newest first without gaps or overlaps", () => {
  const periods = biweeklyPeriods("2026-08-31", at("2026-12-01"));
  assert.equal(periods.current.id, "2026-11-23");
  assert.deepEqual(periods.completed.map((period) => period.id), [
    "2026-11-09", "2026-10-26", "2026-10-12", "2026-09-28", "2026-09-14", "2026-08-31",
  ]);
  let nextStart = periods.current.from;
  for (const period of periods.completed) {
    assert.equal(period.to, nextStart);
    assert.equal((period.to - period.from) / 86400000, 14);
    nextStart = period.from;
  }
});

test("phase boundaries cross years and handle invalid settings", () => {
  const acrossYear = biweeklyPeriods("2027-12-31", at("2028-02-01"));
  assert.equal(acrossYear.current.to, at("2028-02-11"));
  assert.equal((acrossYear.current.to - acrossYear.current.from) / 86400000, 14);
  assert.equal(biweeklyPeriods("2026-02-30", at("2026-09-01")).current.id, "2026-08-31");
  assert.equal(biweeklyPeriods("2026-08-15", at("2026-09-15")).completed[0].to, at("2026-09-12"));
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

test("the LUXEDROP platform advertises the full 11-player prize pool", () => {
  assert.equal(LUXEDROP.id, "luxedrop");
  assert.equal(LUXEDROP.maxPlayers, 11);
  assert.equal(prizePoolFor(LUXEDROP), 1250);
  assert.deepEqual(LUXEDROP.defaultPrizes, [500, 250, 150, 100, 50, 50, 50, 25, 25, 25, 25]);
});

test("a platform disappears as soon as its configured retirement time passes", () => {
  assert.equal(activePlatform(Date.parse("2026-12-01T00:00:00Z"))?.id, "luxedrop");
  const retired = { ...LUXEDROP, retiresAt: "2026-12-01T00:00:00Z" };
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
