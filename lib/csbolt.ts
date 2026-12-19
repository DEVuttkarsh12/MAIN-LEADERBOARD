import type { LeaderboardApiResult, LeaderboardPlayer } from "./leaderboard-api";
import type { LeaderboardPlatform } from "./platforms";
import { formatLeaderboardAmount } from "./leaderboard-format";

type RawRecord = Record<string, unknown>;
const isRecord = (value: unknown): value is RawRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function numeric(value: unknown): number | undefined {
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  if (typeof value === "string" && !value.trim()) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

export async function getCsboltLeaderboard(platform: LeaderboardPlatform): Promise<LeaderboardApiResult> {
  const key = process.env[platform.apiKeyEnv]?.trim();
  if (!key) {
    return { status: 500, payload: { players: [], error: "CSBolt leaderboard is not configured." } };
  }

  try {
    const url = new URL(process.env[platform.urlEnv]?.trim() || platform.defaultUrl);
    url.searchParams.delete("key");
    const response = await fetch(url, {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json", "X-API-Key": key },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      return { status: 503, payload: { players: [], error: "CSBolt leaderboard data is temporarily unavailable." } };
    }

    const payload: unknown = await response.json();
    if (!isRecord(payload) || !isRecord(payload.leaderboard) || !Array.isArray(payload.entries)) {
      throw new Error("Invalid leaderboard response");
    }

    const board = payload.leaderboard;
    const from = typeof board.startsAt === "string" ? Date.parse(board.startsAt) : NaN;
    const to = typeof board.endsAt === "string" ? Date.parse(board.endsAt) : NaN;
    const status = board.status;
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from ||
      !["upcoming", "live", "paused", "ended"].includes(String(status))) {
      throw new Error("Invalid leaderboard window");
    }

    const players: LeaderboardPlayer[] = [];
    const seenPlaces = new Set<number>();
    for (const entry of payload.entries) {
      if (!isRecord(entry)) throw new Error("Invalid player");
      const place = numeric(entry.place);
      const wagered = numeric(entry.wagered);
      if (place === undefined || !Number.isInteger(place) || place < 1 || seenPlaces.has(place) ||
        wagered === undefined || wagered < 0 || typeof entry.name !== "string" || !entry.name.trim()) {
        throw new Error("Invalid player data");
      }
      seenPlaces.add(place);
      const name = entry.hidden === true ? "Hidden" : entry.name.trim();
      players.push({
        rank: place,
        name,
        handle: `csbolt-place-${place}`,
        initials: name.slice(0, 2).toUpperCase(),
        // CSBolt's un-suffixed amounts are hundredths of a coin, not dollars.
        points: wagered / 100,
        winnings: formatLeaderboardAmount(platform.defaultPrizes[place - 1] ?? 0, "coins"),
        movement: "same",
      });
    }
    players.sort((left, right) => left.rank - right.rank);

    const updatedAt = typeof payload.updatedAt === "string" ? Date.parse(payload.updatedAt) : NaN;
    const days = (to - from) / 86400000;
    const payoutName = isRecord(payload.streamer) && typeof payload.streamer.name === "string"
      ? payload.streamer.name : "DirtyGamblers";
    return {
      status: 200,
      payload: {
        platform: platform.id,
        name: platform.label,
        currency: "coins",
        players: players.slice(0, platform.maxPlayers),
        totalPlayers: players.length,
        totalWagered: players.reduce((total, player) => total + player.points, 0),
        sourceWindow: { from, to, updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now() },
        prizePool: platform.defaultPrizes.reduce((total, prize) => total + prize, 0),
        prizes: platform.defaultPrizes,
        prizePoolLabel: Number.isInteger(days) ? `${days}-DAY PRIZE POOL` : "PRIZE POOL",
        leaderboardStatus: status,
        secondsLeft: numeric(board.secondsLeft),
        payoutNote: board.prizesPaidBy === "streamer" ? `Prizes paid by ${payoutName}.` : undefined,
        // The upstream endpoint exposes the current board only, with no history API.
        completedPeriods: [],
      },
    };
  } catch {
    return { status: 502, payload: { players: [], error: "CSBolt leaderboard data is unavailable." } };
  }
}
