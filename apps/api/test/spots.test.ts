import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { invalidateStatus } from "../src/lib/db.js";
import { roomPrompt } from "../src/providers/google.js";
import { cleanSpots, spotsPrompt } from "../src/providers/spots.js";
import { MockTryOnProvider } from "../src/providers/tryon.js";
import { APP, fakeJpeg, getConfig, seedAccount } from "./helpers.js";

beforeEach(async () => {
  MockTryOnProvider.lastSpot = null;
  await env.DB.prepare("UPDATE settings SET value_json = 'false' WHERE key = 'global_kill'").run();
  invalidateStatus();
});

const ip = (): string => `203.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

async function post(path: string, fields: Record<string, string | Uint8Array>): Promise<Response> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (typeof v === "string") form.set(k, v);
    else form.set(k, new Blob([v], { type: "image/jpeg" }), `${k}.jpg`);
  }
  return exports.default.fetch(`https://api.test${path}`, { method: "POST", body: form, headers: { origin: APP, "cf-connecting-ip": ip() } });
}

const base = { externalId: "x", description: "", imageUrls: [], includesHeadwear: false, synced: false };

describe("spot picker", () => {
  it("suggests up to 3 spots for a home décor product, without using a preview", async () => {
    const s = await seedAccount({ kind: "decor" });
    const ctx = (await getConfig(s)).body.ctx as string;
    const r = await post("/v1/tryon/spots", { ctx, product: s.productId, photo: fakeJpeg() });
    expect(r.status).toBe(200);
    const j = (await r.json()) as { spots: { x: number; y: number; label: string; labelAr: string }[] };
    expect(j.spots.length).toBe(3);
    expect(j.spots[0]!.labelAr).toBeTruthy();
    const used = await env.DB.prepare("SELECT used FROM cycle_usage WHERE account_id = ?").bind(s.accountId).first<{ used: number }>();
    expect(used?.used ?? 0).toBe(0);
    const ev = await env.DB.prepare("SELECT kind FROM usage_events WHERE account_id = ? AND kind = 'spots'").bind(s.accountId).first();
    expect(ev).not.toBeNull();
  });

  it("refuses fashion products and other websites", async () => {
    const s = await seedAccount();
    const ctx = (await getConfig(s)).body.ctx as string;
    expect((await post("/v1/tryon/spots", { ctx, product: s.productId, photo: fakeJpeg() })).status).toBe(400);
    const form = new FormData();
    form.set("ctx", ctx);
    const r = await exports.default.fetch("https://api.test/v1/tryon/spots", { method: "POST", body: form, headers: { origin: "https://evil.example" } });
    expect(r.status).toBe(403);
  });

  it("passes the chosen spot to the room preview; bad spots are refused", async () => {
    const s = await seedAccount({ kind: "decor" });
    const ctx = (await getConfig(s)).body.ctx as string;
    const ok = await post("/v1/tryon", { ctx, product: s.productId, turnstile: "x", photo: fakeJpeg(), spotX: "30", spotY: "58.5", spotLabel: "On the side table <b>", spotPhoto: fakeJpeg() });
    expect(ok.status).toBe(200);
    await ok.arrayBuffer();
    expect(MockTryOnProvider.lastSpot).toMatchObject({ x: 30, y: 58.5, label: "On the side table b" });
    expect(MockTryOnProvider.lastSpot?.marked).not.toBeNull();
    const bad = await post("/v1/tryon", { ctx, product: s.productId, turnstile: "x", photo: fakeJpeg(), spotX: "130", spotY: "5" });
    expect(bad.status).toBe(400);
  });

  it("fashion try-ons ignore spot fields", async () => {
    const s = await seedAccount();
    const ctx = (await getConfig(s)).body.ctx as string;
    const r = await post("/v1/tryon", { ctx, product: s.productId, turnstile: "x", photo: fakeJpeg(), spotX: "30", spotY: "50" });
    expect(r.status).toBe(200);
    await r.arrayBuffer();
    expect(MockTryOnProvider.lastSpot).toBeNull();
  });

  it("the room prompt places the item at the chosen spot and never draws the marker", () => {
    const p = roomPrompt({ product: { ...base, title: "Vase", size: null }, photo: new Uint8Array(), photoType: "image/jpeg", oneTimeUserId: "u", spot: { x: 30, y: 58, label: "On the side table", marked: { bytes: new Uint8Array(), type: "image/jpeg" } } });
    expect(p).toContain("Image 2 is the same room with a red ring");
    expect(p).toContain("30% from the left edge, 58% from the top edge");
    expect(p).toContain("On the side table");
    expect(p).toContain("never draw them");
    const auto = roomPrompt({ product: { ...base, title: "Vase", size: null }, photo: new Uint8Array(), photoType: "image/jpeg", oneTimeUserId: "u" });
    expect(auto).toContain("where it would naturally go");
    expect(auto).not.toContain("red ring");
    // Lighting is always matched to the room, with or without a chosen spot.
    for (const x of [p, auto]) expect(x).toContain("Relight the item completely");
    expect(p).toContain("the middle, left of centre of the photo");
  });

  it("cleans the model's answer and keeps bedding on the bed", () => {
    const out = cleanSpots([
      { x: 30, y: 50, label: "Table", label_ar: "ترابيزة", surface: "table" },
      { x: 32, y: 52, label: "Same place", label_ar: "", surface: "table" },
      { x: 140, y: 50, label: "Off photo", label_ar: "", surface: "floor" },
      { x: 60, y: 20, label: "Wall", label_ar: "", surface: "ceiling" },
      { x: 10, y: 80, label: "Floor", label_ar: "", surface: "floor" },
      { x: 90, y: 80, label: "Fourth", label_ar: "", surface: "floor" },
    ]);
    expect(cleanSpots([{ point: [585, 302], label: "Side table", label_ar: "طاولة", surface: "table" }])[0]).toMatchObject({ x: 30.2, y: 58.5 });
    expect(out.map((s) => s.label)).toEqual(["Table", "Wall", "Floor"]);
    expect(out[1]!.surface).toBe("other");
    expect(out[1]!.labelAr).toBe("Wall");
    expect(spotsPrompt({ title: "Duvet cover set", description: "", size: null })).toContain("the only right place is the bed");
  });
});
