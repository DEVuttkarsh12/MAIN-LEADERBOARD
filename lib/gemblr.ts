import type { LeaderboardApiResult, LeaderboardPlayer } from "./leaderboard-api";
import type { LeaderboardPlatform } from "./platforms";

type RawRecord = Record<string, unknown>;
const isRecord = (value: unknown): value is RawRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function amount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function advertisedPrizePool(name: string): number | null {
  // The export has no pool field. Use the advertised amount in the race title,
  // never the sum of prizes belonging only to the players currently enrolled.
  const match = name.match(/\$\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)(?![\d,.])/);
  const value = match ? Number(match[1].replaceAll(",", "")) : NaN;
  return Number.isFinite(value) ? value : null;
}

export async function getGemblrLeaderboard(platform: LeaderboardPlatform): Promise<LeaderboardApiResult> {
  const key = process.env[platform.apiKeyEnv]?.trim();
  if (!key) return { status: 500, payload: { players: [], error: "GEMBLR leaderboard is not configured." } };
  try {
    const url = new URL(process.env[platform.urlEnv]?.trim() || platform.defaultUrl);
    const code = process.env.GEMBLR_CAMPAIGN_CODE?.trim();
    if (code) url.searchParams.set("code", code);
    const response = await fetch(url, {
      method: "GET", cache: "no-store", redirect: "error",
      headers: { accept: "application/json", Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return {
      status: 503,
      payload: {
        players: [], error: "GEMBLR leaderboard data is temporarily unavailable.",
        upstreamStatus: response.status,
        upstreamContentType: response.headers.get("content-type"),
      },
    };
    const payload: unknown = await response.json();
    const boards = Array.isArray(payload) ? payload : [payload];
    if (boards.length === 0) return { status: 404, payload: { players: [], error: "No GEMBLR leaderboard is linked to this key." } };
    if (boards.length > 1) return { status: 409, payload: { players: [], error: "Select a GEMBLR campaign code to choose its leaderboard." } };
    const board = boards[0];
    if (!isRecord(board) || typeof board.name !== "string" || !board.name.trim() || !Array.isArray(board.standings)) {
      throw new Error("Invalid leaderboard");
    }
    const endsAt = board.endsAt == null ? undefined
      : typeof board.endsAt === "string" ? Date.parse(board.endsAt) : NaN;
    if (endsAt !== undefined && !Number.isFinite(endsAt)) throw new Error("Invalid end date");
    const seenPositions = new Set<number>();
    const players: LeaderboardPlayer[] = board.standings.map((entry) => {
      if (!isRecord(entry)) throw new Error("Invalid standing");
      const position = amount(entry.position);
      const wager = amount(entry.wageredUsd);
      const prize = entry.prizeUsd == null ? null : amount(entry.prizeUsd);
      if (position === undefined || !Number.isInteger(position) || position < 1 || seenPositions.has(position) ||
        wager === undefined || prize === undefined || typeof entry.username !== "string" || !entry.username.trim()) {
        throw new Error("Invalid standing data");
      }
      seenPositions.add(position);
      const name = entry.username.trim();
      return {
        rank: position, name, handle: `gemblr-position-${position}`, initials: name.slice(0, 2).toUpperCase(),
        points: wager, movement: "same",
        winnings: prize === null ? "—" : new Intl.NumberFormat("en-US", {
          style: "currency", currency: "USD", maximumFractionDigits: Number.isInteger(prize) ? 0 : 2,
        }).format(prize),
      };
    });
    players.sort((left, right) => left.rank - right.rank);
    const raceName = board.name.trim();
    return {
      status: 200,
      payload: {
        platform: platform.id, name: platform.label, raceName, currency: "USD",
        players: players.slice(0, platform.maxPlayers), totalPlayers: players.length,
        totalWagered: players.reduce((total, player) => total + player.points, 0),
        sourceWindow: { to: endsAt, updatedAt: Date.now(), timeZone: "UTC" },
        prizePool: advertisedPrizePool(raceName),
        prizePoolLabel: /\bmonthly\b/i.test(raceName) ? "MONTHLY PRIZE POOL" : "PRIZE POOL",
        // This API exports current campaign standings, with no start date/history.
        completedPeriods: [],
      },
    };
  } catch {
    return { status: 502, payload: { players: [], error: "GEMBLR leaderboard data is unavailable." } };
  }
}
