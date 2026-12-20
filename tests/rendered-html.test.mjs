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

test("CSBolt is removed while LuxDrop and the updated Gamba destination remain", async () => {
  const { default: worker } = await import("../dist/server/index.js");
  const request = (path) => worker.fetch(new Request(`http://localhost${path}`), {
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
  }, { waitUntil() {}, passThroughOnException() {} });
  const [home, luxdrop, gamba, removed] = await Promise.all([
    request("/"), request("/leaderboard"), request("/gamba"), request("/csbolt"),
  ]);
  assert.equal(home.status, 200);
  assert.equal(luxdrop.status, 200);
  assert.equal(gamba.status, 200);
  assert.equal(removed.status, 404);
  const homeHtml = await home.text();
  const luxdropHtml = await luxdrop.text();
  const gambaHtml = await gamba.text();
  for (const html of [homeHtml, luxdropHtml, gambaHtml]) {
    // Generated font CSS can contain the absolute path of a local build folder.
    const pageMarkup = html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
    assert.doesNotMatch(pageMarkup, /csbolt/i);
    assert.match(html, /href="\/leaderboard"/);
  }
  assert.equal((homeHtml.match(/id="leaderboard-title"/g) ?? []).length, 1);
  assert.match(luxdropHtml, /\$1,250/);
  assert.equal((gambaHtml.match(/href="https:\/\/gamba\.com\/promotions\/exclusive-leaderboards\/32473"/g) ?? []).length, 2);
  assert.doesNotMatch(gambaHtml, /exclusive-leaderboards\/29701/);
});
