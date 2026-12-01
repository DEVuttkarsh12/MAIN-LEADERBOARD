# Handoff — DirtyGamblers leaderboard swap (PackDraw → LUXDROP)

Project root: `E:\MAIN-LEADERBOARD-main\MAIN-LEADERBOARD-main`
Git repo: `https://github.com/DEVuttkarsh12/MAIN-LEADERBOARD` (branch `main`, pushed commit `84ba5e3`)
Last updated: 2026-12-01 (UTC)

## 1. Current state

- **PackDraw is removed from the site.** No PackDraw references remain in `app/`, `lib/`, tests, CSS, or public assets. The old logo asset was deleted.
- **LUXDROP is the only active leaderboard**, wired end-to-end (nav, home embed, `/leaderboard`, `/api/leaderboard`, history, podium, search, countdown).
- **Visual theme is unchanged**: same fonts, yellow/black/silver palette, floaters, cards, stickers, and responsive rules. Only the logo is a text wordmark using the existing display font.
- **All upstream access is read-only**: `GET` only, API key in `x-api-key` header, no request bodies, no key in URLs, no key in responses.
- Verification run locally: `npx tsc --noEmit`, `npm run build`, `npx vinext build`, and all 9 tests pass. A live read-only call to the real LUXDROP API through the built worker returned 11 ranked players, 14 total players, and a $1,250 prize pool.

## 2. PackDraw window that was replaced

- Configured start (deployed Vercel env): `2026-08-31`.
- Monthly windows produced by `lib/leaderboard-periods.ts`: `2026-08-31 → 2026-10-01`, `2026-10-01 → 2026-11-01`, `2026-11-01 → 2026-12-01`, current `2026-12-01 → 2027-01-01`.
- At `2026-12-01T12:52Z` the active window had **30d 11h 7m remaining** until `2027-01-01T00:00:00Z`. The original 30-day phase (8/31–10/1) had already ended.
- Per your latest instruction, the board was removed immediately rather than waiting for that rollover.

### PackDraw data export

- File: `exports/packdraw-leaderboard.csv` — 37 rows.
- Columns: `window, period_start, period_end, rank, player, user_id, wager_amount_usd, prize_usd, source, note`.
- Included windows: current (7 published rows), `2026-11-01` (10 of 23), `2026-10-01` (10 of 18), `2026-08-31` (10 of 25).
- **Limitation:** Vercel stores `PACKDRAW_API_KEY` as a sensitive secret and will not return its value via `vercel env pull` or the Vercel API. The deployed URL in Vercel also contains the literal `API_KEY` placeholder, not the live key. The export therefore captured the maximum available from the public deployed API: published top ranks plus aggregate totals, not the hidden rows.
- To regenerate the **full** export, paste the PackDraw key into the shell (never into a tracked file) and run:
  ```powershell
  $env:PACKDRAW_API_KEY = "<paste-key-here>"
  node scripts/export-leaderboard-csv.mjs --out exports/packdraw-leaderboard-full.csv
  ```
  The script then fetches every upstream entry per window and an all-time view, read-only.

## 3. LUXDROP integration details

- Endpoint: `https://api.luxdrop.com/external/affiliates`
- Auth: `x-api-key: <key>` header (never in the URL).
- Query params: `codes` (repeat the param per code, e.g. `?codes=DIRTYGAMBLERS`), optional `startDate=YYYY-MM-DD`, optional `endDate=YYYY-MM-DD`.
  - Note: the pasted docs said comma-separated `codes`, but the live API rejects a CSV string and requires an array. The code defaults to repeated params; set `LUXEDROP_CODES_FORMAT=csv` only if the API changes.
- Verified affiliate code: `DIRTYGAMBLERS` (live call returned 200 with real players). Add more codes via `LUXEDROP_AFFILIATE_CODES` as a comma-separated list.
- Response shape observed: a bare JSON array of `{ id, username, avatar, deposited, wagered, stillUnderCode }`. The normalizer also accepts `{ affiliates: [...] }`, `leaderboard`, `results`, `items`, `players`, and `data` wrappers, and map fields `username/name/affiliateCode/code/userId` and `wagered/totalWagered/wagerAmount/volume/points/amount`.
- Ranking is by `wagered` descending. Top 11 are shown. Prize pool: **$1,250**, payouts `500, 250, 150, 100, 50, 50, 50, 25, 25, 25, 25`.
- **Phase length: 15 days.** `lib/leaderboard-periods.ts` exports `leaderboardPeriods()`; phases are anchored on `LUXEDROP_PERIOD_START=2026-12-01`. The first phase covers **Dec 1-15** and ends at Dec 16 00:00 UTC; boundaries are `2026-12-01 → 2026-12-16 → 2026-12-31 → 2027-01-15 → ...`. Phase ids are the UTC start date. The UI says "15-DAY PRIZE POOL" / "PAST PHASES", and completed phases are shown newest first. This replaced the earlier monthly and 14-day biweekly logic.
- Rate limiting: no rate-limit headers are returned, but rapid requests produce HTTP 429 (and production saw upstream 403 under sustained traffic). The client caches reads for 5 minutes, coalesces in-flight reads, and does not retry. The server now also keeps a 5-minute in-memory cache with in-flight coalescing and serves the last good snapshot when the upstream fails. Keep it that way; don't add polling faster than 5 minutes.

## 4. Retirement automation + "Leaving soon"

Implemented in `lib/platforms.ts` and consumed by UI and API:

- `NEXT_PUBLIC_LUXEDROP_RETIRES_AT` — ISO timestamp. Once it passes:
  - the board disappears from nav, home, and `/leaderboard`;
  - `/api/leaderboard` returns `410 Gone`;
  - no upstream request is made.
  This is a permanent, automatic removal with no code change or redeploy required (only an env update).
- `NEXT_PUBLIC_LUXEDROP_LEAVING_SOON=true` — renders the small **"Leaving soon"** badge on the live board.

Because PackDraw was removed immediately per your latest instruction, the badge is not shown on a retired board. The mechanism is live and ready for LUXDROP or any future platform: set the two env values above when you are ready to retire LUXDROP. `isPlatformActive()` and `activePlatform()` are the single source of truth.

## 5. Vercel configuration (`main-leaderboard`, dirtygamblers.com)

Add / confirm these environment variables (Production + Preview):

| Name | Value | Type |
| --- | --- | --- |
| `LUXEDROP_API_KEY` | the key you pasted | **Secret** |
| `LUXEDROP_LEADERBOARD_URL` | `https://api.luxdrop.com/external/affiliates` | Plain |
| `LUXEDROP_AFFILIATE_CODES` | `DIRTYGAMBLERS` (add others comma-separated) | Plain |
| `LUXEDROP_CODES_FORMAT` | `repeat` | Plain |
| `LUXEDROP_PRIZES` | `500,250,150,100,50,50,50,25,25,25,25` | Plain |
| `LUXEDROP_PERIOD_START` | `2026-12-01` | Plain |
| `NEXT_PUBLIC_LUXEDROP_RETIRES_AT` | empty until a retirement date is chosen | Plain |
| `NEXT_PUBLIC_LUXEDROP_LEAVING_SOON` | `false` until needed | Plain |

The brand is spelled **LUXDROP** (no E), and the internal platform id is `luxdrop`. The env var names intentionally stay `LUXEDROP_*` to match the variables already saved in Vercel Production — renaming them would require changing Vercel too.

Remove these now-obsolete PackDraw variables: `PACKDRAW_API_KEY`, `PACKDRAW_LEADERBOARD_URL`, `PACKDRAW_PRIZES`, `PACKDRAW_PERIOD_START`. (`KINGZ_*` vars are legacy and were left untouched.)

CLI examples from the project root:
```powershell
npx vercel env add LUXEDROP_API_KEY --project main-leaderboard
npx vercel env rm PACKDRAW_API_KEY --project main-leaderboard
npx vercel env pull --project main-leaderboard --environment production .env.local
```
Do not commit `.env.local` (already gitignored). The API key must never be pasted into source or this file.

## 6. Files touched

- `lib/platforms.ts` — LUXDROP registry, prize pool, retirement/leaving-soon logic.
- `lib/leaderboard-api.ts` — generic read-only adapter, Luxdrop URL/header/date mapping, 410 retirement response.
- `app/leaderboard-board.tsx` — generic live board, retired state, "Leaving soon" badge.
- `app/leaderboard-request.ts`, `app/site-shell.tsx` — generic labels/nav/footer. `app/api/leaderboard/route.ts` was left as-is and now serves the new platform through `getLeaderboard()`.
- `app/globals.css` — `packdraw-*` classes renamed to `platform-*`, badge styling.
- `public/brands/packdraw-logo.jpg` — deleted.
- `.env.example`, `tests/*`, `scripts/export-leaderboard-csv.mjs`, `exports/packdraw-leaderboard.csv`, `HANDOFF.md`.

## 7. Verification on this machine

```powershell
npm ci
npx tsc --noEmit
npm run build
npx vinext build
node --experimental-strip-types --test tests/leaderboard-logic.test.mjs
node --test tests/rendered-html.test.mjs tests/leaderboard-api.test.mjs
```
`npm test` wraps `build:sites`, which needs Linux bash + GNU `timeout`; that wrapper is unavailable on this Windows box, so the equivalent commands above were used instead.

## 8. Open items for the next dev

1. Paste the PackDraw API key if the complete historical CSV is required, then run the export command in §2.
2. Choose a retirement date for LUXDROP and set `NEXT_PUBLIC_LUXEDROP_RETIRES_AT`; flip `NEXT_PUBLIC_LUXEDROP_LEAVING_SOON` to `true` during the final days.
3. Confirm whether more affiliate codes besides `DIRTYGAMBLERS` should be included.
4. Redeploy after the Vercel env changes; no source changes are needed for those. This checkout was pushed to the repo above, so a connected Vercel deployment should build from that commit. Confirm the live site after the deploy finishes.
5. **BLOCKER (live, 2026-12-01):** the upstream returns `403 API_KEY_IP_SLOT_REFUSED — API key cannot be used from this IP address` when called from Vercel. The key works from a local machine (which is in India, IP `223.181.21.182`) but is bound to that specific IP. The Vercel project's `serverlessFunctionRegion` is already `iad1` (US East), so changing the region will not help — this is an IP allowlist issue, not a country ban. Fix by asking LuxDrop to whitelist Vercel's serverless egress IPs (see `https://vercel.com/docs/security/ips`) or by issuing a key with no IP restriction. Code is correct; no redeploy will fix this until the key/IP restriction changes. Re-tested after LuxDrop said they pushed an update: some Vercel instances now get `429` (rate limit) but others still get `403 API_KEY_IP_SLOT_REFUSED`, while the same key still returns 200 from this machine. Vercel uses multiple egress IPs, so whitelisting a single IP is not enough — ask LuxDrop to remove the IP lock entirely or allow all Vercel egress ranges. The API error payload temporarily includes `upstreamStatus` and `upstreamBody` diagnostics — remove them once the key works.
