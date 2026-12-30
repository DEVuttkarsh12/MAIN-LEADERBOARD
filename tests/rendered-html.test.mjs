import assert from "node:assert/strict";
import test from "node:test";

const developmentPreviewMeta =
  /<meta(?=[^>]*\bname=["']codex-preview["'])(?=[^>]*\bcontent=["']development["'])[^>]*>/i;

test("renders development preview metadata", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const response = await worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );

  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type") ?? "",
    /^text\/html\b/i,
  );
  assert.match(await response.text(), developmentPreviewMeta);
});

test("only LuxDrop, GEMBLR, and COLDGG remain across pages and navigation", async () => {
  const { default: worker } = await import("../dist/server/index.js");
  const request = (path) => worker.fetch(new Request(`http://localhost${path}`), {
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
  }, { waitUntil() {}, passThroughOnException() {} });
  const [home, luxdrop, gamba, removed, oldReels, gemblr, coldgg] = await Promise.all([
    request("/"), request("/leaderboard"), request("/gamba"), request("/csbolt"), request("/reels"), request("/gemblr"), request("/coldgg"),
  ]);
  assert.equal(home.status, 200);
  assert.equal(luxdrop.status, 200);
  assert.equal(gamba.status, 404);
  assert.equal(removed.status, 404);
  assert.equal(oldReels.status, 404);
  assert.equal(gemblr.status, 200);
  assert.equal(coldgg.status, 200);
  const homeHtml = await home.text();
  const luxdropHtml = await luxdrop.text();
  const gemblrHtml = await gemblr.text();
  const coldggHtml = await coldgg.text();
  for (const html of [homeHtml, luxdropHtml, gemblrHtml, coldggHtml]) {
    // Generated font CSS can contain the absolute path of a local build folder.
    const pageMarkup = html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
    assert.doesNotMatch(pageMarkup, /csbolt|reels|gamba/i);
    assert.match(html, /href="\/leaderboard"/);
    assert.match(html, /href="\/gemblr"/);
    assert.match(html, /href="\/coldgg"/);
  }
  assert.equal((homeHtml.match(/id="leaderboard-title"/g) ?? []).length, 1);
  assert.equal((homeHtml.match(/id="gemblr-leaderboard-title"/g) ?? []).length, 1);
  assert.equal((homeHtml.match(/id="coldgg-leaderboard-title"/g) ?? []).length, 1);
  assert.match(homeHtml, /href="\/gemblr"/);
  assert.match(gemblrHtml, /GEMBLR/);
  assert.match(gemblrHtml, /PRIZE POOL/);
  assert.doesNotMatch(gemblrHtml, /\$1,000/);
  assert.doesNotMatch(gemblrHtml, /London time/);
  assert.doesNotMatch(gemblrHtml, /pk_[A-Za-z0-9]{32}/);
  assert.match(luxdropHtml, /\$1,250/);
  assert.match(coldggHtml, /COLDGG/);
  assert.match(coldggHtml, /1,250 Coins/);
  assert.match(coldggHtml, /600 Coins/);
  assert.match(coldggHtml, /175 Coins/);
  assert.match(coldggHtml, /0 Points/);
  assert.doesNotMatch(coldggHtml, /1,250 Points|600 Points|175 Points/);
  assert.doesNotMatch(coldggHtml, /\$1,250/);
  assert.doesNotMatch(coldggHtml, /GEMBLR provides the current race only/);
});
