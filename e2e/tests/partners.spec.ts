import { expect, test } from "@playwright/test";
import { query } from "./db.js";

const APP = "http://localhost:8788";
const ADMIN = "http://localhost:8789";
const shot = (name: string): string => `${process.env.SHOTS_DIR ?? "test-results"}/${name}.png`;

/** Garrab Partners on the landing page: apply, Asser approves in the admin, the partner signs in and sees the dashboard. */
test("partners: apply on the landing page, approve, sign in, dashboard", async ({ page }) => {
  const email = `partner-${Date.now()}@mail.example`;
  await page.goto(`${APP}/#partners`);
  const area = page.locator("#partner-area");
  await area.getByLabel("Your name").fill("Mona Hassan");
  await area.getByLabel("Email").first().fill(email);
  await area.getByLabel("WhatsApp").fill("01001234567");
  await area.getByLabel("What do you do?").selectOption("agency");
  await area.getByLabel("InstaPay address or Vodafone Cash number").fill("mona@instapay");
  await area.getByRole("button", { name: "Send my application" }).click();
  await expect(area.getByText("Please agree to the partner terms.")).toBeVisible();
  await area.getByLabel("I agree to the partner terms.").check();
  await area.getByRole("button", { name: "Send my application" }).click();
  await expect(area.getByText("Thanks, we got your application")).toBeVisible();
  await page.locator("#partners").screenshot({ path: shot("partners-apply") });

  // Asser approves it in the admin.
  await page.goto(ADMIN);
  await page.getByRole("link", { name: "Partners", exact: true }).click();
  await expect(page.getByText("Mona Hassan")).toBeVisible();
  await page.getByRole("button", { name: "Approve" }).first().click();
  await expect(page.getByText("Mona Hassan approved")).toBeVisible();
  await page.screenshot({ path: shot("partners-admin"), fullPage: true });

  // The partner signs in on the landing page with the emailed code.
  await page.goto(`${APP}/#partners`);
  await area.getByRole("tab", { name: "Partner sign in" }).click();
  const signin = area.locator('[data-pane="signin"]');
  await signin.getByLabel("Email").fill(email);
  await signin.getByRole("button", { name: "Email me a code" }).click();
  await expect(signin.getByText("a code is on its way")).toBeVisible();
  const [row] = query<{ subject: string }>(`SELECT subject FROM dev_outbox WHERE to_addr = '${email}' AND subject LIKE '%sign-in code%' ORDER BY created_at DESC LIMIT 1`);
  const code = /(\d{6})/.exec(row!.subject)![1]!;
  await signin.getByLabel("Code").fill(code);
  await signin.getByRole("button", { name: "Sign in" }).click();
  await expect(area.getByRole("heading", { name: "Hi, Mona Hassan" })).toBeVisible();
  await expect(area.locator(".p-code")).toContainText(/MONAHASS-\d{4}/);
  await expect(area.locator(".p-qr svg")).toBeVisible();

  // Send a lead.
  await area.getByLabel("Brand name").fill(`Linen House ${Date.now()}`);
  await area.getByRole("button", { name: "Send", exact: true }).click();
  await expect(area.getByText("Got it, thank you!")).toBeVisible();
  await page.locator("#partners").screenshot({ path: shot("partners-dashboard") });

  // Arabic page has the same area.
  await page.goto(`${APP}/ar#partners`);
  await expect(page.locator("#partners h2")).toHaveText("شركاء جرّاب");
  await page.setViewportSize({ width: 390, height: 900 });
  await page.locator("#partners").screenshot({ path: shot("partners-ar-mobile") });
});
