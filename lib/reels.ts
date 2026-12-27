import type { LeaderboardApiResult, LeaderboardPlayer } from "./leaderboard-api";
import type { LeaderboardPlatform } from "./platforms";
import { periodDate, type LeaderboardPeriod } from "./leaderboard-periods";

type RawRecord = Record<string, unknown>;
const isRecord = (value: unknown): value is RawRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function numeric(value: unknown): number | undefined {
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  if (typeof value === "string" && !value.trim()) return undefined;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}

export async function getReelsLeaderboard(
  platform: LeaderboardPlatform,
  period: LeaderboardPeriod,
  completedPeriods: LeaderboardPeriod[],
): Promise<LeaderboardApiResult> {
  const key = process.env[platform.apiKeyEnv]?.trim();
  if (!key) return { status: 500, payload: { players: [], error: "Reels.IO leaderboard is not configured." } };
  try {
    const from = periodDate(period.from, platform.timeZone);
    const to = periodDate(period.to - 1, platform.timeZone);
    const url = new URL(process.env[platform.urlEnv]?.trim() || platform.defaultUrl);
    url.searchParams.set("from", from);
    url.searchParams.set("to", to);
    const response = await fetch(url, {
      method: "GET", cache: "no-store",
      headers: { accept: "application/json", Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      return { status: 503, payload: { players: [], error: "Reels.IO leaderboard data is temporarily unavailable." } };
    }
    const payload: unknown = await response.json();
    if (!isRecord(payload) || !Array.isArray(payload.players) || payload.from !== from ||
      payload.to !== to || payload.currency !== "USD" || payload.timeZone !== platform.timeZone) {
      throw new Error("Invalid leaderboard response or window");
    }
    const totalPlayers = numeric(payload.playerCount);
    const totalWagered = numeric(payload.totalWager);
    const updatedAt = typeof payload.updatedAt === "string" ? Date.parse(payload.updatedAt) : NaN;
    if (totalPlayers === undefined || !Number.isInteger(totalPlayers) || totalPlayers < payload.players.length ||
      totalWagered === undefined || !Number.isFinite(updatedAt)) throw new Error("Invalid leaderboard totals");
    const seenRanks = new Set<number>();
    const seenIds = new Set<string>();
    const players: LeaderboardPlayer[] = payload.players.map((entry) => {
      if (!isRecord(entry)) throw new Error("Invalid player");
      const rank = numeric(entry.rank);
      const wager = numeric(entry.wager);
      const id = typeof entry.id === "string" ? entry.id.trim() : "";
      if (rank === undefined || !Number.isInteger(rank) || rank < 1 || seenRanks.has(rank) ||
        wager === undefined || id.length !== 16 || seenIds.has(id)) throw new Error("Invalid player data");
      seenRanks.add(rank);
      seenIds.add(id);
      const name = typeof entry.nickname === "string" && entry.nickname.trim() ? entry.nickname.trim() : id;
      return {
        rank, name, handle: id, initials: name.slice(0, 2).toUpperCase(), points: wager,
        winnings: new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
          .format(platform.defaultPrizes[rank - 1] ?? 0),
        movement: "same",
      };
    });
    players.sort((left, right) => left.rank - right.rank);
    return {
      status: 200,
      payload: {
        platform: platform.id, name: platform.label, currency: "USD",
        players: players.slice(0, platform.maxPlayers), totalPlayers, totalWagered,
        sourceWindow: { from: period.from, to: period.to, updatedAt, timeZone: platform.timeZone },
        prizePool: platform.defaultPrizes.reduce((total, prize) => total + prize, 0),
        prizes: platform.defaultPrizes, completedPeriods,
      },
    };
  } catch {
    // Never pass upstream error bodies or credentials through to the browser.
    return { status: 502, payload: { players: [], error: "Reels.IO leaderboard data is unavailable." } };
  }
}
