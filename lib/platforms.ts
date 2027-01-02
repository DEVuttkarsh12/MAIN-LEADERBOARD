/**
 * Active leaderboard platform registry.
 *
 * A platform can be retired without a code deploy by setting its
 * NEXT_PUBLIC_<PLATFORM>_RETIRES_AT value. Once that ISO timestamp passes the
 * board disappears from the UI and the API returns 410. The optional
 * LEAVING_SOON flag renders a small badge while a board is still live.
 */

export type PlatformId = "luxdrop" | "gemblr" | "coldgg";

export type LeaderboardPlatform = {
  id: PlatformId;
  label: string;
  shortLabel: string;
  websiteUrl: string;
  leaderboardPath: string;
  periodKind: "15-day" | "upstream";
  timeZone: string;
  prizePoolLabel: string;
  unit?: "points";
  prizeUnit?: "coins";
  apiKeyEnv: string;
  urlEnv: string;
  codesEnv?: string;
  defaultCodes?: string[];
  prizesEnv?: string;
  periodStartEnv?: string;
  defaultPeriodStart?: string;
  defaultUrl: string;
  defaultPrizes: number[];
  maxPlayers: number;
  /** Optional ISO timestamp. The board is hidden permanently after this time. */
  retiresAt?: string;
  /** Small "Leaving soon" notice shown while the board is still live. */
  leavingSoon?: boolean;
};

const configuredLuxeDropRetiresAt = process.env.NEXT_PUBLIC_LUXEDROP_RETIRES_AT?.trim();

export const LUXDROP: LeaderboardPlatform = {
  id: "luxdrop",
  label: "LUXDROP",
  shortLabel: "LuxDrop",
  websiteUrl: "https://luxdrop.com/",
  leaderboardPath: "/leaderboard",
  periodKind: "15-day",
  timeZone: "UTC",
  prizePoolLabel: "15-DAY PRIZE POOL",
  apiKeyEnv: "LUXEDROP_API_KEY",
  urlEnv: "LUXEDROP_LEADERBOARD_URL",
  codesEnv: "LUXEDROP_AFFILIATE_CODES",
  // Verified against the live API on 2026-12-01.
  defaultCodes: ["DIRTYGAMBLERS"],
  prizesEnv: "LUXEDROP_PRIZES",
  periodStartEnv: "LUXEDROP_PERIOD_START",
  defaultPeriodStart: "2027-01-02",
  defaultUrl: "https://api.luxdrop.com/external/affiliates",
  defaultPrizes: [575, 275, 150, 100, 50, 50, 50],
  maxPlayers: 11,
  retiresAt: configuredLuxeDropRetiresAt || undefined,
  leavingSoon: process.env.NEXT_PUBLIC_LUXEDROP_LEAVING_SOON === "true",
};

export const GEMBLR: LeaderboardPlatform = {
  id: "gemblr",
  label: "GEMBLR",
  shortLabel: "GEMBLR",
  websiteUrl: "https://gemblr.com/",
  leaderboardPath: "/gemblr",
  periodKind: "upstream",
  timeZone: "UTC",
  prizePoolLabel: "PRIZE POOL",
  apiKeyEnv: "GEMBLR_API_KEY",
  urlEnv: "GEMBLR_LEADERBOARD_URL",
  defaultUrl: "https://api.gemblr.com/users/me/leaderboards",
  // GEMBLR supplies each participant's actual prize; never inherit another race's payouts.
  defaultPrizes: [],
  maxPlayers: 11,
  retiresAt: process.env.NEXT_PUBLIC_GEMBLR_RETIRES_AT?.trim() || undefined,
  leavingSoon: process.env.NEXT_PUBLIC_GEMBLR_LEAVING_SOON === "true",
};

export const COLDGG: LeaderboardPlatform = {
  id: "coldgg",
  label: "COLDGG",
  shortLabel: "COLDGG",
  websiteUrl: "https://cold.gg/",
  leaderboardPath: "/coldgg",
  periodKind: "upstream",
  timeZone: "UTC",
  prizePoolLabel: "RACE PRIZE POOL",
  unit: "points",
  prizeUnit: "coins",
  apiKeyEnv: "COLD_API_KEY",
  urlEnv: "COLD_LEADERBOARD_URL",
  defaultUrl: "https://cold.gg/api/public/v1/affiliate/races",
  defaultPrizes: [600, 300, 175, 75, 50, 50],
  maxPlayers: 11,
};

export const PLATFORM_BY_ID: Record<PlatformId, LeaderboardPlatform> = {
  luxdrop: LUXDROP,
  gemblr: GEMBLR,
  coldgg: COLDGG,
};

export function resolvePlatformId(value: string | null | undefined): PlatformId | undefined {
  return typeof value === "string" && Object.hasOwn(PLATFORM_BY_ID, value)
    ? (value as PlatformId)
    : undefined;
}

export function prizePoolFor(platform: LeaderboardPlatform): number {
  return platform.defaultPrizes.reduce((total, prize) => total + prize, 0);
}

export function retirementTimestamp(platform: LeaderboardPlatform): number | undefined {
  if (!platform.retiresAt) {
    return undefined;
  }

  const timestamp = Date.parse(platform.retiresAt);
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

export function isPlatformActive(platform: LeaderboardPlatform, now = Date.now()): boolean {
  const retiresAt = retirementTimestamp(platform);
  return retiresAt === undefined || now < retiresAt;
}

export function activePlatforms(now = Date.now()): LeaderboardPlatform[] {
  return Object.values(PLATFORM_BY_ID).filter((platform) => isPlatformActive(platform, now));
}

export function activePlatform(now = Date.now()): LeaderboardPlatform | undefined {
  return activePlatforms(now)[0];
}
