import { expect, test, type Page } from "@playwright/test";
import { setDemoStatus, sql } from "./db.js";

const SHOP = "http://localhost:8790";
const APP = "http://localhost:8788";
const shot = (name: string): string => `${process.env.SHOTS_DIR ?? "test-results"}/${name}.png`;
const PHOTO = new URL("../fixtures/synthetic-photo.png", import.meta.url).pathname;

function hostConsole(page: Page): string[] {
  const msgs: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") msgs.push(`${m.type()}: ${m.text()}`);
  });
  return msgs;
}

test.beforeEach(() => setDemoStatus("active"));

test("shopper tries on a product from the brand page", async ({ page }) => {
  const noise = hostConsole(page);
  await page.goto(`${SHOP}/products/red-dress`);
  const button = page.locator("garrab-try-on button");
  await expect(button).toHaveText("Try it on");

  await button.click();
  const frame = page.frameLocator("garrab-try-on iframe");
  await expect(frame.getByRole("heading", { name: "Try it on" })).toBeVisible();
  await expect(frame.getByText("By uploading a photo you agree we use it only to create your preview.")).toBeVisible();
  // The privacy claim stays hidden until the delete test has been verified.
  await expect(frame.getByText("We don't save it.", { exact: false })).toHaveCount(0);

  await frame.locator("input#photo").setInputFiles(PHOTO);
  await expect(frame.locator("img.result")).toBeVisible({ timeout: 30_000 });
  await expect(frame.locator(".chip")).toHaveText("AI preview");
  await expect(frame.getByText("This is an AI preview to help you imagine the look.", { exact: false })).toBeVisible();
  const download = frame.getByRole("link", { name: "Download preview" });
  await expect(download).toHaveAttribute("href", /^blob:/);

  await frame.getByRole("button", { name: "Close" }).click();
  await expect(page.locator("garrab-try-on iframe")).toHaveCount(0);
  await expect(page.locator("garrab-try-on").getByRole("status")).toHaveText("Your photo has been deleted.");
  await expect(button).toBeFocused();
  expect(noise.filter((m) => !m.includes("fonts.g"))).toEqual([]);
});

test("Escape closes the dialog", async ({ page }) => {
  await page.goto(`${SHOP}/products/red-dress`);
  await page.locator("garrab-try-on button").click();
  const frame = page.frameLocator("garrab-try-on iframe");
  await expect(frame.getByRole("button", { name: "Close" })).toBeVisible();
  await frame.getByRole("button", { name: "Close" }).focus();
  await page.keyboard.press("Escape");
  await expect(page.locator("garrab-try-on iframe")).toHaveCount(0);
});

test("Arabic page gets the Arabic, right-to-left flow", async ({ page }) => {
  await page.goto(`${SHOP}/products/red-dress-ar`);
  const button = page.locator("garrab-try-on button");
  await expect(button).toHaveAttribute("dir", "rtl");
  await button.click();
  const frame = page.frameLocator("garrab-try-on iframe");
  await expect(frame.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(frame.locator("html")).toHaveAttribute("lang", "ar");
});

test("nothing renders for a product that is not enabled", async ({ page }) => {
  const noise = hostConsole(page);
  await page.goto(`${SHOP}/products/blue-shirt`);
  await page.waitForTimeout(2500);
  await expect(page.locator("garrab-try-on")).toHaveCount(0);
  expect(noise).toEqual([]);
});

test("nothing renders and nothing is logged for a wrong key", async ({ page }) => {
  const noise = hostConsole(page);
  await page.goto(`${SHOP}/products/wrong-key`);
  await page.waitForTimeout(2500);
  await expect(page.locator("garrab-try-on")).toHaveCount(0);
  expect(noise).toEqual([]);
});

test("hosted link: try on, then Buy; back to all products, the result is gone", async ({ page }) => {
  await page.goto(`${APP}/t/demo-brand/prodRedDress01?lang=en`);
  await expect(page.getByRole("heading", { name: "Red linen dress" })).toBeVisible();
  await expect(page.getByText("Demo Brand")).toBeVisible();
  await page.locator("input#photo").setInputFiles(PHOTO);
  await expect(page.locator("img.result")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("link", { name: "Buy" })).toHaveAttribute("href", "http://localhost:8790/products/red-dress");
  const blobUrl = await page.locator("img.result").getAttribute("src");
  // "See all products" goes back to the brand page; the photo and result are gone.
  await page.getByRole("button", { name: "See all products" }).click();
  await expect(page).toHaveURL(/\/t\/demo-brand\?lang=en$/);
  await expect(page.getByRole("heading", { name: "Choose a piece to try on" })).toBeVisible();
  // The object URL was revoked: the image bytes are no longer reachable in the page.
  const stillThere = await page.evaluate(async (u) => fetch(u!).then(() => true, () => false), blobUrl);
  expect(stillThere).toBe(false);
});

test("kill switch: the button disappears within 60 s on an open page, and comes back after restore", async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto(`${SHOP}/products/red-dress`);
  await expect(page.locator("garrab-try-on button")).toBeVisible();

  const t0 = Date.now();
  setDemoStatus("suspended");
  await expect(page.locator("garrab-try-on")).toHaveCount(0, { timeout: 60_000 });
  const seconds = (Date.now() - t0) / 1000;
  console.log(`widget removed ${seconds.toFixed(1)} s after suspension`);
  expect(seconds).toBeLessThan(60);

  // Hosted link and brand page show the neutral page.
  await page.goto(`${APP}/t/demo-brand/prodRedDress01?lang=en`);
  await expect(page.getByRole("heading", { name: "Temporarily unavailable" })).toBeVisible({ timeout: 20_000 });
  await page.goto(`${APP}/t/demo-brand?lang=en`);
  await expect(page.getByRole("heading", { name: "Temporarily unavailable" })).toBeVisible({ timeout: 20_000 });

  setDemoStatus("active");
  await page.waitForTimeout(16_000); // server status cache is 15 s
  await page.goto(`${SHOP}/products/red-dress`);
  await expect(page.locator("garrab-try-on button")).toBeVisible();
});

test("brand page (Instagram bio link) lists products and opens one", async ({ page }) => {
  await page.goto(`${APP}/t/demo-brand?lang=en`);
  await expect(page.getByRole("heading", { name: "Choose a piece to try on" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("link", { name: /Red linen dress/ }).click();
  await expect(page).toHaveURL(/\/t\/demo-brand\/prodRedDress01\?lang=en$/);
  await expect(page.getByRole("button", { name: "Upload a clear photo of yourself" }).first()).toBeVisible();
});

const CHART = JSON.stringify({
  measure: "body",
  rows: [
    { size: "S", bust: [83, 87], waist: [66, 70], hips: [92, 96] },
    { size: "M", bust: [87, 91], waist: [70, 74], hips: [96, 100] },
    { size: "L", bust: [91, 96], waist: [74, 79], hips: [100, 105] },
    { size: "XL", bust: [96, 102], waist: [79, 85], hips: [105, 111] },
  ],
});

test("size advisor (Starter) with the brand's size chart: three steps, fit bars, size chart tab, remembered on this device", async ({ page }) => {
  sql(`UPDATE products SET sizes_json = '["S","M","L","XL"]' WHERE id = 'prodRedDress01'`);
  sql(`UPDATE accounts SET size_chart_json = '${CHART}' WHERE id = 'acc_demo'`);
  try {
    await page.goto(`${APP}/t/demo-brand/prodRedDress01?lang=en`);
    await page.getByRole("button", { name: "Find my size" }).click();
    // Step 1: height and weight
    await expect(page.getByRole("heading", { name: "Let's find your fit" })).toBeVisible();
    await page.getByLabel("Height", { exact: true }).fill("166");
    await page.getByRole("button", { name: "Weight: more" }).click();
    await expect(page.locator("output[for=sz-w]")).toHaveText("63 kg");
    await page.screenshot({ path: shot("size-step1"), fullPage: true });
    await page.getByRole("button", { name: "Continue" }).click();
    // Step 2: shape (real radio buttons)
    await expect(page.getByRole("heading", { name: "Your shape" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Bust" }).getByRole("radio", { name: "Average" })).toBeChecked();
    await page.getByRole("group", { name: "Hips" }).getByText("Fuller").click();
    await page.screenshot({ path: shot("size-step2"), fullPage: true });
    await page.getByRole("button", { name: "Continue" }).click();
    // Step 3: fit preference
    await expect(page.getByRole("heading", { name: "How do you like it to fit?" })).toBeVisible();
    await page.getByText("As designed").click();
    await page.screenshot({ path: shot("size-step3"), fullPage: true });
    await page.getByRole("button", { name: "See my size" }).click();
    // Result: size ring, match, fit bars; tap another size
    await expect(page.getByText(/% fit match/).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".ring-size")).toHaveText(/^(M|L|XL)$/);
    await expect(page.locator(".fit-bar")).toHaveCount(3);
    await page.screenshot({ path: shot("size-result"), fullPage: true });
    await page.getByRole("group", { name: "Tap a size to see how it would fit." }).getByText("S", { exact: true }).click();
    await expect(page.locator(".ring-size")).toHaveText("S");
    await expect(page.locator(".fit-dot.snug").first()).toBeVisible();
    // Size chart tab
    await page.getByRole("button", { name: "Size chart" }).click();
    await expect(page.getByRole("cell", { name: "87–91" })).toBeVisible();
    await page.screenshot({ path: shot("size-chart"), fullPage: true });
    // Back to try-on; the remembered answers show the size on the button straight away.
    await page.getByRole("button", { name: "Find my size" }).click();
    await page.getByRole("button", { name: "Try it on" }).click();
    await page.goto(`${APP}/t/demo-brand/prodRedDress01?lang=en`);
    await expect(page.getByRole("button", { name: /Your size: (M|L|XL) · \d+% match/ })).toBeVisible({ timeout: 15_000 });
    // Forget
    await page.getByRole("button", { name: /Your size:/ }).click();
    await page.getByRole("button", { name: "Forget my answers" }).click();
    await expect(page.getByText("Your answers were removed from this device.")).toBeVisible();

    // Arabic, right to left
    await page.goto(`${APP}/t/demo-brand/prodRedDress01?lang=ar`);
    await page.getByRole("button", { name: "اعرف مقاسك" }).click();
    await expect(page.getByRole("heading", { name: "لنجد مقاسك المناسب" })).toBeVisible();
    await page.getByRole("button", { name: "متابعة" }).click();
    await page.getByRole("button", { name: "متابعة" }).click();
    await page.getByRole("button", { name: "اعرض مقاسي" }).click();
    await expect(page.getByText(/تطابق بنسبة/).first()).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: shot("size-result-ar"), fullPage: true });
  } finally {
    sql(`UPDATE products SET sizes_json = '[]' WHERE id = 'prodRedDress01'`);
    sql("UPDATE accounts SET size_chart_json = NULL WHERE id = 'acc_demo'");
  }
});

test("size advisor without a size chart: asks the usual size, then the estimate", async ({ page }) => {
  sql("UPDATE accounts SET plan_id = 'growth' WHERE id = 'acc_demo'");
  sql(`UPDATE products SET sizes_json = '["S","M","L","XL"]' WHERE id = 'prodRedDress01'`);
  try {
    await page.goto(`${APP}/t/demo-brand/prodRedDress01?lang=en`);
    await page.getByRole("button", { name: "Find my size" }).click();
    await expect(page.getByRole("button", { name: "Size chart" })).toHaveCount(0);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "See my size" }).click();
    await expect(page.getByRole("alert")).toHaveText("Which size do you usually wear?");
    await page.getByRole("group", { name: "Which size do you usually wear?" }).getByText("M", { exact: true }).click();
    await page.getByText("Relaxed").click();
    await page.getByRole("button", { name: "See my size" }).click();
    await expect(page.getByText("Estimated size")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "M" })).toBeVisible();
    await page.getByRole("button", { name: "Try it on" }).click();
    await expect(page.getByRole("button", { name: "Upload a clear photo of yourself" }).first()).toBeVisible();
  } finally {
    sql("UPDATE accounts SET plan_id = 'starter' WHERE id = 'acc_demo'");
    sql(`UPDATE products SET sizes_json = '[]' WHERE id = 'prodRedDress01'`);
  }
});

test("size advisor is not offered for a piece without sizes", async ({ page }) => {
  await page.goto(`${APP}/t/demo-brand/prodRedDress01?lang=en`);
  await expect(page.getByRole("button", { name: "Upload a clear photo of yourself" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Find my size" })).toHaveCount(0);
});

test("home décor brand: bio link lists pieces 'to see in your room', and a room photo gives a room preview", async ({ page }) => {
  sql(
    "INSERT OR IGNORE INTO accounts (id, slug, name, plan_id, status, cycle_start, buy_url, paid_through, onboarding_step, email, category) VALUES ('acc_home', 'home-brand', 'Beit Home', 'starter', 'active', '2026-11-01', 'http://localhost:8790', '2099-12-31', 'converted', 'owner@home-brand.example', 'home')",
  );
  sql(
    `INSERT OR IGNORE INTO products (id, account_id, external_ref, url_path, title, description, images_json, kind, enabled, approved) VALUES ('prodRug01', 'acc_home', 'rug1', '/products/rug', 'Berber rug', 'Hand-woven wool rug.', '["http://localhost:8790/red-dress.svg"]', 'decor', 1, 1)`,
  );
  await page.goto(`${APP}/t/home-brand?lang=en`);
  await expect(page.getByRole("heading", { name: "Choose a piece to see in your room" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("link", { name: /Berber rug/ }).click();
  await expect(page.getByRole("button", { name: "Upload a photo of your room" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Find my size" })).toHaveCount(0);
  await page.locator("input#photo").setInputFiles(PHOTO);
  // Spot picker: suggested spots on their photo (1 recommended), or tap your own.
  await expect(page.getByRole("heading", { name: "Where should it go?" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("radio", { name: /On the side table.*Recommended/ })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".spot-pin:not(.mine)")).toHaveCount(3);
  await page.screenshot({ path: shot("spot-picker"), fullPage: true });
  await page.getByRole("button", { name: "2. Wall above the sofa" }).click();
  await expect(page.getByRole("radio", { name: /Wall above the sofa/ })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "See it here" }).click();
  await expect(page.locator("img.result")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("AI preview").first()).toBeVisible();
  // Another spot, same photo: tap your own place on it.
  await page.getByRole("button", { name: "Try another spot" }).click();
  const img = page.locator(".spot-img");
  await expect(img).toBeVisible();
  const box = (await img.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.3);
  await expect(page.getByRole("radio", { name: /Your spot/ })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".spot-pin.mine")).toBeVisible();
  await page.screenshot({ path: shot("spot-picker-own"), fullPage: true });
  await page.getByRole("button", { name: "See it here" }).click();
  await expect(page.locator("img.result")).toBeVisible({ timeout: 30_000 });
});

test("home décor in Arabic: the spot picker reads right to left", async ({ page }) => {
  await page.goto(`${APP}/t/home-brand/prodRug01?lang=ar`);
  await page.locator("input#photo").setInputFiles(PHOTO);
  await expect(page.getByRole("heading", { name: "أين تريد وضعها؟" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("مقترح")).toBeVisible();
  await page.screenshot({ path: shot("spot-picker-ar"), fullPage: true });
});

test("an iPhone HEIC photo works even where the browser can't open HEIC (Chrome on a Mac)", async ({ page }) => {
  // This Chromium, like Chrome on a Mac, can't decode HEIC: the page sends the file as it is and the
  // server removes its location/device details before the AI sees it.
  const HEIC = new URL("../fixtures/synthetic-room.heic", import.meta.url).pathname;
  await page.goto(`${SHOP}/products/red-dress`);
  await page.locator("garrab-try-on button").click();
  const frame = page.frameLocator("garrab-try-on iframe");
  await frame.locator("input#photo").setInputFiles({ name: "IMG_0035.HEIC", mimeType: "image/heic", buffer: (await import("node:fs")).readFileSync(HEIC) });
  await expect(frame.locator("img.result")).toBeVisible({ timeout: 30_000 });
});
