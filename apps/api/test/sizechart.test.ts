/**
 * Size advisor with brand size charts: reading charts from the shop, the size answer from a chart (no AI),
 * the estimate without one, and the brand's portal editor.
 */
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createAccount } from "../src/lib/accounts.js";
import { chartForSizes, chartFromHtml, cleanChart, fillSizeCharts, guessGender, isChartImage } from "../src/lib/sizechart.js";
import { saveProducts, type ImportedProduct } from "../src/onboarding/import.js";
import { APP, getConfig, seedAccount } from "./helpers.js";

const TABLE = `<p>Linen abaya.</p><h3>Size guide (cm)</h3>
<table><tr><th>Size</th><th>Bust</th><th>Waist</th><th>Hips</th><th>Length</th></tr>
<tr><td>S</td><td>83-87</td><td>66-70</td><td>92-96</td><td>140</td></tr>
<tr><td>M</td><td>87-91</td><td>70-74</td><td>96-100</td><td>142</td></tr>
<tr><td>L</td><td>91-96</td><td>74-79</td><td>100-105</td><td>144</td></tr>
<tr><td>XL</td><td>96-102</td><td>79-85</td><td>105-111</td><td>146</td></tr></table>`;
const CHART = {
  measure: "body",
  rows: [
    { size: "S", bust: [83, 87], waist: [66, 70], hips: [92, 96] },
    { size: "M", bust: [87, 91], waist: [70, 74], hips: [96, 100] },
    { size: "L", bust: [91, 96], waist: [74, 79], hips: [100, 105] },
    { size: "XL", bust: [96, 102], waist: [79, 85], hips: [105, 111] },
  ],
};

describe("reading size charts from the shop", () => {
  it("reads a size table from the product description", () => {
    const c = chartFromHtml(TABLE)!;
    expect(c.measure).toBe("body");
    expect(c.rows.map((r) => r.size)).toEqual(["S", "M", "L", "XL"]);
    expect(c.rows[1]).toEqual({ size: "M", bust: [87, 91], waist: [70, 74], hips: [96, 100], length: [142, 142] });
  });

  it("reads tables the other way round, in Arabic, inches, and flat (half) widths", () => {
    const turned = `<table><tr><td>المقاس</td><td>S</td><td>M</td><td>L</td></tr><tr><td>الصدر</td><td>٨٨</td><td>٩٢</td><td>٩٦</td></tr><tr><td>الطول</td><td>١٣٨</td><td>١٤٠</td><td>١٤٢</td></tr></table>`;
    expect(chartFromHtml(turned)!.rows.map((r) => [r.size, r.bust])).toEqual([
      ["S", [88, 88]],
      ["M", [92, 92]],
      ["L", [96, 96]],
    ]);
    const inches = `<table><tr><th>Size</th><th>Chest (inches)</th></tr><tr><td>M</td><td>38-40</td></tr><tr><td>L</td><td>40-42</td></tr></table>`;
    expect(chartFromHtml(inches)!.rows[0]!.bust).toEqual([96.5, 101.6]);
    const flat = `<table><tr><th>Size</th><th>Chest width (flat)</th></tr><tr><td>M</td><td>52</td></tr><tr><td>L</td><td>55</td></tr></table>`;
    const f = chartFromHtml(flat)!;
    expect(f.measure).toBe("garment");
    expect(f.rows[0]!.bust).toEqual([104, 104]);
  });

  it("ignores tables that aren't size charts", () => {
    expect(chartFromHtml("<p>No table</p>")).toBeNull();
    expect(chartFromHtml("<table><tr><th>Care</th><th>Wash</th></tr><tr><td>Cotton</td><td>30°</td></tr></table>")).toBeNull();
    expect(chartFromHtml("<table><tr><th>Size</th><th>Length</th></tr><tr><td>S</td><td>140</td></tr><tr><td>M</td><td>142</td></tr></table>")).toBeNull();
  });

  it("spots size-chart pictures among the product photos", () => {
    expect(isChartImage("https://cdn.shop/files/abaya-size-chart.jpg")).toBe(true);
    expect(isChartImage("https://cdn.shop/files/IMG_2231.jpg", "Size guide")).toBe(true);
    expect(isChartImage("https://cdn.shop/files/%D8%AC%D8%AF%D9%88%D9%84.png")).toBe(true); // "جدول"
    expect(isChartImage("https://cdn.shop/files/abaya-front.jpg", "Beige abaya")).toBe(false);
  });

  it("cleans what the picture reader returns (inches, flat, not a chart)", () => {
    expect(cleanChart({ found: false, rows: [] })).toBeNull();
    const c = cleanChart({ found: true, measure: "garment", unit: "in", flat: true, rows: [{ size: "M", bust: [20], waist: null, hips: null, length: [40] }, { size: "L", bust: [21, 21], waist: null, hips: null, length: null }] })!;
    expect(c.measure).toBe("garment");
    expect(c.rows[0]).toEqual({ size: "M", bust: [101.6, 101.6], length: [101.6, 101.6] });
  });

  it("keeps the chart's sizes this product is sold in", () => {
    const c = chartForSizes(CHART as never, ["M", "L"]);
    expect(c.rows.map((r) => r.size)).toEqual(["M", "L"]);
    expect(chartForSizes(CHART as never, ["38", "40"]).rows).toHaveLength(4);
  });

  it("guesses men's or women's pieces from their words", () => {
    expect(guessGender("Men's linen shirt")).toBe("men");
    expect(guessGender("عباية حريمي")).toBe("women");
    expect(guessGender("Linen shirt")).toBeNull();
  });
});

describe("import keeps size charts", () => {
  const abaya = (body: string, images: string[]): ImportedProduct => ({
    externalRef: "shop:abaya-1",
    title: "Linen abaya",
    description: "Linen abaya.",
    images,
    sizes: ["S", "M", "L", "XL"],
    kind: "clothing",
    productUrl: "https://shop.example/products/abaya",
    urlPath: "/products/abaya",
    pricePiastres: null,
    source: "shopify",
    chart: chartFromHtml(body),
    chartImage: null,
  });

  it("saves the shop's chart, keeps the brand's own over re-imports, and reads chart pictures in the background", async () => {
    const { accountId } = await createAccount(env, { brandName: `Abaya ${Date.now()}`, email: `ab-${Date.now()}@brand.example`, plan: "starter", instagram: "@ab" });
    await saveProducts(env, accountId, [abaya(TABLE, ["https://cdn.shop.example/a.jpg"])]);
    const row = () =>
      env.DB.prepare("SELECT id, size_chart_json, size_chart_source, size_chart_image FROM products WHERE account_id = ?")
        .bind(accountId)
        .first<{ id: string; size_chart_json: string | null; size_chart_source: string | null; size_chart_image: string | null }>();
    expect((await row())!.size_chart_source).toBe("auto");
    expect(JSON.parse((await row())!.size_chart_json!).rows).toHaveLength(4);

    // The brand's own chart survives the nightly re-import.
    await env.DB.prepare("UPDATE products SET size_chart_json = ?, size_chart_source = 'brand' WHERE id = ?").bind(JSON.stringify({ ...CHART, rows: CHART.rows.slice(0, 2) }), (await row())!.id).run();
    await saveProducts(env, accountId, [abaya(TABLE, ["https://cdn.shop.example/a.jpg"])]);
    expect((await row())!.size_chart_source).toBe("brand");
    expect(JSON.parse((await row())!.size_chart_json!).rows).toHaveLength(2);

    // A chart picture (no table): queued, then read in the background.
    await env.DB.prepare("UPDATE products SET size_chart_json = NULL, size_chart_source = NULL WHERE id = ?").bind((await row())!.id).run();
    await saveProducts(env, accountId, [{ ...abaya("", ["https://cdn.shop.example/a.jpg"]), chartImage: "https://cdn.shop.example/size-chart.jpg" }]);
    expect(await row()).toMatchObject({ size_chart_json: null, size_chart_source: null, size_chart_image: "https://cdn.shop.example/size-chart.jpg" });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const fetcher = (async () => new Response(png, { headers: { "content-type": "image/png" } })) as unknown as typeof fetch;
    expect(await fillSizeCharts(env, fetcher)).toBe(1);
    expect((await row())!.size_chart_source).toBe("auto");
    const used = await env.DB.prepare("SELECT kind, ok FROM usage_events WHERE account_id = ? AND kind = 'chart'").bind(accountId).first<{ kind: string; ok: number }>();
    expect(used).toEqual({ kind: "chart", ok: 1 });
  });
});

// ------------------------------------------------------------------------------------------- shopper

const post = (body: unknown) =>
  exports.default.fetch("https://api.test/v1/size", { method: "POST", headers: { origin: APP, "content-type": "text/plain" }, body: JSON.stringify(body) });
const v2 = { v: 2, gender: "women", heightCm: 166, weightKg: 63, shape: { bust: 0, stomach: 0, hips: 0 }, prefer: "designed" };

describe("POST /v1/size with the brand's size chart", () => {
  it("answers from the chart (no AI), with a match and how each size fits", async () => {
    const s = await seedAccount({ plan: "starter" });
    await env.DB.prepare("UPDATE products SET sizes_json = '[\"S\",\"M\",\"L\",\"XL\"]', size_chart_json = ?, size_chart_source = 'auto' WHERE id = ?").bind(JSON.stringify(CHART), s.productId).run();
    const ctx = (await getConfig(s)).body.ctx as string;
    const r = await post({ ctx, product: s.productId, lang: "en", input: v2 });
    expect(r.status).toBe(200);
    const j = (await r.json()) as { source: string; size: string; match: number; sizes: { size: string; areas: unknown[] }[]; you: number };
    expect(j.source).toBe("chart");
    expect(["M", "L"]).toContain(j.size);
    expect(j.match).toBeGreaterThanOrEqual(80);
    expect(j.sizes.map((x) => x.size)).toEqual(["S", "M", "L", "XL"]);
    expect(j.sizes[0]!.areas).toHaveLength(3);
    const u = await env.DB.prepare("SELECT provider, cost_micro_usd FROM usage_events WHERE account_id = ? AND kind = 'size'").bind(s.accountId).first();
    expect(u).toEqual({ provider: "chart", cost_micro_usd: 0 });
    // Nothing the shopper sent is kept.
    for (const t of ["usage_events", "daily_counters", "audit_log"]) expect(JSON.stringify((await env.DB.prepare(`SELECT * FROM ${t}`).all()).results), t).not.toContain('"166"');
  });

  it("uses the brand's main chart when the product has none, and tells the try-on window about it", async () => {
    const s = await seedAccount({ plan: "growth" });
    await env.DB.prepare("UPDATE products SET sizes_json = '[\"M\",\"L\"]', title = 'Linen abaya for women' WHERE id = ?").bind(s.productId).run();
    await env.DB.prepare("UPDATE accounts SET size_chart_json = ? WHERE id = ?").bind(JSON.stringify(CHART), s.accountId).run();
    const ctx = (await getConfig(s)).body.ctx as string;
    const info = (await (await exports.default.fetch(`https://api.test/v1/frame-info?ctx=${encodeURIComponent(ctx)}&p=${s.productId}`)).json()) as {
      sizeFinder: boolean;
      size: { sizes: string[]; chart: { rows: { size: string }[] } | null; gender: string | null };
    };
    expect(info.sizeFinder).toBe(true);
    expect(info.size.chart!.rows.map((r) => r.size)).toEqual(["M", "L"]); // only the sizes this piece is sold in
    expect(info.size.gender).toBe("women");
    const j = (await (await post({ ctx, product: s.productId, input: v2 })).json()) as { source: string; sizes: unknown[] };
    expect(j.source).toBe("chart");
    expect(j.sizes).toHaveLength(2);
  });

  it("without a chart: needs the usual size, then gives the estimate", async () => {
    const s = await seedAccount({ plan: "starter" });
    await env.DB.prepare("UPDATE products SET sizes_json = '[\"S\",\"M\",\"L\"]' WHERE id = ?").bind(s.productId).run();
    const ctx = (await getConfig(s)).body.ctx as string;
    const need = await post({ ctx, product: s.productId, input: v2 });
    expect(need.status).toBe(422);
    expect(await need.json()).toEqual({ error: "usual_size_needed" });
    const r = await post({ ctx, product: s.productId, lang: "ar", input: { ...v2, usualSize: "M", prefer: "relaxed" } });
    expect(r.status).toBe(200);
    const j = (await r.json()) as { source: string; size: string; reasons: string[] };
    expect(["ai", "rules"]).toContain(j.source);
    expect(j.size).toBe("M");
    expect(j.reasons[0]).toMatch(/[؀-ۿ]/);
  });

  it("refuses bad answers without echoing them", async () => {
    const s = await seedAccount({ plan: "starter" });
    await env.DB.prepare("UPDATE products SET sizes_json = '[\"S\",\"M\"]' WHERE id = ?").bind(s.productId).run();
    const ctx = (await getConfig(s)).body.ctx as string;
    const bad = await post({ ctx, product: s.productId, input: { ...v2, weightKg: 9999 } });
    expect(bad.status).toBe(400);
    expect(await bad.text()).not.toContain("9999");
    expect((await post({ ctx, product: s.productId, input: { ...v2, shape: { bust: 5, stomach: 0, hips: 0 } } })).status).toBe(400);
  });
});

// ------------------------------------------------------------------------------------------- portal

async function login(email: string): Promise<string> {
  await exports.default.fetch("https://api.test/portal-api/auth/request", { method: "POST", headers: { origin: APP, "content-type": "application/json" }, body: JSON.stringify({ email }) });
  const mail = await env.DB.prepare("SELECT html FROM dev_outbox WHERE to_addr = ? ORDER BY created_at DESC, id DESC LIMIT 1").bind(email).first<{ html: string }>();
  const token = /#t=([A-Za-z0-9]{40})/.exec(mail!.html)![1]!;
  const r = await exports.default.fetch("https://api.test/portal-api/auth/verify", { method: "POST", headers: { origin: APP, "content-type": "application/json" }, body: JSON.stringify({ token }) });
  return r.headers.get("set-cookie")!.split(";")[0]!;
}
const pget = (path: string, cookie: string) => exports.default.fetch(`https://api.test/portal-api${path}`, { headers: { cookie } });
const ppost = (path: string, cookie: string, body: unknown) =>
  exports.default.fetch(`https://api.test/portal-api${path}`, { method: "POST", headers: { cookie, origin: APP, "content-type": "application/json" }, body: JSON.stringify(body) });

describe("portal: the brand's size charts", () => {
  it("saves the main chart and a product's own, refuses broken charts, and reads a chart picture", async () => {
    const email = `sc-${Date.now()}@brand.example`;
    const { accountId } = await createAccount(env, { brandName: `Charts ${Date.now()}`, email, plan: "starter", instagram: "@charts" });
    const cookie = await login(email);

    expect(await (await pget("/size-chart", cookie)).json()).toEqual({ chart: null });
    expect((await ppost("/size-chart", cookie, { chart: CHART })).status).toBe(200);
    expect(((await (await pget("/size-chart", cookie)).json()) as { chart: { rows: unknown[] } }).chart.rows).toHaveLength(4);
    // One size, or a size without bust/waist/hips: refused.
    expect((await ppost("/size-chart", cookie, { chart: { measure: "body", rows: [{ size: "S", bust: [80, 84] }] } })).status).toBe(400);
    expect((await ppost("/size-chart", cookie, { chart: { measure: "body", rows: [{ size: "S", length: [80, 84] }, { size: "M", length: [84, 88] }] } })).status).toBe(400);

    const pid = "P" + Date.now();
    await env.DB.prepare("INSERT INTO products (id, account_id, external_ref, title, images_json, sizes_json, kind) VALUES (?, ?, ?, 'Abaya', '[]', '[\"S\",\"M\"]', 'clothing')").bind(pid, accountId, pid).run();
    expect((await ppost(`/products/${pid}/size-chart`, cookie, { chart: { measure: "garment", rows: [{ size: "S", bust: [100, 100] }, { size: "M", bust: [106, 106] }] } })).status).toBe(200);
    const list = (await (await pget("/products", cookie)).json()) as { products: { id: string; chartFrom: string | null; chart: { measure: string } | null; sizes: string[] }[] };
    const p = list.products.find((x) => x.id === pid)!;
    expect(p).toMatchObject({ chartFrom: "brand", chart: { measure: "garment" }, sizes: ["S", "M"] });
    // Back to the main chart.
    expect((await ppost(`/products/${pid}/size-chart`, cookie, { chart: null })).status).toBe(200);
    expect(await env.DB.prepare("SELECT size_chart_json, size_chart_source FROM products WHERE id = ?").bind(pid).first()).toEqual({ size_chart_json: null, size_chart_source: "brand" });
    expect((await ppost(`/products/NOPE/size-chart`, cookie, { chart: null })).status).toBe(404);

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const fd = new FormData();
    fd.set("image", new File([png], "chart.png", { type: "image/png" }));
    const read = await exports.default.fetch("https://api.test/portal-api/size-chart/read", { method: "POST", headers: { cookie, origin: APP }, body: fd });
    expect(read.status).toBe(200);
    expect(((await read.json()) as { chart: { rows: unknown[] } }).chart.rows.length).toBeGreaterThanOrEqual(2);
    const notImage = new FormData();
    notImage.set("image", new File([new TextEncoder().encode("hello")], "x.png", { type: "image/png" }));
    expect((await exports.default.fetch("https://api.test/portal-api/size-chart/read", { method: "POST", headers: { cookie, origin: APP }, body: notImage })).status).toBe(415);
  });
});
