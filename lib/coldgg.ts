import type { LeaderboardApiResult, LeaderboardPlayer } from "./leaderboard-api";
import type { LeaderboardPlatform } from "./platforms";
import { prizePoolFor } from "./platforms";
import { formatLeaderboardAmount } from "./leaderboard-format";

type RecordValue = Record<string, unknown>;
type ColdRace = {
  id: string;
  name: string;
  status: "upcoming" | "active" | "settling" | "finished" | "cancelled";
  from: number;
  to: number;
  prizePool: number;
  prizes: number[];
  players: LeaderboardPlayer[];
};

export const coldRaceIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const record = (value: unknown): value is RecordValue => typeof value === "object" && value !== null && !Array.isArray(value);
function whole(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid race number");
  return value;
}
function text(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("Invalid race text");
  return value.trim();
}
function timestamp(value: unknown): number {
  const date = Date.parse(text(value));
  if (!Number.isFinite(date)) throw new Error("Invalid race date");
  return date;
}

function normalizeRace(value: unknown): ColdRace {
  if (!record(value) || !Array.isArray(value.payoutDistribution) || !Array.isArray(value.participants)) throw new Error("Invalid race");
  const id = text(value.id);
  const status = text(value.status);
  if (!coldRaceIdPattern.test(id) || !["upcoming", "active", "settling", "finished", "cancelled"].includes(status)) throw new Error("Invalid race identity");
  const from = timestamp(value.startDate);
  const to = timestamp(value.endDate);
  if (to <= from) throw new Error("Invalid race window");
  const prizePool = whole(value.prizePool) / 100;
  const prizes: number[] = [];
  const paidRanks = new Set<number>();
  for (const payout of value.payoutDistribution) {
    if (!record(payout)) throw new Error("Invalid payout");
    const rank = whole(payout.rank);
    if (rank < 1 || rank > 20 || paidRanks.has(rank)) throw new Error("Invalid payout rank");
    paidRanks.add(rank);
    prizes[rank - 1] = whole(payout.reward) / 100;
  }
  const seenRanks = new Set<number>();
  const players = value.participants.map((participant): LeaderboardPlayer => {
    if (!record(participant)) throw new Error("Invalid participant");
    const rank = whole(participant.rank);
    if (rank < 1 || seenRanks.has(rank)) throw new Error("Invalid participant rank");
    seenRanks.add(rank);
    const name = text(participant.userDisplayName);
    const wager = participant.wagered === null ? null : whole(participant.wagered) / 100;
    return {
      rank, name, handle: `coldgg-position-${rank}`, initials: name.slice(0, 2).toUpperCase(),
      // Cold's points are a score, not a currency amount. Preserve its rank and score.
      points: wager ?? 0, racePoints: whole(participant.points), wagerUnavailable: wager === null,
      winnings: formatLeaderboardAmount(whole(participant.reward) / 100, "coins"), movement: "same",
    };
  }).sort((left, right) => left.rank - right.rank);
  return { id, name: text(value.name), status: status as ColdRace["status"], from, to, prizePool,
    prizes: Array.from({ length: prizes.length }, (_, index) => prizes[index] ?? 0), players };
}

function retryDelay(response: Response): number {
  const header = response.headers.get("retry-after");
  if (!header) return 60_000;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : Math.max(60_000, Date.parse(header) - Date.now()) || 60_000;
}

/** One cached, read-only request supplies live standings and the latest 100 races. */
export async function fetchColdggRaces(platform: LeaderboardPlatform): Promise<LeaderboardApiResult> {
  const key = process.env[platform.apiKeyEnv]?.trim();
  if (!key) return { status: 500, payload: { players: [], error: "COLDGG leaderboard is not configured." } };
  try {
    const url = new URL(process.env[platform.urlEnv]?.trim() || platform.defaultUrl);
    url.searchParams.set("participantCount", String(platform.maxPlayers));
    url.searchParams.set("page", "1");
    url.searchParams.set("pageSize", "100");
    const response = await fetch(url, {
      method: "GET", cache: "no-store", redirect: "error",
      headers: { accept: "application/json", Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return {
      status: 503, retryAfterMs: response.status === 429 ? retryDelay(response) : undefined,
      payload: { players: [], error: "COLDGG race data is temporarily unavailable.", upstreamStatus: response.status },
    };
    const body: unknown = await response.json();
    if (!record(body) || body.success !== true || !record(body.data) || !Array.isArray(body.data.items) || !record(body.data.pagination)) throw new Error("Invalid race list");
    const races = body.data.items.map(normalizeRace);
    if (new Set(races.map((race) => race.id)).size !== races.length) throw new Error("Duplicate race");
    return { status: 200, payload: { races, historyHasMore: whole(body.data.pagination.totalPages) > 1, fetchedAt: Date.now() } };
  } catch {
    return { status: 502, payload: { players: [], error: "COLDGG race data is unavailable." } };
  }
}

export function buildColdggLeaderboard(platform: LeaderboardPlatform, index: RecordValue, periodId: string | null): LeaderboardApiResult {
  const races = (index.races as ColdRace[]).filter((race) => race.status !== "cancelled");
  const newest = [...races].sort((left, right) => right.from - left.from);
  const completed = newest.filter((race) => race.status === "finished");
  const current = newest.find((race) => race.status === "active")
    ?? newest.find((race) => race.status === "settling")
    ?? [...races].sort((left, right) => left.from - right.from).find((race) => race.status === "upcoming")
    ?? completed[0];
  const race = periodId === null ? current : completed.find((entry) => entry.id === periodId);
  if (periodId !== null && !race) return { status: 404, payload: { players: [], error: "That completed COLDGG race is not available." } };
  const players = race?.players.slice(0, platform.maxPlayers) ?? [];
  return {
    status: 200,
    payload: {
      platform: platform.id, name: platform.label, currency: "COINS",
      wagerUnit: platform.unit, prizeUnit: platform.prizeUnit, raceName: race?.name,
      raceStatus: race?.status ?? "none", players,
      // The list endpoint returns the top players, not an aggregate for the entire race.
      totalWagered: players.some((player) => player.wagerUnavailable) ? null : players.reduce((sum, player) => sum + player.points, 0),
      totalWageredLabel: "SHOWN PLAYERS WAGERED",
      prizePool: race?.prizePool ?? prizePoolFor(platform), prizes: race?.prizes ?? platform.defaultPrizes,
      prizePoolLabel: platform.prizePoolLabel,
      sourceWindow: { from: race?.from, to: race?.to, updatedAt: index.fetchedAt, timeZone: "UTC" },
      completedPeriods: completed.map(({ id, from, to }) => ({ id, from, to })),
      historyHasMore: index.historyHasMore, stale: index.stale === true,
    },
  };
}
