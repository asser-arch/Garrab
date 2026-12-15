import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { FOUNDING_2027, priceFor } from "@garrab/shared/pricing";
import { accountFacts, applyPayment, createInvoice } from "../src/billing/ledger.js";
import { claimSeat, foundingSweep, offerState, reserveFounding, setFounding } from "../src/billing/offer.js";
import { createAccount } from "../src/lib/accounts.js";
import { invalidateStatus } from "../src/lib/db.js";
import { cairoDay } from "../src/lib/time.js";

const ADMIN = { authorization: "Bearer test-admin-token-123456", "content-type": "application/json" };
let n = 0;
const uniq = (): string => `${Date.now().toString(36)}f${n++}`;
const OFFER = "OFFER_FOUNDING_2027";

beforeEach(async () => {
  // Offer open now, 30 seats, no seats taken by earlier tests.
  await env.DB.batch([
    env.DB.prepare("UPDATE offers SET active = 1, seat_cap = 30, starts_at = '2026-01-01T00:00:00.000Z', ends_at = '2099-01-01T00:00:00.000Z' WHERE id = ?").bind(OFFER),
    env.DB.prepare("UPDATE accounts SET founding_seat_number = NULL, pricing_lock = NULL, offer_id = NULL"),
  ]);
  invalidateStatus();
});

async function signUp(plan: "starter" | "growth" = "starter"): Promise<string> {
  const { accountId } = await createAccount(env, { brandName: `F ${uniq()}`, email: `f-${uniq()}@brand.example`, plan });
  return accountId;
}
async function row(id: string) {
  return (await env.DB.prepare("SELECT pricing_lock, founding_seat_number, founding_lost_at, setup_fee_due FROM accounts WHERE id = ?").bind(id).first<{
    pricing_lock: string | null;
    founding_seat_number: number | null;
    founding_lost_at: string | null;
    setup_fee_due: number;
  }>())!;
}
/** Pay `count` monthly plan invoices for an active brand; returns each invoice's lines and total. */
async function payMonths(id: string, count: number) {
  const out: { total: number; lines: { label: string; amount: number }[] }[] = [];
  for (let i = 0; i < count; i++) {
    const a = (await accountFacts(env, id))!;
    const inv = await createInvoice(env, a, { kind: "plan", periodStart: null, dueDate: cairoDay() });
    out.push({ total: inv.total, lines: JSON.parse(inv.lines_json) });
    expect((await applyPayment(env, { invoiceId: inv.id, provider: "manual", txnId: `t-${uniq()}`, amount: inv.total, method: "instapay", actor: "test" })).applied).toBe(true);
  }
  return out;
}
async function live(id: string): Promise<void> {
  await env.DB.prepare("UPDATE accounts SET status = 'pilot', plan_id = 'pilot', onboarding_step = 'pilot_live', pilot_started_at = ?, pilot_ends_at = ? WHERE id = ?")
    .bind(new Date().toISOString(), new Date(Date.now() + 14 * 86_400_000).toISOString(), id)
    .run();
}

describe("founding prices (priceFor)", () => {
  const f = { pricing_lock: "founding_2027" };
  it("months 1–3 founding price, month 4 and 13 list − 10%, Starter and Growth", () => {
    expect([1, 2, 3].map((c) => priceFor(f, "starter", c, FOUNDING_2027).amount)).toEqual([350_000, 350_000, 350_000]);
    expect(priceFor(f, "starter", 4, FOUNDING_2027).amount).toBe(450_000);
    expect(priceFor(f, "starter", 13, FOUNDING_2027).amount).toBe(450_000);
    expect(priceFor(f, "growth", 2, FOUNDING_2027).amount).toBe(600_000);
    expect(priceFor(f, "growth", 4, FOUNDING_2027).amount).toBe(765_000);
    expect(priceFor(f, "growth", 13, FOUNDING_2027).amount).toBe(765_000);
    expect(priceFor(f, "starter", 2, FOUNDING_2027).label).toBe("Founding offer: month 2 of 3");
  });
  it("lost status, no offer, or Garrab's own price win as expected", () => {
    expect(priceFor({ ...f, founding_lost_at: "2027-03-01" }, "starter", 2, FOUNDING_2027).amount).toBe(500_000);
    expect(priceFor({}, "starter", 1, FOUNDING_2027).amount).toBe(500_000);
    expect(priceFor({ ...f, monthly_price: 200_000 }, "starter", 1, FOUNDING_2027).amount).toBe(200_000);
  });
});

describe("founding seats", () => {
  it("brand 30 gets founding prices, brand 31 does not", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 31; i++) ids.push(await signUp());
    for (const id of ids) expect((await row(id)).pricing_lock).toBe("founding_2027");
    for (const id of ids) await claimSeat(env, id);
    expect((await row(ids[29]!)).founding_seat_number).toBe(30);
    const last = await row(ids[30]!);
    expect(last.founding_seat_number).toBeNull();
    expect(last.pricing_lock).toBeNull(); // normal prices
    expect((await offerState(env))!.open).toBe(false); // closed itself at 30
    expect((await signUp().then(row)).pricing_lock).toBeNull(); // nothing reserved after it closed
  });

  it("signs up 31 Jan 23:58 Cairo, goes live 5 Feb: founding (seat free)", async () => {
    await env.DB.prepare("UPDATE offers SET ends_at = '2027-01-31T21:59:59.999Z' WHERE id = ?").bind(OFFER).run();
    const { accountId } = await createAccount(env, { brandName: `Late ${uniq()}`, email: `late-${uniq()}@brand.example`, plan: "starter" });
    await env.DB.prepare("UPDATE accounts SET pricing_lock = NULL, offer_id = NULL WHERE id = ?").bind(accountId).run();
    expect(await reserveFounding(env, accountId, new Date("2027-01-31T21:58:00.000Z"))).toBe(true);
    expect(await claimSeat(env, accountId)).toBe(1);
    // After the deadline nothing new is reserved.
    const late = await signUp();
    await env.DB.prepare("UPDATE accounts SET pricing_lock = NULL, offer_id = NULL WHERE id = ?").bind(late).run();
    expect(await reserveFounding(env, late, new Date("2027-02-01T00:00:00.000Z"))).toBe(false);
  });

  it("setup fee is waived for founding brands", async () => {
    expect((await row(await signUp())).setup_fee_due).toBe(0);
  });
});

describe("founding invoices", () => {
  it("shows the list price, then the discount line, months 1–3 then 4 and 13 (Starter)", async () => {
    const id = await signUp();
    await live(id);
    await claimSeat(env, id);
    const inv = await payMonths(id, 13);
    expect(inv[0]!.lines).toEqual([
      { label: expect.stringContaining("Starter plan, one month"), amount: 500_000 },
      { label: "Founding offer: month 1 of 3", amount: -150_000 },
    ]);
    expect(inv.map((i) => i.total)).toEqual([350_000, 350_000, 350_000, ...Array(10).fill(450_000)]);
    expect(inv[3]!.lines[1]).toEqual({ label: "Founding brand: 10% lifetime discount", amount: -50_000 });
  });

  it("Growth: 6,000 then 7,650; upgrading mid-offer keeps founding and the month count", async () => {
    const id = await signUp("starter");
    await live(id);
    await claimSeat(env, id);
    const first = await payMonths(id, 1);
    expect(first[0]!.total).toBe(350_000);
    await env.DB.prepare("UPDATE accounts SET plan_id = 'growth', target_plan_id = 'growth' WHERE id = ?").bind(id).run();
    const rest = await payMonths(id, 3);
    expect(rest.map((i) => i.total)).toEqual([600_000, 600_000, 765_000]);
  });

  it("a multi-month invoice prices each month on its own", async () => {
    const id = await signUp();
    await live(id);
    await claimSeat(env, id);
    const a = (await accountFacts(env, id))!;
    const inv = await createInvoice(env, a, { kind: "plan", periodStart: "2027-03-01", dueDate: cairoDay(), months: 5 });
    expect(inv.total).toBe(3 * 350_000 + 2 * 450_000);
  });
});

describe("losing founding status", () => {
  it("suspended 20 days keeps it; unpaid past 30 days (archived) or cancelled loses it", async () => {
    const kept = await signUp();
    const lost = await signUp();
    const quit = await signUp();
    await env.DB.prepare("UPDATE accounts SET status = 'suspended' WHERE id = ?").bind(kept).run();
    await env.DB.prepare("UPDATE accounts SET status = 'archived' WHERE id = ?").bind(lost).run();
    await env.DB.prepare("UPDATE accounts SET status = 'cancelled' WHERE id = ?").bind(quit).run();
    await foundingSweep(env);
    expect((await row(kept)).founding_lost_at).toBeNull();
    expect((await row(lost)).founding_lost_at).not.toBeNull();
    expect((await row(quit)).founding_lost_at).not.toBeNull();
  });

  it("a reservation not live within 21 days is released", async () => {
    const id = await signUp();
    await env.DB.prepare("UPDATE accounts SET created_at = ? WHERE id = ?").bind(new Date(Date.now() - 22 * 86_400_000).toISOString(), id).run();
    await foundingSweep(env);
    expect((await row(id)).pricing_lock).toBeNull();
  });
});

describe("admin", () => {
  it("grant or remove founding needs a reason and is logged", async () => {
    const id = await signUp();
    expect((await setFounding(env, id, false, "", "asser")).ok).toBe(false);
    const r = await exports.default.fetch(`https://api.test/admin-api/accounts/${id}/founding`, { method: "POST", headers: ADMIN, body: JSON.stringify({ on: false, reason: "Asked to pay full price" }) });
    expect(r.status).toBe(200);
    expect((await row(id)).pricing_lock).toBeNull();
    const log = await env.DB.prepare("SELECT reason FROM audit_log WHERE account_id = ? AND action = 'founding_removed'").bind(id).first<{ reason: string }>();
    expect(log?.reason).toBe("Asked to pay full price");
  });

  it("closing the offer in admin stops new reservations", async () => {
    const r = await exports.default.fetch("https://api.test/admin-api/offers/founding_2027", { method: "POST", headers: ADMIN, body: JSON.stringify({ active: false, reason: "Closing early" }) });
    expect(r.status).toBe(200);
    expect((await row(await signUp())).pricing_lock).toBeNull();
  });
});
