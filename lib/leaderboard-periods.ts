export type LeaderboardPeriod = { id: string; from: number; to: number };

const PHASE_MS = 15 * 24 * 60 * 60 * 1000;
const DEFAULT_PERIOD_START = "2026-08-31";

function parseDateOnly(value: string | undefined): number | undefined {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return undefined;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const timestamp = Date.UTC(year, month - 1, day);
  const parsed = new Date(timestamp);

  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return undefined;
  }

  return timestamp;
}

/**
 * 15-day LUXDROP leaderboard phases anchored on the configured start date.
 * With `2026-12-01` the first phase covers Dec 1-15 and ends at Dec 16 00:00 UTC.
 * Completed phases are returned newest first with no gaps or overlaps; the
 * phase id is its UTC start date (YYYY-MM-DD).
 */
export function leaderboardPeriods(start: string | undefined, now = Date.now()) {
  const configuredStart = parseDateOnly(start) ?? parseDateOnly(DEFAULT_PERIOD_START)!;
  let from = configuredStart;
  let to = from + PHASE_MS;
  const completed: LeaderboardPeriod[] = [];

  while (now >= to) {
    completed.push({ id: new Date(from).toISOString().slice(0, 10), from, to });
    from = to;
    to = from + PHASE_MS;
  }

  return {
    current: { id: new Date(from).toISOString().slice(0, 10), from, to },
    completed: completed.reverse(),
  };
}
