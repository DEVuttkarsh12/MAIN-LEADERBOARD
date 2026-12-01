/**
 * Read-only export of the retired PackDraw leaderboard.
 *
 * Full mode (PACKDRAW_API_KEY / key in PACKDRAW_LEADERBOARD_URL available):
 *   fetches every upstream entry for each monthly window plus an all-time view.
 *
 * Fallback mode (no key available, e.g. a Vercel "sensitive" secret):
 *   reads the deployed /api/leaderboard route for every published window. This
 *   returns the published top ranks and aggregate totals, not hidden rows.
 *
 * Nothing here writes to any upstream API.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function parseEnvFile(file) {
  if (!file || !fs.existsSync(file)) {
    return {};
  }

  const result = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) {
      continue;
    }

    result[match[1]] = match[2].trim().replace(/^"|"$/g, "");
  }

  return result;
}

const envFile = parseEnvFile(arg("env-file", ""));
const value = (key, fallback = "") => process.env[key] ?? envFile[key] ?? fallback;
const siteUrl = arg("site-url", value("EXPORT_SITE_URL", "https://www.dirtygamblers.com"));
const outPath = path.resolve(root, arg("out", value("EXPORT_CSV_PATH", "exports/packdraw-leaderboard.csv")));
const prizes = value("PACKDRAW_PRIZES", "750,500,250,100,100,75,75,50,50,50")
  .split(",")
  .map((entry) => Number(entry.trim()))
  .filter(Number.isFinite);

const isoDate = (timestamp) => new Date(timestamp).toISOString().slice(0, 10);
const packDrawDate = (timestamp) => {
  const date = new Date(timestamp);
  return `${date.getUTCMonth() + 1}-${date.getUTCDate()}-${date.getUTCFullYear()}`;
};
const dayBefore = (timestamp) => timestamp - 24 * 60 * 60 * 1000;

function csvCell(input) {
  const text = input === undefined || input === null ? "" : String(input);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const HEADER = [
  "window", "period_start", "period_end", "rank", "player", "user_id",
  "wager_amount_usd", "prize_usd", "source", "note",
];

const rows = [];
const warnings = [];

function addRow(row) {
  rows.push(HEADER.map((key) => csvCell(row[key])).join(","));
}

async function getJson(url, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, { method: "GET", cache: "no-store", headers: { accept: "application/json", ...headers }, signal: controller.signal });
    const body = await response.json();
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${body?.error ?? body?.message ?? "unknown error"}`);
    }
    return body;
  } finally {
    clearTimeout(timer);
  }
}

async function exportFromDeployedApi() {
  const base = siteUrl.replace(/\/$/, "");
  const current = await getJson(`${base}/api/leaderboard`);
  const windows = [
    { id: "current", from: current.sourceWindow?.from, to: current.sourceWindow?.to, path: "/api/leaderboard" },
    ...(current.completedPeriods ?? []).map((period) => ({
      id: period.id,
      from: period.from,
      to: period.to,
      path: `/api/leaderboard?period=${encodeURIComponent(period.id)}`,
    })),
  ];

  for (const window of windows) {
    const data = window.path.includes("period=") ? await getJson(`${base}${window.path}`) : current;
    const publishedPrizes = Array.isArray(data.prizes) ? data.prizes : prizes;

    for (const player of data.players ?? []) {
      addRow({
        window: window.id,
        period_start: window.from ? isoDate(window.from) : "",
        period_end: window.to ? isoDate(dayBefore(window.to)) : "",
        rank: player.rank,
        player: player.name,
        user_id: player.handle,
        wager_amount_usd: player.points,
        prize_usd: publishedPrizes[player.rank - 1] ?? player.winnings?.replace("$", "") ?? "",
        source: `${base}${window.path}`,
        note: "published top ranks only; full upstream key unavailable",
      });
    }

    warnings.push(`${window.id}: ${data.totalPlayers ?? (data.players ?? []).length} players in window, ${(data.players ?? []).length} rows exported`);
  }

  return current;
}

async function exportFromUpstream(apiKey) {
  const template = value("PACKDRAW_LEADERBOARD_URL", "https://packdraw.com/api/v1/affiliates/leaderboard?apiKey=API_KEY");
  const url = new URL(template.replace("API_KEY", encodeURIComponent(apiKey)));
  url.searchParams.set("apiKey", apiKey);
  const periods = JSON.parse(arg("periods", "[]"));
  const windows = periods.length > 0
    ? periods
    : [{ id: "all-time", from: Date.parse(`${value("PACKDRAW_PERIOD_START", "2026-08-31")}T00:00:00Z`), to: Date.now() }];

  for (const window of windows) {
    const requestUrl = new URL(url.toString());
    requestUrl.searchParams.set("after", packDrawDate(window.from));
    requestUrl.searchParams.set("before", packDrawDate(window.to));

    const payload = await getJson(requestUrl.toString());
    const entries = Array.isArray(payload) ? payload : (payload.leaderboard ?? []);
    const ranked = entries
      .map((entry) => ({
        player: entry.username ?? entry.name ?? entry.userId ?? "",
        userId: entry.userId ?? entry.user ?? "",
        wager: Number(String(entry.wagerAmount ?? entry.wagered ?? entry.points ?? 0).replace(/[$,\s]/g, "")),
      }))
      .filter((entry) => entry.player && Number.isFinite(entry.wager))
      .sort((left, right) => right.wager - left.wager);

    ranked.forEach((entry, index) => {
      addRow({
        window: window.id,
        period_start: isoDate(window.from),
        period_end: isoDate(dayBefore(window.to)),
        rank: index + 1,
        player: entry.player,
        user_id: entry.userId,
        wager_amount_usd: entry.wager,
        prize_usd: prizes[index] ?? 0,
        source: `${requestUrl.origin}${requestUrl.pathname}`,
        note: "full upstream export",
      });
    });

    warnings.push(`${window.id}: ${ranked.length} players exported`);
  }
}

const apiKeyFromUrl = (() => {
  try {
    return new URL(value("PACKDRAW_LEADERBOARD_URL", "")).searchParams.get("apiKey") ?? "";
  } catch {
    return "";
  }
})();
const apiKey = arg("api-key", value("PACKDRAW_API_KEY", apiKeyFromUrl));

if (apiKey && apiKey !== "API_KEY" && apiKey !== "[SENSITIVE]") {
  await exportFromUpstream(apiKey);
} else {
  warnings.push("No usable PackDraw API key found; exporting published rows from the deployed site instead.");
  await exportFromDeployedApi();
}

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `${HEADER.join(",")}\n${rows.join("\n")}\n`, "utf8");

console.log(`Wrote ${rows.length} rows to ${path.relative(root, outPath)}`);
for (const warning of warnings) {
  console.log(`- ${warning}`);
}
