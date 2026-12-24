/** Brand portal: the size chart editor (typed, and read from a picture). */
import { expect, test } from "@playwright/test";

const ADMIN = "http://localhost:8789";
const APP = "http://localhost:8788";
const shot = (name: string): string => `${process.env.SHOTS_DIR ?? "test-results"}/${name}.png`;
const PHOTO = new URL("../fixtures/synthetic-photo.png", import.meta.url).pathname;

test("brand adds its size chart: read from a picture, checked, corrected, saved", async ({ page }) => {
  await page.goto(ADMIN);
  await page.getByRole("link", { name: "Onboarding" }).click();
  await page.getByLabel("Brand name").fill("Chart Co");
  await page.getByLabel("Email").fill(`chart-${Date.now()}@brand.example`);
  await page.getByRole("button", { name: "Create and get sign-in link" }).click();
  const link = (await page.getByRole("status").locator("p").nth(1).textContent())!.trim();
  await page.goto(link);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /Welcome, Chart Co/ })).toBeVisible();
  await page.goto(`${APP}/portal/products`);

  await expect(page.getByRole("heading", { name: "Your size chart" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Add your size chart" }).click();
  // A typing mistake is explained in plain words.
  await page.getByLabel("Bust / chest, S").fill("abc");
  await page.getByRole("button", { name: "Save size chart" }).click();
  await expect(page.getByRole("alert")).toContainText("Bust / chest for S");
  // Read from a picture (the test reader returns S–XL), then check and save.
  await page.locator(".file-btn input[type=file]").setInputFiles(PHOTO);
  await expect(page.getByText("Read from your picture. Please check every number, then save.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel("Bust / chest, M")).toHaveValue("87–91");
  await page.getByLabel("Length, M").fill("142");
  await page.screenshot({ path: shot("portal-size-chart-edit"), fullPage: true });
  await page.getByRole("button", { name: "Save size chart" }).click();
  await expect(page.getByText("Saved. Shoppers see it straight away.")).toBeVisible();
  await expect(page.getByRole("cell", { name: "142" })).toBeVisible();
  await page.locator("#size-chart").screenshot({ path: shot("portal-size-chart") });
});
