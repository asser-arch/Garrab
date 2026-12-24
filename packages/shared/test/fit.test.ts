import { describe, expect, it } from "vitest";
import { estimateBody, fitSizes, parseRange, rangeText, SizeChart } from "../src/fit.js";

// The chart from a typical abaya brand (body measurements, cm).
const chart = SizeChart.parse({
  measure: "body",
  rows: [
    { size: "XS", bust: [79, 83], waist: [62, 66], hips: [88, 92] },
    { size: "S", bust: [83, 87], waist: [66, 70], hips: [92, 96] },
    { size: "M", bust: [87, 91], waist: [70, 74], hips: [96, 100] },
    { size: "L", bust: [91, 96], waist: [74, 79], hips: [100, 105] },
    { size: "XL", bust: [96, 102], waist: [79, 85], hips: [105, 111] },
  ],
});
const avg = { bust: 0, stomach: 0, hips: 0 };

describe("size advisor maths", () => {
  it("estimates believable body measurements", () => {
    const w = estimateBody({ gender: "women", heightCm: 160, weightKg: 55, shape: avg });
    expect(w.bust).toBeGreaterThan(85);
    expect(w.bust).toBeLessThan(93);
    expect(w.hips).toBeGreaterThan(w.waist);
    const m = estimateBody({ gender: "men", heightCm: 175, weightKg: 75, shape: avg });
    expect(m.bust).toBeGreaterThan(95);
    expect(m.waist).toBeGreaterThan(80);
  });

  it("bigger and heavier shoppers get bigger sizes", () => {
    const small = fitSizes(chart, { gender: "women", heightCm: 155, weightKg: 48, shape: avg, prefer: "designed" });
    const mid = fitSizes(chart, { gender: "women", heightCm: 166, weightKg: 63, shape: avg, prefer: "designed" });
    const big = fitSizes(chart, { gender: "women", heightCm: 168, weightKg: 82, shape: avg, prefer: "designed" });
    const order = ["XS", "S", "M", "L", "XL"];
    expect(order.indexOf(small.size)).toBeLessThan(order.indexOf(mid.size));
    expect(order.indexOf(mid.size)).toBeLessThan(order.indexOf(big.size));
    expect(mid.match).toBeGreaterThanOrEqual(80);
    expect(mid.sizes).toHaveLength(5);
    expect(mid.you).toBeGreaterThan(1);
    expect(mid.you).toBeLessThan(4);
  });

  it("a relaxed fit never picks a smaller size than a close fit", () => {
    const base = { gender: "women" as const, heightCm: 164, weightKg: 66, shape: avg };
    const order = ["XS", "S", "M", "L", "XL"];
    const close = fitSizes(chart, { ...base, prefer: "close" });
    const relaxed = fitSizes(chart, { ...base, prefer: "relaxed" });
    expect(order.indexOf(relaxed.size)).toBeGreaterThanOrEqual(order.indexOf(close.size));
  });

  it("marks a too-small size as snug and a too-big one as roomy", () => {
    const r = fitSizes(chart, { gender: "women", heightCm: 166, weightKg: 63, shape: avg, prefer: "designed" });
    const xs = r.sizes.find((s) => s.size === "XS")!;
    const xl = r.sizes.find((s) => s.size === "XL")!;
    expect(xs.areas.every((a) => a.status === "snug" && a.pos < 0)).toBe(true);
    expect(xl.areas.some((a) => a.status === "roomy")).toBe(true);
    expect(xs.match).toBeLessThan(r.match);
  });

  it("far beyond the chart: the nearest end, flagged", () => {
    const big = fitSizes(chart, { gender: "women", heightCm: 160, weightKg: 110, shape: avg, prefer: "relaxed" });
    expect(big.size).toBe("XL");
    expect(big.limit).toBe("small");
    const tiny = fitSizes(chart, { gender: "women", heightCm: 150, weightKg: 36, shape: avg, prefer: "close" });
    expect(tiny.size).toBe("XS");
    expect(tiny.sizes[0]).not.toHaveProperty("raw");
  });

  it("the alternative is a neighbouring size", () => {
    const r = fitSizes(chart, { gender: "women", heightCm: 166, weightKg: 63, shape: avg, prefer: "designed" });
    if (r.alternative) {
      const order = ["XS", "S", "M", "L", "XL"];
      expect(Math.abs(order.indexOf(r.alternative) - order.indexOf(r.size))).toBe(1);
    }
  });

  it("garment charts expect room to move", () => {
    const g = SizeChart.parse({ measure: "garment", rows: [{ size: "S", bust: [92, 92] }, { size: "M", bust: [100, 100] }, { size: "L", bust: [108, 108] }] });
    // bust ≈ 92: an S garment of 92 cm has no room; M (100) gives the usual ease.
    const r = fitSizes(g, { gender: "women", heightCm: 165, weightKg: 62, shape: avg, prefer: "designed" });
    expect(r.size).toBe("M");
  });

  it("reads typed ranges, Arabic digits and inches", () => {
    expect(parseRange("83-87")).toEqual([83, 87]);
    expect(parseRange("87 – 83")).toEqual([83, 87]);
    expect(parseRange("٨٥")).toEqual([85, 85]);
    expect(parseRange("34", "in")).toEqual([86.4, 86.4]);
    expect(parseRange("abc")).toBeNull();
    expect(parseRange("1-2-3")).toBeNull();
    expect(rangeText([83, 87])).toBe("83–87");
    expect(rangeText([85, 85])).toBe("85");
  });

  it("rejects charts without measurements or with repeated sizes", () => {
    expect(SizeChart.safeParse({ measure: "body", rows: [{ size: "S" }, { size: "M" }] }).success).toBe(false);
    expect(SizeChart.safeParse({ measure: "body", rows: [{ size: "S", bust: [80, 84] }, { size: "s", bust: [84, 88] }] }).success).toBe(false);
  });
});
