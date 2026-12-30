import { activePlatform, isPlatformActive, PLATFORM_BY_ID, resolvePlatformId, type LeaderboardPlatform } from "./platforms";
import { leaderboardPeriods, type LeaderboardPeriod } from "./leaderboard-periods";
import { getGemblrLeaderboard } from "./gemblr";
import { buildColdggLeaderboard, coldRaceIdPattern, fetchColdggRaces } from "./coldgg";

export type LeaderboardPlayer = {
  rank: number;
  name: string;
  handle: string;
  initials: string;
  points: number;
  racePoints?: number;
  wagerUnavailable?: boolean;
  winnings: string;
  movement: "up" | "down" | "same";
};

export type LeaderboardSourceWindow = {
  from: number;
  to: number;
  updatedAt: number;
};

export type LeaderboardApiPayload = Record<string, unknown>;

export type LeaderboardApiResult = {
  status: number;
  payload: LeaderboardApiPayload;
  retryAfterMs?: number;
};

type RawRecord = Record<string, unknown>;
type NormalizedPlayer = Omit<LeaderboardPlayer, "rank" | "winnings">;

const UPSTREAM_TIMEOUT_MS = 10_000;
const SERVER_CACHE_MS = 5 * 60 * 1000;
const serverCache = new Map<string, { expiresAt: number; result: LeaderboardApiResult }>();
const pendingResults = new Map<string, Promise<LeaderboardApiResult>>();
const ENTRY_LIST_KEYS = ["affiliates", "leaderboard", "results", "items", "players", "data"] as const;
const NAME_KEYS = ["username", "name", "affiliateCode", "code", "userId", "user"] as const;
const POINTS_KEYS = ["wagerAmount", "totalWagered", "wagered", "wagering", "volume", "points", "amount", "total"] as const;

function isRecord(value: unknown): value is RawRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toText(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }

  return undefined;
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value !== "string") {
    return undefined;
  }

  const numericText = value.replace(/[$,\s]/g, "").match(/-?\d+(?:\.\d+)?/)?.[0];
  if (!numericText) {
    return undefined;
  }

  const parsed = Number(numericText);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function firstText(record: RawRecord, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = toText(record[key]);
    if (value) {
      return value;
    }
  }

  return undefined;
}

function firstNumber(record: RawRecord, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const value = toNumber(record[key]);
    if (value !== undefined) {
      return value;
    }
  }

  return undefined;
}

function initialsFor(name: string): string {
  const letters = name
    .replace(/^@/, "")
    .split(/[\s._-]+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("");

  return (letters || name.slice(0, 2)).slice(0, 2).toUpperCase();
}

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

function isoDate(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function lastDayOfPeriod(period: LeaderboardPeriod): string {
  return isoDate(period.to - 24 * 60 * 60 * 1000);
}

function readTimestamp(record: RawRecord, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const value = toText(record[key]);
    if (!value) {
      continue;
    }

    const timestamp = new Date(value).getTime();
    if (Number.isFinite(timestamp)) {
      return timestamp;
    }
  }

  return undefined;
}

export function readApiKey(platform: LeaderboardPlatform): string | undefined {
  return process.env[platform.apiKeyEnv]?.trim() || undefined;
}

function readPeriodStart(platform: LeaderboardPlatform): string | undefined {
  return (platform.periodStartEnv ? process.env[platform.periodStartEnv]?.trim() : undefined) || platform.defaultPeriodStart;
}

function readPrizeList(platform: LeaderboardPlatform): number[] {
  // Keep the advertised payouts independent of stale hosting settings.
  return platform.defaultPrizes;
}

function readAffiliateCodes(platform: LeaderboardPlatform): string[] {
  if (!platform.codesEnv) {
    return [];
  }

  const configured = (process.env[platform.codesEnv] ?? "")
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean);

  return configured.length > 0 ? configured : (platform.defaultCodes ?? []);
}

function buildSourceUrl(
  platform: LeaderboardPlatform,
  period: LeaderboardPeriod,
  isHistorical: boolean,
): string | undefined {
  const template = process.env[platform.urlEnv]?.trim() || platform.defaultUrl;
  const url = new URL(template);

  if (platform.id === "luxdrop") {
    const codes = readAffiliateCodes(platform);
    if (codes.length === 0) {
      return undefined;
    }

    // The published docs show a comma-separated `codes` value, while the live
    // API rejects a single CSV string and expects an array. Support both.
    if ((process.env.LUXEDROP_CODES_FORMAT ?? "repeat").toLowerCase() === "csv") {
      url.searchParams.set("codes", codes.join(","));
    } else {
      url.searchParams.delete("codes");
      for (const code of codes) {
        url.searchParams.append("codes", code);
      }
    }

    url.searchParams.set("startDate", isoDate(period.from));
    if (isHistorical) {
      url.searchParams.set("endDate", lastDayOfPeriod(period));
    } else {
      url.searchParams.delete("endDate");
    }
  }

  return url.toString();
}

function readEntries(payload: unknown): RawRecord[] {
  if (Array.isArray(payload)) {
    return payload.filter(isRecord);
  }

  if (!isRecord(payload)) {
    return [];
  }

  for (const key of ENTRY_LIST_KEYS) {
    if (Array.isArray(payload[key])) {
      return (payload[key] as unknown[]).filter(isRecord);
    }
  }

  // Some APIs nest the list one level deeper, e.g. { data: { affiliates: [] } }.
  for (const key of ENTRY_LIST_KEYS) {
    const nested = payload[key];
    if (isRecord(nested)) {
      const entries = readEntries(nested);
      if (entries.length > 0 || Array.isArray(nested.affiliates)) {
        return entries;
      }
    }
  }

  return [];
}

function normalizePlayer(entry: RawRecord): NormalizedPlayer | undefined {
  const name = firstText(entry, NAME_KEYS);
  const points = firstNumber(entry, POINTS_KEYS);

  if (!name || points === undefined) {
    return undefined;
  }

  return {
    name,
    handle: firstText(entry, ["userId", "affiliateCode", "code"]) || name,
    initials: initialsFor(name),
    points,
    movement: "same",
  };
}

function verifyHistoricalWindow(payload: unknown, period: LeaderboardPeriod): boolean {
  if (!isRecord(payload)) {
    // The live affiliates endpoint returns a bare array with no echoed window.
    return true;
  }

  const from = readTimestamp(payload, ["startDate", "after", "from"]);
  const to = readTimestamp(payload, ["endDate", "before", "to"]);

  // Some upstreams do not echo the requested window; only reject when the
  // response explicitly reports a different one.
  return (from === undefined || from === period.from) && (to === undefined || to === period.to - 24 * 60 * 60 * 1000);
}

function sourceUpdatedAt(payload: unknown): number {
  const timestamp = isRecord(payload)
    ? readTimestamp(payload, ["asOf", "updatedAt", "timestamp", "generatedAt"])
    : undefined;

  return timestamp ?? Date.now();
}

function buildLeaderboardPayload(
  platform: LeaderboardPlatform,
  payload: unknown,
  period: LeaderboardPeriod,
  completedPeriods: LeaderboardPeriod[],
): LeaderboardApiResult {
  const prizes = readPrizeList(platform);
  const rankedPlayers = readEntries(payload)
    .map(normalizePlayer)
    .filter((player): player is NormalizedPlayer => Boolean(player))
    .sort((left, right) => right.points - left.points);

  const totalWagered = rankedPlayers.reduce((total, player) => total + player.points, 0);
  const players = rankedPlayers.slice(0, platform.maxPlayers).map((player, index) => ({
    ...player,
    rank: index + 1,
    winnings: formatCurrency(prizes[index] ?? 0),
  }));

  return {
    status: 200,
    payload: {
      platform: platform.id,
      name: platform.label,
      players,
      totalPlayers: rankedPlayers.length,
      totalWagered,
      sourceWindow: {
        from: period.from,
        to: period.to,
        updatedAt: sourceUpdatedAt(payload),
      },
      prizePool: prizes.reduce((total, prize) => total + prize, 0),
      prizes,
      completedPeriods,
    },
  };
}

async function fetchUpstreamLeaderboard(
  platform: LeaderboardPlatform,
  period: LeaderboardPeriod,
  completedPeriods: LeaderboardPeriod[],
  isHistorical: boolean,
): Promise<LeaderboardApiResult> {
  const apiKey = readApiKey(platform);
  let url: string | undefined;
  try {
    url = buildSourceUrl(platform, period, isHistorical);
  } catch {
    url = undefined;
  }

  if (!apiKey || !url) {
    return {
      status: 500,
      payload: { players: [], error: `${platform.label} leaderboard is not configured.` },
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    // Read-only: GET only, key in a header, never in the URL or a request body.
    const response = await fetch(url, {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json", "x-api-key": apiKey },
      signal: controller.signal,
    });

    const responseText = await response.text();
    let payload: unknown;
    try {
      payload = JSON.parse(responseText);
    } catch {
      payload = responseText;
    }

    if (!response.ok) {
      return {
        status: response.status === 429 || response.status === 403 ? 503 : response.status,
        payload: {
          players: [],
          upstreamStatus: response.status,
          upstreamBody: typeof responseText === "string" ? responseText.slice(0, 300) : undefined,
          error: `${platform.label} leaderboard data is temporarily unavailable. (upstream ${response.status})`,
        },
      };
    }

    if (isHistorical && !verifyHistoricalWindow(payload, period)) {
      return {
        status: 502,
        payload: { players: [], error: `${platform.label} could not verify this leaderboard period.` },
      };
    }

    return buildLeaderboardPayload(platform, payload, period, completedPeriods);
  } catch {
    return {
      status: 502,
      payload: { players: [], error: `${platform.label} leaderboard data is unavailable.` },
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function getLeaderboard(options: {
  periodId: string | null;
  platformId?: string | null;
}): Promise<LeaderboardApiResult> {
  const requestedPlatform = resolvePlatformId(options.platformId);
  if (options.platformId != null && !requestedPlatform) {
    return { status: 400, payload: { players: [], error: "Unknown leaderboard platform." } };
  }
  const platform = requestedPlatform ? PLATFORM_BY_ID[requestedPlatform] : activePlatform();

  if (!platform || !isPlatformActive(platform)) {
    return {
      status: 410,
      payload: { players: [], error: "This leaderboard has ended and is no longer available." },
    };
  }

  if (platform.id === "gemblr") {
    if (options.periodId !== null) return { status: 404, payload: { players: [], error: "Previous GEMBLR races are not available." } };
    return cachedLeaderboard("gemblr:current", () => getGemblrLeaderboard(platform), true);
  }

  if (platform.id === "coldgg") {
    if (options.periodId !== null && !coldRaceIdPattern.test(options.periodId)) return { status: 404, payload: { players: [], error: "That completed COLDGG race is not available." } };
    const index = await cachedLeaderboard("coldgg:races", () => fetchColdggRaces(platform), true);
    return index.status === 200 ? buildColdggLeaderboard(platform, index.payload, options.periodId) : index;
  }

  const periods = leaderboardPeriods(readPeriodStart(platform));
  const isHistorical = options.periodId !== null;
  const period = isHistorical
    ? periods.completed.find((entry) => entry.id === options.periodId)
    : periods.current;

  if (!period) {
    return {
      status: 404,
      payload: { players: [], error: "That completed leaderboard is not available." },
    };
  }

  return cachedLeaderboard(`${platform.id}:${period.id}`, () => fetchUpstreamLeaderboard(platform, period, periods.completed, isHistorical));
}

async function cachedLeaderboard(cacheKey: string, load: () => Promise<LeaderboardApiResult>, backOffErrors = false): Promise<LeaderboardApiResult> {
  const cached = serverCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const inFlight = pendingResults.get(cacheKey);
  if (inFlight) {
    return inFlight;
  }

  const request = load()
    .then((result) => {
      if (result.status === 200) {
        serverCache.set(cacheKey, { expiresAt: Date.now() + SERVER_CACHE_MS, result });
        return result;
      }

      // Keep showing the last good snapshot if the upstream rate-limits us.
      if (cached) {
        const fallback = cached.result.status === 200 ? { status: 200, payload: { ...cached.result.payload, stale: true } } : cached.result;
        if (backOffErrors) serverCache.set(cacheKey, { result: fallback, expiresAt: Date.now() + Math.max(SERVER_CACHE_MS, result.retryAfterMs ?? 0) });
        return fallback;
      }

      // Back off failures, honoring a provider's longer Retry-After window.
      if (backOffErrors) serverCache.set(cacheKey, { expiresAt: Date.now() + Math.max(SERVER_CACHE_MS, result.retryAfterMs ?? 0), result });

      return result;
    })
    .finally(() => {
      pendingResults.delete(cacheKey);
    });

  pendingResults.set(cacheKey, request);
  return request;
}
