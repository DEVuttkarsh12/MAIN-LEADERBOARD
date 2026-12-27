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

export function periodDate(timestamp: number, timeZone = "UTC"): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(timestamp);
  const value = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function midnightInZone(year: number, month: number, timeZone: string): number {
  const localMidnight = Date.UTC(year, month, 1);
  let timestamp = localMidnight;
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  // Resolve the zone's UTC offset at the boundary, including daylight saving.
  for (let attempt = 0; attempt < 3; attempt++) {
    const parts = formatter.formatToParts(timestamp);
    const value = (type: string) => Number(parts.find((part) => part.type === type)!.value);
    const rendered = Date.UTC(value("year"), value("month") - 1, value("day"), value("hour"), value("minute"), value("second"));
    const correction = localMidnight - rendered;
    timestamp += correction;
    if (correction === 0) break;
  }
  return timestamp;
}

/** Calendar months in the provider's time zone; `to` is exclusive. */
export function monthlyLeaderboardPeriods(start: string | undefined, now = Date.now(), timeZone = "Europe/London") {
  const parsed = parseDateOnly(start);
  const anchor = new Date(parsed !== undefined && new Date(parsed).getUTCDate() === 1
    ? parsed : Date.UTC(2026, 11, 1));
  let year = anchor.getUTCFullYear();
  let month = anchor.getUTCMonth();
  let from = midnightInZone(year, month, timeZone);
  let to = midnightInZone(year, month + 1, timeZone);
  const completed: LeaderboardPeriod[] = [];
  while (now >= to) {
    completed.push({ id: periodDate(from, timeZone), from, to });
    month++;
    if (month === 12) { year++; month = 0; }
    from = to;
    to = midnightInZone(year, month + 1, timeZone);
  }
  return { current: { id: periodDate(from, timeZone), from, to }, completed: completed.reverse() };
}
