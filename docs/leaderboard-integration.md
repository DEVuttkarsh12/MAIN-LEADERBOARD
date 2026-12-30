# Leaderboard integration

- The three active boards are LuxDrop at `/leaderboard`, GEMBLR at `/gemblr`, and COLDGG at `/coldgg`.
- Gamba and Reels.IO have no pages, navigation links, or active API selectors.
- GEMBLR uses `GET https://api.gemblr.com/users/me/leaderboards` with server-only Bearer authentication from `GEMBLR_API_KEY`.
- Set the key as a Production Secret in Vercel. Never use a public environment-variable prefix or commit its value.
- An optional `GEMBLR_CAMPAIGN_CODE` selects one campaign if the key has multiple leaderboards.
- Rankings, USD wagers, individual payouts, and the race end time come from GEMBLR's export.
- The export has no separate prize-pool field; the displayed pool is read from the advertised dollar amount in the race title. If absent, show an unknown value rather than summing a partial set of enrolled players' prizes.
- A null player prize is displayed as unavailable. No previous-race results or start dates are invented: the API supplies neither.
- Reads are coalesced and cached for five minutes; failed refreshes back off and retain the last successful snapshot.

## COLDGG

- Use `COLD_API_KEY` as a server-only Production Secret in Vercel.
- Read `GET https://cold.gg/api/public/v1/affiliate/races?participantCount=11&page=1&pageSize=100` using Bearer authentication. No write endpoints are used.
- The current race is chosen by provider status: active, settling, upcoming, then the latest finished race. Cancelled races are excluded. Dates and final history come from the provider, not an assumed monthly schedule.
- The latest 100 races supply the completed-race picker and each race's top 11 participants. The page labels the wager sum as **shown players wagered**, not a total across undisplayed players. History indicates when older races are outside this window.
- `prizePool`, `wagered`, and `reward` use the provider's hundredth-unit format and are divided by 100. Wagered amounts display in **Points**; prizes and the pool display in **Coins**. Race-score points remain whole points; ranks are preserved because Cold ranks by points rather than wagers. Null wagers display as unavailable.
- The verified initial pool displays as 1,250 Coins with payouts of 600, 300, 175, 75, 50, and 50 Coins. Live races and final results use their actual provider payouts. The API identifies wager and prize units separately.
- Current and historical reads share the same server snapshot. A 429 response honors `Retry-After`, including windows longer than the regular five-minute cache. Failed refreshes retain the previous snapshot and the UI labels it cached.

## Hosting region

`vercel.json` pins the existing API function to Mumbai (`bom1`). During verification on 2026-12-28, GEMBLR returned HTTP 451 from the default US region and HTTP 200 from Mumbai with the same key and request.

Keep this configuration when redeploying. Frontend pages remain statically served by Vercel's CDN. The server configuration does not change the casino's own access rules for visitors.

## Verification

Run the production build, worker build, TypeScript, lint, and the three test files under `tests/`. Check `/coldgg`, `/gemblr`, `/leaderboard`, their API responses, and homepage/mobile navigation. `/gamba` and `/reels` must return 404; removed API selectors must return 400 without contacting an upstream service. Confirm that no key is present in published source, browser bundles, or API responses.
