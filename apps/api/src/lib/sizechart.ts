/**
 * Brand size charts for the size advisor.
 *
 *  - From the shop: a size table in the product description (read here, free), or a size-chart picture among
 *    the product photos (read in the background by a small AI call, then taken out of the try-on photos).
 *  - From the brand: typed or corrected in the portal, or read from a picture they upload.
 *
 * Which chart a product uses: its own chart (brand-set or read from the shop), else the brand's main chart.
 * A product the brand cleared ('none') uses the main chart too.
 */
import { SizeChart, westernDigits, type FitArea } from "@garrab/shared/fit";
import type { Env } from "../env.js";
import { workerFetch } from "./http.js";
import { log } from "./log.js";
import { recordUsage } from "./metering.js";
import { toBase64 } from "../providers/google.js";

type Area = FitArea | "length";

// ---------------------------------------------------------------------------------------------
// Size tables in the shop's HTML

const AREA_HEAD: [RegExp, Area][] = [
  [/bust|chest|صدر|الصدر/i, "bust"],
  [/waist|خصر|الخصر|وسط|الوسط/i, "waist"],
  [/hip|أرداف|ارداف|الأرداف|هانش|الهانش|حوض/i, "hips"],
  [/length|طول|الطول/i, "length"],
];
const SIZE_LABEL = /^(?:XXXS|XXS|XS|S|M|L|XL|XXL|XXXL|[2-6]XL|\d{2}|EU ?\d{2}|(?:small|medium|large|x-?large))$/i;
const FLAT = /flat|half|pit to pit|across|width|عرض/i;

const cellText = (html: string): string =>
  westernDigits(
    html
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&#?\w+;/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );

function areaOf(head: string): { area: Area; flat: boolean } | null {
  for (const [re, area] of AREA_HEAD) if (re.test(head)) return { area, flat: area !== "length" && FLAT.test(head) };
  return null;
}

function sizeLabel(s: string): string | null {
  const t = s.replace(/\(.*?\)/g, "").trim();
  const first = t.split(/[\s/|]+/)[0] ?? "";
  if (SIZE_LABEL.test(t)) return t.toUpperCase().replace(/^SMALL$/, "S").replace(/^MEDIUM$/, "M").replace(/^LARGE$/, "L").replace(/^X-?LARGE$/, "XL");
  if (SIZE_LABEL.test(first)) return first.toUpperCase();
  return null;
}

function numbers(s: string, inches: boolean, flat: boolean): [number, number] | null {
  const nums = (s.replace(/,/g, ".").match(/\d+(?:\.\d+)?/g) ?? []).map(Number).filter((n) => n > 0);
  if (nums.length === 0 || nums.length > 2) return null;
  const k = (inches ? 2.54 : 1) * (flat ? 2 : 1);
  const a = Math.round(nums[0]! * k * 10) / 10;
  const b = Math.round((nums[1] ?? nums[0]!) * k * 10) / 10;
  return a <= b ? [a, b] : [b, a];
}

/** The first believable size table in a product description (HTML), or null. */
export function chartFromHtml(html: string | null | undefined): SizeChart | null {
  if (!html || !/<table/i.test(html)) return null;
  const garment = /garment|product measurement|item measurement|flat lay|قياسات القطعة|مقاسات القطعة/i.test(html);
  for (const table of html.match(/<table[\s\S]*?<\/table>/gi) ?? []) {
    const inches = /\binch|\bin\b|"|بوصة/i.test(cellText(table)) && !/\bcm\b|سم/i.test(cellText(table));
    const rows = (table.match(/<tr[\s\S]*?<\/tr>/gi) ?? []).map((tr) => (tr.match(/<t[hd][^>]*>[\s\S]*?<\/t[hd]>/gi) ?? []).map(cellText));
    if (rows.length < 2) continue;
    const chart = fromGrid(rows, inches, garment) ?? fromGrid(transpose(rows), inches, garment);
    if (chart) return chart;
  }
  return null;
}

function transpose(rows: string[][]): string[][] {
  const w = Math.max(...rows.map((r) => r.length));
  return Array.from({ length: w }, (_, c) => rows.map((r) => r[c] ?? ""));
}

/** Header row names the measurements; the first column names the sizes. */
function fromGrid(rows: string[][], inches: boolean, garment: boolean): SizeChart | null {
  const head = rows[0]!;
  const cols = head.map((h) => areaOf(h));
  if (!cols.some((c) => c && c.area !== "length")) return null;
  const out: Record<string, unknown>[] = [];
  for (const r of rows.slice(1)) {
    const size = sizeLabel(r[0] ?? "");
    if (!size) continue;
    const row: Record<string, unknown> = { size };
    cols.forEach((c, i) => {
      if (!c || i === 0 || row[c.area]) return;
      const v = numbers(r[i] ?? "", inches, c.flat);
      if (v) row[c.area] = v;
    });
    out.push(row);
  }
  const flat = cols.some((c) => c?.flat);
  const parsed = SizeChart.safeParse({ measure: garment || flat ? "garment" : "body", rows: out });
  return parsed.success ? parsed.data : null;
}

/** A product photo that is really a size chart (by its file name or alt text). */
export function isChartImage(src: string, alt = ""): boolean {
  let name = src;
  try {
    name = decodeURIComponent(new URL(src).pathname.split("/").pop() ?? src);
  } catch {
    /* keep src */
  }
  return /size[-_ ]?(chart|guide)|sizing|measurement|مقاس|المقاسات|جدول/i.test(`${name} ${alt}`);
}

// ---------------------------------------------------------------------------------------------
// Which chart a product uses

export async function chartFor(env: Env, accountId: string, productId: string): Promise<SizeChart | null> {
  const r = await env.DB.prepare(
    `SELECT p.size_chart_json AS own, a.size_chart_json AS main FROM products p JOIN accounts a ON a.id = p.account_id WHERE p.id = ? AND p.account_id = ?`,
  )
    .bind(productId, accountId)
    .first<{ own: string | null; main: string | null }>();
  for (const raw of [r?.own, r?.main]) {
    if (!raw) continue;
    const c = SizeChart.safeParse(JSON.parse(raw));
    if (c.success) return c.data;
  }
  return null;
}

/** Keep the chart's sizes this product is sold in (when at least two match); otherwise the whole chart. */
export function chartForSizes(chart: SizeChart, sizes: string[]): SizeChart {
  const want = new Set(sizes.map((s) => s.trim().toUpperCase()));
  const rows = chart.rows.filter((r) => want.has(r.size.toUpperCase()));
  return rows.length >= 2 ? { ...chart, rows } : chart;
}

/** Men's or women's piece, from its words; null when we can't tell. */
export function guessGender(text: string): "women" | "men" | null {
  const t = text.toLowerCase();
  if (/\b(women|woman|ladies|lady|female|girls?)\b|حريمي|نسائي|بناتي|سيدات/.test(t)) return "women";
  if (/\b(men|man|mens|men's|male|boys?|gents?)\b|رجالي|رجال/.test(t)) return "men";
  return null;
}

// ---------------------------------------------------------------------------------------------
// Reading a size-chart picture (AI)

const SCHEMA = {
  type: "object",
  properties: {
    found: { type: "boolean", description: "true only if the picture is a clothing size chart with numbers." },
    measure: { type: "string", enum: ["body", "garment"], description: "body: the wearer's measurements. garment: the piece's own measurements." },
    unit: { type: "string", enum: ["cm", "in"] },
    flat: { type: "boolean", description: "true if widths are measured flat across (half the way round)." },
    rows: {
      type: "array",
      items: {
        type: "object",
        properties: {
          size: { type: "string" },
          bust: { type: ["array", "null"], items: { type: "number" }, description: "[min, max] or [value, value]. Chest for men." },
          waist: { type: ["array", "null"], items: { type: "number" } },
          hips: { type: ["array", "null"], items: { type: "number" } },
          length: { type: ["array", "null"], items: { type: "number" } },
        },
        required: ["size", "bust", "waist", "hips", "length"],
      },
    },
  },
  required: ["found", "measure", "unit", "flat", "rows"],
};

const PROMPT = [
  "This picture comes from a clothing shop. If it is a size chart, copy it exactly.",
  "One row per size, in the chart's order. For each size give bust (chest), waist, hips and length as [min, max];",
  "use [v, v] for a single number and null when the chart doesn't give it. Ignore other measurements (shoulder, sleeve).",
  "Say whether the numbers are the wearer's body measurements or the garment's own, the unit, and whether widths are measured flat.",
  "If the picture is not a size chart, answer found: false with no rows.",
].join("\n");

/** Turn the reader's answer into a valid chart in cm, all the way round; null if it isn't one. */
export function cleanChart(raw: unknown): SizeChart | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as { found?: unknown; measure?: unknown; unit?: unknown; flat?: unknown; rows?: unknown };
  if (o.found !== true || !Array.isArray(o.rows)) return null;
  const k = o.unit === "in" ? 2.54 : 1;
  const r1 = (n: number): number => Math.round(n * 10) / 10;
  const range = (v: unknown, flat: boolean): [number, number] | undefined => {
    if (!Array.isArray(v) || v.length === 0) return undefined;
    const n = v.filter((x): x is number => typeof x === "number" && x > 0).slice(0, 2);
    if (n.length === 0) return undefined;
    const a = r1(n[0]! * k * (flat ? 2 : 1));
    const b = r1((n[1] ?? n[0]!) * k * (flat ? 2 : 1));
    return a <= b ? [a, b] : [b, a];
  };
  const flat = o.flat === true;
  const rows = o.rows.map((r) => {
    const x = (r ?? {}) as Record<string, unknown>;
    return { size: String(x.size ?? "").trim().slice(0, 12), bust: range(x.bust, flat), waist: range(x.waist, flat), hips: range(x.hips, flat), length: range(x.length, false) };
  });
  const parsed = SizeChart.safeParse({ measure: o.measure === "garment" || flat ? "garment" : "body", rows: rows.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined))) });
  return parsed.success ? parsed.data : null;
}

export interface ChartReader {
  readonly name: string;
  read(image: Uint8Array, mime: string): Promise<{ chart: SizeChart | null; costMicroUsd: number }>;
}

export class GeminiChartReader implements ChartReader {
  readonly name: string;
  constructor(
    private readonly apiKey: string,
    private readonly model = "gemini-3.5-flash-lite",
    private readonly fetcher: typeof fetch = workerFetch,
  ) {
    this.name = `gemini:${model}:chart`;
  }
  async read(image: Uint8Array, mime: string): Promise<{ chart: SizeChart | null; costMicroUsd: number }> {
    try {
      const r = await this.fetcher("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        headers: { "x-goog-api-key": this.apiKey, "content-type": "application/json", "Api-Revision": "2026-05-20" },
        body: JSON.stringify({
          model: this.model,
          store: false,
          generation_config: { seed: 7, temperature: 0 },
          input: [
            { type: "text", text: PROMPT },
            { type: "image", mime_type: mime, data: toBase64(image) },
          ],
          response_format: { type: "text", mime_type: "application/json", schema: SCHEMA },
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!r.ok) return { chart: null, costMicroUsd: 0 };
      const j = (await r.json()) as { steps?: { type?: string; content?: { type?: string; text?: string }[] }[]; usage?: { total_input_tokens?: number; total_output_tokens?: number } };
      // gemini-3.5-flash-lite: 0.30 USD / 1M in, 2.50 USD / 1M out
      const cost = Math.round((j.usage?.total_input_tokens ?? 1500) * 0.3 + (j.usage?.total_output_tokens ?? 400) * 2.5);
      const text = (j.steps ?? []).filter((x) => x.type === "model_output").flatMap((x) => x.content ?? []).find((c) => c.type === "text")?.text;
      return { chart: text ? cleanChart(JSON.parse(text)) : null, costMicroUsd: cost };
    } catch {
      return { chart: null, costMicroUsd: 0 };
    }
  }
}

/** Local and tests: a fixed women's chart (S–XL). */
export class MockChartReader implements ChartReader {
  readonly name = "mock:chart";
  async read(): Promise<{ chart: SizeChart | null; costMicroUsd: number }> {
    return {
      chart: {
        measure: "body",
        rows: [
          { size: "S", bust: [83, 87], waist: [66, 70], hips: [92, 96] },
          { size: "M", bust: [87, 91], waist: [70, 74], hips: [96, 100] },
          { size: "L", bust: [91, 96], waist: [74, 79], hips: [100, 105] },
          { size: "XL", bust: [96, 102], waist: [79, 85], hips: [105, 111] },
        ],
      },
      costMicroUsd: 400,
    };
  }
}

export function chartReader(env: Env): ChartReader {
  if (env.AI_MOCK === "true" && env.ENVIRONMENT !== "prod") return new MockChartReader();
  if (env.GEMINI_API_KEY && env.ENVIRONMENT !== "test") return new GeminiChartReader(env.GEMINI_API_KEY, env.GEMINI_TEXT_MODEL ?? "gemini-3.5-flash-lite");
  return new MockChartReader();
}

/**
 * Background (every tick): read the size-chart pictures found at import, a few at a time.
 * Unreadable pictures are marked 'none' so they aren't tried again.
 */
export async function fillSizeCharts(env: Env, fetcher: typeof fetch = workerFetch, limit = 4): Promise<number> {
  const rows = await env.DB.prepare(
    "SELECT id, account_id, size_chart_image FROM products WHERE size_chart_image IS NOT NULL AND size_chart_source IS NULL LIMIT ?",
  )
    .bind(limit)
    .all<{ id: string; account_id: string; size_chart_image: string }>();
  const reader = chartReader(env);
  let done = 0;
  for (const p of rows.results) {
    let chart: SizeChart | null = null;
    let cost = 0;
    try {
      const r = await fetcher(p.size_chart_image, { signal: AbortSignal.timeout(15_000) });
      const mime = (r.headers.get("content-type") ?? "").split(";")[0]!.trim();
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (r.ok && /^image\/(jpeg|png|webp)$/.test(mime) && bytes.byteLength <= 8 * 1024 * 1024) ({ chart, costMicroUsd: cost } = await reader.read(bytes, mime));
    } catch {
      /* unreadable: marked below */
    }
    if (cost) await recordUsage(env, p.account_id, "chart", reader.name, chart !== null, cost, chart ? null : "not_a_chart");
    await env.DB.prepare(
      "UPDATE products SET size_chart_json = ?, size_chart_source = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND size_chart_source IS NULL",
    )
      .bind(chart ? JSON.stringify(chart) : null, chart ? "auto" : "none", p.id)
      .run();
    if (chart) done++;
  }
  if (rows.results.length) log("size_charts", { read: rows.results.length, found: done });
  return done;
}
