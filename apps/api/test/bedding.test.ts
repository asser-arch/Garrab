import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { isBedding } from "../src/lib/bedding.js";
import { fixtureLabel, listFixtures } from "../src/onboarding/tests.js";
import { roomPrompt } from "../src/providers/google.js";
import { fakeJpeg } from "./helpers.js";

describe("bed linen", () => {
  it.each([
    ["Cotton duvet cover set 240 x 260 cm", true],
    ["Linen fitted sheet, queen", true],
    ["Pillowcases (pair)", true],
    ["Quilted bedspread", true],
    ["طقم ملايات قطن", true],
    ["مفرش سرير مطرز", true],
    ["لحاف شتوي", true],
    ["Ceramic vase", false],
    ["Jute rug 160 x 230", false],
    ["Velvet cushion cover", false],
  ])("%s", (t, want) => expect(isBedding(t)).toBe(want));

  it("bedding is tested in the bedrooms and told to dress the bed", async () => {
    for (const k of ["room-a", "room-b", "bed-a", "bed-b"]) await env.FILES.put(`fixtures/${k}.jpg`, fakeJpeg(k));
    expect(await listFixtures(env, "room")).toEqual(["fixtures/room-a.jpg", "fixtures/room-b.jpg"]);
    expect(await listFixtures(env, "room", "women", { bedding: true })).toEqual(["fixtures/bed-a.jpg", "fixtures/bed-b.jpg"]);
    expect(await listFixtures(env, "room", "all")).toHaveLength(4);
    expect(fixtureLabel("fixtures/bed-b.jpg")).toBe("Bedroom B");
    const p = roomPrompt({ product: { externalId: "x", title: "Duvet cover set", description: "", imageUrls: [], includesHeadwear: false, synced: false, size: "240 × 260 cm" }, photo: new Uint8Array(), photoType: "image/jpeg", oneTimeUserId: "u" });
    expect(p).toContain("Dress the bed");
    expect(p).toContain("240 × 260 cm");
  });
});
