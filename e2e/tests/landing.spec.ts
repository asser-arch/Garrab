import { expect, test } from "@playwright/test";

const APP = "http://localhost:8788";

/** The landing page: readable by search engines and AI assistants, in English and Arabic. */
test("landing page: content, structured data and languages", async ({ page }) => {
  await page.goto(`${APP}/`);
  await expect(page).toHaveTitle(/Garrab: AI virtual try-on for online brands/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("try on your dresses");
  // Hero motion: the big word changes and the drawing follows it.
  await expect(page.locator(".hero .word")).not.toHaveText("Dresses", { timeout: 8000 });
  await expect(page.locator(".hero-art")).not.toHaveAttribute("data-item", "dress");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://garrabb.com/");
  await expect(page.locator('link[hreflang="ar"]')).toHaveAttribute("href", "https://garrabb.com/ar");
  const types = await page.evaluate(() =>
    Array.from(document.querySelectorAll('script[type="application/ld+json"]')).flatMap((s) => (JSON.parse(s.textContent!)["@graph"] as { "@type": string }[]).map((x) => x["@type"])),
  );
  expect(types).toEqual(expect.arrayContaining(["Organization", "SoftwareApplication", "FAQPage"]));
  // The sign-up link carries where the visitor came from (no personal data), so sign-ups record their source.
  await expect(page.getByRole("link", { name: "Start your free 14-day pilot" })).toHaveAttribute("href", /^https:\/\/app\.garrabb\.com\/start\?.*landing=1/);
  // The FAQ answers are in the page itself (not hidden behind scripts) so crawlers can read them.
  await expect(page.locator("details", { hasText: "How much does it cost?" })).toContainText("5,000 EGP");

  await page.goto(`${APP}/ar`);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("قبل ما يشتروا");

  // Meta Pixel: allowed on the marketing pages, but staging/local copies never load Meta's script.
  expect((await page.request.get(`${APP}/`)).headers()["content-security-policy"]).toContain("https://connect.facebook.net");
  expect(await page.evaluate(() => typeof (window as unknown as { fbq?: unknown }).fbq)).toBe("undefined");
  // Never on brand or shopper pages.
  expect((await page.request.get(`${APP}/portal`)).headers()["content-security-policy"] ?? "").not.toContain("facebook");

  // The local/staging copy must never be indexed (only garrabb.com is).
  const r = await page.request.get(`${APP}/`);
  expect(r.headers()["x-robots-tag"]).toBe("noindex");
  for (const f of ["/llms.txt", "/sitemap.xml", "/landing.css", "/og-en.png", "/pixel.js"]) expect((await page.request.get(`${APP}${f}`)).status(), f).toBe(200);

  // The founding offer (open in a fresh database) is in the FAQ, its search data and llms.txt; no placeholder leaks.
  const html = await r.text();
  expect(html).not.toContain("{{OFFER");
  expect(html.match(/Founding offer until/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  const llms = await (await page.request.get(`${APP}/llms.txt`)).text();
  expect(llms).toContain("Founding offer until");
  expect(llms).not.toContain("{{OFFER");
  const ar = await (await page.request.get(`${APP}/ar`)).text();
  expect(ar).toContain("عرض المؤسسين لحد");
  expect(ar).not.toContain("{{OFFER");
});
