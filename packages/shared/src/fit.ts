/**
 * Size advisor: the brand's size chart, the shopper's answers, and the fit maths that joins them.
 *
 * A size chart is stored in centimetres, all the way round the body (circumference), one row per size.
 * "body" charts list the shopper's body measurements for each size (most charts do); "garment" charts list the
 * piece's own measurements, which include room to move ("ease").
 *
 * The maths is plain and runs on our server: no AI, nothing stored. From height, weight and three shape answers
 * we estimate bust, waist and hips; each size is then scored by how far its chart measurements are from the
 * body, after the shopper's fit preference. Being too tight counts more than being too loose.
 */
import { z } from "zod";

export const FIT_AREAS = ["bust", "waist", "hips"] as const;
export type FitArea = (typeof FIT_AREAS)[number];

const Range = z
  .tuple([z.number().min(15).max(260), z.number().min(15).max(260)])
  .refine(([a, b]) => a <= b, "min must not be above max");

export const SizeChartRow = z.object({
  size: z.string().trim().min(1).max(12),
  bust: Range.optional(),
  waist: Range.optional(),
  hips: Range.optional(),
  length: Range.optional(),
});
export type SizeChartRow = z.infer<typeof SizeChartRow>;

export const SizeChart = z
  .object({
    measure: z.enum(["body", "garment"]),
    rows: z.array(SizeChartRow).min(2).max(15),
  })
  .refine((c) => c.rows.every((r) => r.bust || r.waist || r.hips), "every size needs bust, waist or hips")
  .refine((c) => new Set(c.rows.map((r) => r.size.toUpperCase())).size === c.rows.length, "sizes must be different");
export type SizeChart = z.infer<typeof SizeChart>;

/** The shopper's answers (version 2 of the size finder). Sent once; never stored on our side. */
export const SizeAdvisorInput = z.object({
  v: z.literal(2),
  gender: z.enum(["women", "men"]),
  heightCm: z.number().int().min(120).max(220),
  weightKg: z.number().int().min(30).max(250),
  shape: z.object({
    bust: z.number().int().min(-1).max(1),
    stomach: z.number().int().min(-1).max(1),
    hips: z.number().int().min(-1).max(1),
  }),
  prefer: z.enum(["close", "designed", "relaxed"]),
  /** Only needed when the brand has no size chart (the estimate then starts from it). */
  usualSize: z.string().trim().min(1).max(10).optional(),
});
export type SizeAdvisorInput = z.infer<typeof SizeAdvisorInput>;

export type FitStatus = "snug" | "ideal" | "roomy";
export interface SizeFit {
  size: string;
  /** 10–98: how well this size matches. */
  match: number;
  areas: { area: FitArea; status: FitStatus; /** -1 (tight) … 0 (ideal) … 1 (roomy) */ pos: number }[];
}
export interface FitResult {
  size: string;
  /** The neighbouring size worth a look, if it's close. */
  alternative: string | null;
  match: number;
  sizes: SizeFit[];
  /** Where the shopper sits along the sizes (0 = first size), for the "You" marker. */
  you: number;
  /** Even the biggest size may feel tight ("small"), or even the smallest may feel loose ("large"). */
  limit: "small" | "large" | null;
}

const r1 = (n: number): number => Math.round(n * 10) / 10;

/** Estimated body measurements in cm, from height, weight and the three shape answers. */
export function estimateBody(i: Pick<SizeAdvisorInput, "gender" | "heightCm" | "weightKg" | "shape">): Record<FitArea, number> {
  const bmi = i.weightKg / (i.heightCm / 100) ** 2;
  const shift = (v: number, down: number, up: number): number => (v < 0 ? -down : v > 0 ? up : 0);
  if (i.gender === "men") {
    const dh = i.heightCm - 175;
    return {
      bust: r1(1.8 * bmi + 55 + dh * 0.12 + shift(i.shape.bust, 4, 5)),
      waist: r1(2.6 * bmi + 22 + dh * 0.1 + shift(i.shape.stomach, 5, 6)),
      hips: r1(1.4 * bmi + 64 + dh * 0.12 + shift(i.shape.hips, 4, 5)),
    };
  }
  const dh = i.heightCm - 160;
  return {
    bust: r1(1.6 * bmi + 55 + dh * 0.12 + shift(i.shape.bust, 4, 5)),
    waist: r1(2.0 * bmi + 27 + dh * 0.1 + shift(i.shape.stomach, 5, 6)),
    hips: r1(1.75 * bmi + 59 + dh * 0.15 + shift(i.shape.hips, 4, 5)),
  };
}

/** Wanted room (cm) between body and chart, per fit preference. */
const TARGET = {
  body: { close: -1.5, designed: 0, relaxed: 3 },
  garment: { close: 4, designed: 8, relaxed: 14 },
} as const;
const WEIGHT: Record<FitArea, number> = { bust: 1, waist: 0.8, hips: 1 };
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** Score every size in the chart for this shopper and pick the best. */
export function fitSizes(chart: SizeChart, input: Pick<SizeAdvisorInput, "gender" | "heightCm" | "weightKg" | "shape" | "prefer">): FitResult {
  const body = estimateBody(input);
  const target = TARGET[chart.measure][input.prefer];
  const sizes: (SizeFit & { raw: number })[] = chart.rows.map((row) => {
    let penalty = 0;
    let weight = 0;
    const areas: SizeFit["areas"] = [];
    for (const area of FIT_AREAS) {
      const range = row[area];
      if (!range) continue;
      const mid = (range[0] + range[1]) / 2;
      const half = (range[1] - range[0]) / 2;
      const tol = chart.measure === "body" ? Math.max(2, half) : 4;
      const d = mid - body[area] - target; // < 0: tighter than wanted, > 0: roomier
      penalty += WEIGHT[area] * Math.max(0, Math.abs(d) - 1) * (d < 0 ? 1.5 : 1);
      weight += WEIGHT[area];
      areas.push({ area, status: d < -tol ? "snug" : d > tol ? "roomy" : "ideal", pos: r1(clamp(d / (tol * 3), -1, 1)) });
    }
    const raw = 100 - 4 * (penalty / weight);
    return { size: row.size, match: Math.round(clamp(raw, 10, 98)), areas, raw };
  });
  // Choose on the unrounded score, so far-off shoppers still get the nearest end of the chart.
  let best = 0;
  sizes.forEach((s, i) => {
    if (s.raw > sizes[best]!.raw) best = i;
  });
  const near = [best - 1, best + 1].filter((i) => i >= 0 && i < sizes.length).sort((a, b) => sizes[b]!.match - sizes[a]!.match)[0];
  const alternative = near !== undefined && sizes[best]!.match - sizes[near]!.match <= 12 ? sizes[near]!.size : null;
  const top = sizes[best]!.match;
  let sw = 0;
  let sp = 0;
  sizes.forEach((s, i) => {
    const w = Math.exp((s.match - top) / 4);
    sw += w;
    sp += w * i;
  });
  const b = sizes[best]!;
  const limit = best === sizes.length - 1 && b.areas.some((a) => a.status === "snug") ? "small" : best === 0 && b.areas.some((a) => a.status === "roomy") ? "large" : null;
  return { size: b.size, alternative, match: top, sizes: sizes.map(({ raw: _raw, ...s }) => s), you: r1(sp / sw), limit };
}

// ---------------------------------------------------------------------------------------------
// Typing a chart: "83-87", "83 – 87", "85", "٨٥", "33.5"

const AR = "٠١٢٣٤٥٦٧٨٩";
const FA = "۰۱۲۳۴۵۶۷۸۹";
export function westernDigits(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String(AR.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(FA.indexOf(d)))
    .replace(/٫/g, ".");
}

/** "83-87" → [83, 87]; "85" → [85, 85]; anything else → null. Inches are turned into cm. */
export function parseRange(s: string, unit: "cm" | "in" = "cm"): [number, number] | null {
  const nums = (westernDigits(s).replace(/,/g, ".").match(/\d+(?:\.\d+)?/g) ?? []).map(Number).filter((n) => n > 0);
  if (nums.length === 0 || nums.length > 2) return null;
  const k = unit === "in" ? 2.54 : 1;
  const a = r1(nums[0]! * k);
  const b = r1((nums[1] ?? nums[0]!) * k);
  return a <= b ? [a, b] : [b, a];
}

/** [83, 87] → "83–87"; [85, 85] → "85". */
export function rangeText(r: [number, number] | undefined): string {
  if (!r) return "";
  return r[0] === r[1] ? `${r[0]}` : `${r[0]}–${r[1]}`;
}
