# Leaderboard integration

- LuxDrop remains at `/leaderboard`; GEMBLR replaces Reels.IO at `/gemblr`.
- Reels.IO's route, adapter, monthly scheduling, and configuration template are removed.
- GEMBLR uses `GET https://api.gemblr.com/users/me/leaderboards` with server-only Bearer authentication from `GEMBLR_API_KEY`.
- Set the key as a Production Secret in Vercel. Never use a public environment-variable prefix or commit its value.
- An optional `GEMBLR_CAMPAIGN_CODE` selects one campaign if the key has multiple leaderboards.
- Rankings, USD wagers, individual payouts, and the race end time come from GEMBLR's export.
- The export has no separate prize-pool field; the displayed pool is read from the advertised dollar amount in the race title. If absent, show an unknown value rather than summing a partial set of enrolled players' prizes.
- A null player prize is displayed as unavailable. No previous-race results or start dates are invented: the API supplies neither.
- Reads are coalesced and cached for five minutes; failed refreshes back off and retain the last successful snapshot.

## Hosting region

`vercel.json` pins the existing API function to Mumbai (`bom1`). During verification on 2026-12-28, GEMBLR returned HTTP 451 from the default US region and HTTP 200 from Mumbai with the same key and request.

Keep this configuration when redeploying. Frontend pages remain statically served by Vercel's CDN. The server configuration does not change the casino's own access rules for visitors.

## Verification

Run the production build, worker build, TypeScript, lint, and the three test files under `tests/`. Check the production `/api/leaderboard?platform=gemblr` response, `/gemblr`, the homepage navigation, and that `/reels` returns 404. Confirm that no key is present in published source, browser bundles, or API responses.
