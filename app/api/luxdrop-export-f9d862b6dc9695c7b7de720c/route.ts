import { createHash, timingSafeEqual } from "node:crypto";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const tokenHash = Buffer.from("90f63cf5f21cc8716ed3ef0744bd2be5b6a2b6e696a35bc11fcbb12e0e1dd5d1", "hex");
const expiresAt = Date.parse("2026-12-16T18:00:00Z");
const headers = { "Cache-Control": "private, no-store, max-age=0" };

export async function GET(request: Request) {
  if (Date.now() >= expiresAt) {
    return new Response("Export expired", { status: 410, headers });
  }

  const token = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const suppliedHash = createHash("sha256").update(token).digest();
  if (!token || !timingSafeEqual(suppliedHash, tokenHash)) {
    return new Response("Not found", { status: 404, headers });
  }

  const key = process.env.LUXEDROP_API_KEY?.trim();
  if (!key) {
    return new Response("Export unavailable", { status: 503, headers });
  }

  const url = new URL("https://api.luxdrop.com/external/affiliates");
  const codes = (process.env.LUXEDROP_AFFILIATE_CODES || "DIRTYGAMBLERS")
    .split(",").map((code) => code.trim()).filter(Boolean);
  if ((process.env.LUXEDROP_CODES_FORMAT || "repeat").toLowerCase() === "csv") {
    url.searchParams.set("codes", codes.join(","));
  } else {
    for (const code of codes) url.searchParams.append("codes", code);
  }
  url.searchParams.set("startDate", "2026-12-01");
  url.searchParams.set("endDate", "2026-12-15");

  try {
    const upstream = await fetch(url, {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json", "x-api-key": key },
      signal: AbortSignal.timeout(15000),
    });
    if (!upstream.ok) {
      return Response.json({ error: "LuxDrop export failed", upstreamStatus: upstream.status }, { status: 502, headers });
    }
    const payload: unknown = await upstream.json();
    return Response.json({
      platform: "luxdrop",
      startDate: "2026-12-01",
      endDate: "2026-12-15",
      phaseStartUtc: "2026-12-01T00:00:00.000Z",
      phaseEndExclusiveUtc: "2026-12-16T00:00:00.000Z",
      fetchedAtUtc: new Date().toISOString(),
      affiliateCodes: codes,
      payload,
    }, { headers });
  } catch {
    return Response.json({ error: "LuxDrop export unavailable" }, { status: 502, headers });
  }
}
