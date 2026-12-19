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

test("both boards have separate navigation and sections, and Gamba uses the new destination", async () => {
  const { default: worker } = await import("../dist/server/index.js");
  const request = (path) => worker.fetch(new Request(`http://localhost${path}`), {
    ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) },
  }, { waitUntil() {}, passThroughOnException() {} });
  const [home, csbolt, gamba] = await Promise.all([request("/"), request("/csbolt"), request("/gamba")]);
  assert.equal(home.status, 200);
  assert.equal(csbolt.status, 200);
  assert.equal(gamba.status, 200);
  const homeHtml = await home.text();
  assert.equal((homeHtml.match(/id="luxdrop-leaderboard-title"/g) ?? []).length, 1);
  assert.equal((homeHtml.match(/id="csbolt-leaderboard-title"/g) ?? []).length, 1);
  assert.match(homeHtml, /href="\/leaderboard"/);
  assert.match(homeHtml, /href="\/csbolt"/);
  const csboltHtml = await csbolt.text();
  assert.match(csboltHtml, /CSBolt/);
  assert.match(csboltHtml, /500 coins/);
  assert.doesNotMatch(csboltHtml, /csbolt_[a-z0-9]{32}/i);
  const gambaHtml = await gamba.text();
  assert.equal((gambaHtml.match(/href="https:\/\/gamba\.com\/promotions\/exclusive-leaderboards\/32473"/g) ?? []).length, 2);
  assert.doesNotMatch(gambaHtml, /exclusive-leaderboards\/29701/);
});
