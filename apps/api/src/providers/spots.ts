/**
 * Spot picker (home décor): suggest 2–3 places in the shopper's room photo where this item fits best, best
 * first. The shopper picks one (or taps their own) before the room preview is made. A small text-model call
 * (well under a tenth of a preview); it is not a preview and isn't counted as one. The photo is sent inline,
 * with store: false, and never kept.
 */
import type { Env } from "../env.js";
import { isLocal } from "../env.js";
import { workerFetch } from "../lib/http.js";
import { appFetch } from "../lib/products.js";
import { isBedding } from "../lib/bedding.js";
import { toBase64 } from "./google.js";

export interface Spot {
  /** Position in the photo, 0–100 from the left and from the top. */
  x: number;
  y: number;
  /** Short place name for the shopper: "On the side table". */
  label: string;
  labelAr: string;
  surface: "floor" | "wall" | "table" | "shelf" | "bed" | "sofa" | "other";
}

export interface SpotsInput {
  title: string;
  description: string;
  size: string | null;
  photo: Uint8Array;
  photoType: string;
}

export interface SpotsProvider {
  readonly name: string;
  suggest(input: SpotsInput): Promise<{ spots: Spot[]; costMicroUsd: number }>;
}

const SURFACES = ["floor", "wall", "table", "shelf", "bed", "sofa", "other"] as const;

const SCHEMA = {
  type: "object",
  properties: {
    spots: {
      type: "array",
      items: {
        type: "object",
        properties: {
          point: { type: "array", items: { type: "number" } },
          label: { type: "string" },
          label_ar: { type: "string" },
          surface: { type: "string", enum: [...SURFACES] },
        },
        required: ["point", "label", "label_ar", "surface"],
      },
    },
  },
  required: ["spots"],
};

export function spotsPrompt(i: Pick<SpotsInput, "title" | "description" | "size">): string {
  return [
    `The image is a photo of a real room. A shopper wants to see this home décor item in it: "${i.title}". ${i.description}`.slice(0, 700),
    ...(i.size ? [`Its real size: ${i.size}.`] : []),
    "Suggest up to 3 different places in THIS photo where the item would naturally and realistically go, best first.",
    "Use the right surface for the item: rugs on open floor; art, mirrors and wall clocks on an empty wall area; vases, lamps and small objects on a table, shelf or console; cushions on a sofa, bed or chair; floor lamps, plants and large vases on the floor beside furniture.",
    ...(isBedding(i.title, i.description) ? ["This is bedding: the only right place is the bed. Suggest the bed (centre of the mattress) and nothing else."] : []),
    "Only suggest places that are clearly visible, have room for the item at its real size, and are not blocked by furniture or people.",
    "For each place give: point = [y, x], the exact centre of where the item's base would sit (or the centre of the wall area for wall items), normalised to 0–1000 (y from the top edge, x from the left edge). Be precise: the point must be ON that surface in this photo;",
    'label = a short English name for the place ("On the side table", "Wall above the sofa", "Floor in front of the sofa"); label_ar = the same in simple Modern Standard Arabic; surface = what it sits on.',
  ].join("\n");
}

/** Keep only sane, distinct spots (max 3), inside the photo. */
export function cleanSpots(raw: unknown): Spot[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: Spot[] = [];
  for (const s of list) {
    if (!s || typeof s !== "object") continue;
    const o = s as Record<string, unknown>;
    // Gemini's native point format: [y, x] on 0–1000. (Plain x/y in %, as from the mock, also accepted.)
    const pt = Array.isArray(o.point) && o.point.length === 2 ? (o.point as unknown[]).map(Number) : null;
    const x = pt ? pt[1]! / 10 : Number(o.x);
    const y = pt ? pt[0]! / 10 : Number(o.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) continue;
    if (out.some((p) => Math.hypot(p.x - x, p.y - y) < 8)) continue; // the same place twice
    const label = String(o.label ?? "").trim().slice(0, 60);
    if (!label) continue;
    out.push({
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      label,
      labelAr: String(o.label_ar ?? "").trim().slice(0, 60) || label,
      surface: (SURFACES as readonly string[]).includes(String(o.surface)) ? (o.surface as Spot["surface"]) : "other",
    });
    if (out.length === 3) break;
  }
  return out;
}

export class GeminiSpots implements SpotsProvider {
  readonly name: string;
  constructor(
    private readonly apiKey: string,
    private readonly model = "gemini-3.5-flash-lite",
    private readonly fetcher: typeof fetch = workerFetch,
  ) {
    this.name = `gemini:${model}:spots`;
  }

  async suggest(input: SpotsInput): Promise<{ spots: Spot[]; costMicroUsd: number }> {
    try {
      const r = await this.fetcher("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        headers: { "x-goog-api-key": this.apiKey, "content-type": "application/json", "Api-Revision": "2026-05-20" },
        body: JSON.stringify({
          model: this.model,
          store: false, // never let Google keep the shopper's room photo
          generation_config: { seed: 7 },
          input: [
            { type: "text", text: spotsPrompt(input) },
            { type: "image", mime_type: input.photoType, data: toBase64(input.photo) },
          ],
          response_format: { type: "text", mime_type: "application/json", schema: SCHEMA },
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!r.ok) return { spots: [], costMicroUsd: 0 };
      const j = (await r.json()) as { steps?: { type?: string; content?: { type?: string; text?: string }[] }[]; usage?: { total_input_tokens?: number; total_output_tokens?: number } };
      // gemini-3.5-flash-lite: 0.30 USD / 1M in, 2.50 USD / 1M out (paid tier, 13 Nov 2026)
      const cost = Math.round((j.usage?.total_input_tokens ?? 1500) * 0.3 + (j.usage?.total_output_tokens ?? 150) * 2.5);
      const text = (j.steps ?? []).filter((x) => x.type === "model_output").flatMap((x) => x.content ?? []).find((c) => c.type === "text")?.text;
      if (!text) return { spots: [], costMicroUsd: cost };
      return { spots: cleanSpots((JSON.parse(text) as { spots?: unknown }).spots), costMicroUsd: cost };
    } catch {
      return { spots: [], costMicroUsd: 0 };
    }
  }
}

/** Local and tests: three fixed spots (bedding: the bed only); "[nospots]" in the title returns none. */
export class MockSpots implements SpotsProvider {
  readonly name = "mock:spots";
  async suggest(input: SpotsInput): Promise<{ spots: Spot[]; costMicroUsd: number }> {
    if (/\[nospots\]/i.test(input.title)) return { spots: [], costMicroUsd: 0 };
    if (isBedding(input.title, input.description)) return { spots: [{ x: 50, y: 62, label: "On the bed", labelAr: "على السرير", surface: "bed" }], costMicroUsd: 300 };
    return {
      spots: [
        { x: 30, y: 58, label: "On the side table", labelAr: "على الطاولة الجانبية", surface: "table" },
        { x: 55, y: 30, label: "Wall above the sofa", labelAr: "الجدار فوق الأريكة", surface: "wall" },
        { x: 60, y: 82, label: "Floor in front of the sofa", labelAr: "الأرضية أمام الأريكة", surface: "floor" },
      ],
      costMicroUsd: 300,
    };
  }
}

export function spotsProvider(env: Env): SpotsProvider {
  if (env.GEMINI_API_KEY && env.ENVIRONMENT !== "test" && !isLocal(env)) return new GeminiSpots(env.GEMINI_API_KEY, env.GEMINI_TEXT_MODEL ?? "gemini-3.5-flash-lite", appFetch(env));
  return new MockSpots();
}
