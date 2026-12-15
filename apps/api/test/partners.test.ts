import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { accountFacts, applyPayment, createInvoice, ensurePlanInvoice } from "../src/billing/ledger.js";
import { clearFlag, clientCode, markPaid, partnerSweep, payoutPreview, refundPayment } from "../src/billing/partners.js";
import { createAccount } from "../src/lib/accounts.js";
import { ulid } from "../src/lib/crypto.js";
import { invalidateStatus } from "../src/lib/db.js";
import { cairoDay } from "../src/lib/time.js";

let n = 0;
const uniq = (): string => `${Date.now().toString(36)}p${n++}`;
const DAY = 86_400_000;

async function partner(extra: Partial<{ email: string; phone: string; instagram: string; website: string }> = {}): Promise<{ id: string; code: string }> {
  const id = ulid();
  const code = `P${uniq().toUpperCase().slice(-9)}`;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO partners (id, type, name, email, phone, instagram, website, status, payout_method, payout_handle) VALUES (?, 'partner', ?, ?, ?, ?, ?, 'approved', 'instapay', 'sara@instapay')").bind(
      id,
      `Partner ${code}`,
      extra.email ?? `partner-${uniq()}@mail.example`,
      extra.phone ?? null,
      extra.instagram ?? null,
      extra.website ?? null,
    ),
    env.DB.prepare("INSERT INTO referral_codes (code, partner_id) VALUES (?, ?)").bind(code, id),
  ]);
  return { id, code };
}

async function brand(referral?: { typed?: string; link?: string }, extra: Partial<{ email: string; whatsapp: string; instagram: string }> = {}): Promise<string> {
  const { accountId } = await createAccount(env, {
    brandName: `B ${uniq()}`,
    email: extra.email ?? `b-${uniq()}@brand.example`,
    plan: "starter",
    whatsapp: extra.whatsapp,
    instagram: extra.instagram,
    referral,
  });
  await env.DB.prepare("UPDATE accounts SET status = 'pilot', onboarding_step = 'pilot_live', pilot_started_at = ?, pilot_ends_at = ? WHERE id = ?")
    .bind(new Date().toISOString(), new Date(Date.now() + 14 * DAY).toISOString(), accountId)
    .run();
  invalidateStatus(accountId);
  return accountId;
}

/** Pay one invoice with the given lines (default: one Starter month at 3,500 EGP); returns the payment id. */
async function pay(accountId: string, amount = 350_000, lines?: { label: string; amount: number }[], now = new Date()): Promise<string> {
  const a = (await accountFacts(env, accountId))!;
  const inv = await createInvoice(env, a, { kind: "plan", periodStart: null, dueDate: cairoDay(now), lines: lines ?? [{ label: "Starter plan, one month", amount }] });
  const txn = `t-${uniq()}`;
  expect((await applyPayment(env, { invoiceId: inv.id, provider: "manual", txnId: txn, amount: inv.total, method: "instapay", actor: "test" }, now)).applied).toBe(true);
  return (await env.DB.prepare("SELECT id FROM payments WHERE provider_txn_id = ?").bind(txn).first<{ id: string }>())!.id;
}

const commissionsOf = (partnerId: string) =>
  env.DB.prepare("SELECT kind, amount, status, rate_bps, payable_at, base_amount FROM commissions WHERE partner_id = ? ORDER BY created_at, rowid")
    .bind(partnerId)
    .all<{ kind: string; amount: number; status: string; rate_bps: number; payable_at: string; base_amount: number }>()
    .then((r) => r.results);
const referralOf = (accountId: string) =>
  env.DB.prepare("SELECT partner_id, source, flag, status FROM referrals WHERE account_id = ?").bind(accountId).first<{ partner_id: string; source: string; flag: string | null; status: string }>();

describe("attribution", () => {
  it("a typed code wins over the link cookie", async () => {
    const link = await partner();
    const typed = await partner();
    const a = await brand({ typed: typed.code.toLowerCase(), link: link.code });
    expect(await referralOf(a)).toMatchObject({ partner_id: typed.id, source: "code_typed", flag: null });
  });

  it("the link counts when nothing is typed; an unknown typed code falls back to the link", async () => {
    const link = await partner();
    const a = await brand({ link: link.code });
    expect(await referralOf(a)).toMatchObject({ partner_id: link.id, source: "link" });
    const b = await brand({ typed: "NOPE-0000", link: link.code });
    expect(await referralOf(b)).toMatchObject({ partner_id: link.id, source: "link" });
  });

  it("flags a self-referral (same phone) and pays nothing until Garrab clears it", async () => {
    const p = await partner({ phone: "+20 100 123 4567" });
    const a = await brand({ typed: p.code }, { whatsapp: "01001234567" });
    const r = await referralOf(a);
    expect(r?.flag).toBe("self_referral");
    await pay(a);
    expect(await commissionsOf(p.id)).toEqual([]);
    const ref = (await env.DB.prepare("SELECT id FROM referrals WHERE account_id = ?").bind(a).first<{ id: string }>())!;
    expect((await clearFlag(env, ref.id, "Checked: a different shop", "admin")).ok).toBe(true);
    expect((await commissionsOf(p.id)).map((c) => c.amount)).toEqual([70_000]);
  });

  it("the lock is made once: a later sign-up of the same email doesn't change it", async () => {
    const p1 = await partner();
    const p2 = await partner();
    const email = `same-${uniq()}@brand.example`;
    const a = await brand({ typed: p1.code }, { email });
    await createAccount(env, { brandName: "Again", email, plan: "starter", referral: { typed: p2.code } });
    expect((await referralOf(a))?.partner_id).toBe(p1.id);
  });
});

describe("commissions", () => {
  it("3,500 EGP paid → 700 EGP pending, payable 7 days later; the setup fee earns nothing", async () => {
    const p = await partner();
    const a = await brand({ typed: p.code });
    const t0 = new Date();
    await pay(a, 0, [
      { label: "Starter plan, one month", amount: 350_000 },
      { label: "One-off setup", amount: 150_000 },
    ], t0);
    let [c] = await commissionsOf(p.id);
    expect(c).toMatchObject({ kind: "earn", amount: 70_000, status: "pending_hold", rate_bps: 2000, base_amount: 350_000 });
    await partnerSweep(env, new Date(t0.getTime() + 6 * DAY));
    expect((await commissionsOf(p.id))[0]!.status).toBe("pending_hold");
    await partnerSweep(env, new Date(t0.getTime() + 7 * DAY + 60_000));
    [c] = await commissionsOf(p.id);
    expect(c!.status).toBe("payable");
    expect((await referralOf(a))?.status).toBe("paying");
  });

  it("a refund cancels a commission not paid out yet, and claws back one already paid", async () => {
    const p = await partner();
    const a = await brand({ typed: p.code });
    const first = await pay(a);
    expect((await refundPayment(env, first, "Brand asked for its money back", "admin")).ok).toBe(true);
    expect((await commissionsOf(p.id))[0]!.status).toBe("cancelled");

    const second = await pay(a, 500_000);
    await partnerSweep(env, new Date(Date.now() + 8 * DAY));
    expect((await markPaid(env, p.id, "IP-REF-1234", "admin")).ok).toBe(true);
    await refundPayment(env, second, "Charged twice", "admin");
    const cs = await commissionsOf(p.id);
    expect(cs.find((c) => c.kind === "clawback")).toMatchObject({ amount: -100_000, status: "payable" });
  });

  it("25% at 5 paying brands applies to new invoices only", async () => {
    const p = await partner();
    const brands: string[] = [];
    for (let i = 0; i < 6; i++) brands.push(await brand({ typed: p.code }));
    // An invoice made while only 4 brands are paying, paid after the 5th starts paying: still 20%.
    for (let i = 0; i < 4; i++) await pay(brands[i]!);
    const a5 = (await accountFacts(env, brands[5]!))!;
    const early = await createInvoice(env, a5, { kind: "plan", periodStart: null, dueDate: cairoDay(), lines: [{ label: "Starter plan, one month", amount: 350_000 }] });
    await new Promise((r) => setTimeout(r, 5));
    await pay(brands[4]!); // the 5th paying brand
    await new Promise((r) => setTimeout(r, 5));
    await applyPayment(env, { invoiceId: early.id, provider: "manual", txnId: `t-${uniq()}`, amount: early.total, method: "instapay", actor: "test" });
    // A new invoice for brand 1 now: 25%.
    await new Promise((r) => setTimeout(r, 5));
    await pay(brands[0]!);
    const rateOf = async (invoiceId: string) =>
      (await env.DB.prepare("SELECT c.rate_bps FROM commissions c JOIN payments p ON p.id = c.payment_id WHERE p.invoice_id = ?").bind(invoiceId).first<{ rate_bps: number }>())!.rate_bps;
    expect(await rateOf(early.id)).toBe(2000);
    const rates = (await commissionsOf(p.id)).map((c) => c.rate_bps).sort();
    expect(rates).toEqual([2000, 2000, 2000, 2000, 2000, 2000, 2500]);
  });

  it("nothing after 12 months from the first paid invoice", async () => {
    const p = await partner();
    const a = await brand({ typed: p.code });
    const t0 = new Date();
    await pay(a, 350_000, undefined, t0);
    await pay(a, 350_000, undefined, new Date(t0.getTime() + 300 * DAY));
    await pay(a, 350_000, undefined, new Date(t0.getTime() + 370 * DAY));
    expect((await commissionsOf(p.id)).length).toBe(2);
  });
});

describe("payouts", () => {
  it("under 500 EGP rolls over; Mark paid needs a reference", async () => {
    const p = await partner();
    const a = await brand({ typed: p.code });
    await pay(a, 200_000); // 400 EGP commission
    await partnerSweep(env, new Date(Date.now() + 8 * DAY));
    let line = (await payoutPreview(env)).find((l) => l.partner_id === p.id)!;
    expect(line).toMatchObject({ balance: 40_000, due: false });
    expect((await markPaid(env, p.id, "IP-1234", "admin")).error).toBe("under_minimum");

    await pay(a, 200_000); // +400 → 800 EGP
    await partnerSweep(env, new Date(Date.now() + 8 * DAY));
    line = (await payoutPreview(env)).find((l) => l.partner_id === p.id)!;
    expect(line).toMatchObject({ balance: 80_000, due: true });
    expect((await markPaid(env, p.id, "  ", "admin")).error).toBe("reference_required");
    expect(await markPaid(env, p.id, "IP-77881", "admin")).toEqual({ ok: true, total: 80_000 });
    expect((await commissionsOf(p.id)).every((c) => c.status === "paid")).toBe(true);
    expect(await env.DB.prepare("SELECT reference FROM payouts WHERE partner_id = ?").bind(p.id).first()).toEqual({ reference: "IP-77881" });
  });
});

describe("client referral credit", () => {
  it("a paying brand's code: a free month when the referred brand pays, applied to its next invoice", async () => {
    const referrer = await brand();
    await env.DB.prepare("UPDATE accounts SET status = 'active', plan_id = 'starter', paid_through = ? WHERE id = ?").bind(cairoDay(new Date(Date.now() + 5 * DAY)), referrer).run();
    invalidateStatus(referrer);
    const code = (await clientCode(env, referrer))!;
    expect(code).toMatch(/^[A-Z0-9]+-\d{4}$/);

    const friend = await brand({ typed: code });
    await pay(friend);
    const credit = await env.DB.prepare("SELECT amount, applied_invoice_id FROM referral_credits WHERE account_id = ?").bind(referrer).first<{ amount: number; applied_invoice_id: string | null }>();
    expect(credit).toEqual({ amount: 500_000, applied_invoice_id: null });
    // No partner commission for a client referral.
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM commissions c JOIN partners p ON p.id = c.partner_id WHERE p.account_id = ?").bind(referrer).first()).toEqual({ n: 0 });

    // The next renewal is fully covered: settled at once, nothing to pay.
    const inv = await ensurePlanInvoice(env, (await accountFacts(env, referrer))!, new Date());
    const lines = JSON.parse(inv.lines_json) as { label: string; amount: number }[];
    expect(lines.some((l) => l.amount === -500_000 && /Referral credit/.test(l.label))).toBe(true);
    expect(inv.total).toBe(0);
    expect(inv.status).toBe("paid");
  });

  it("a credit is lost if the referring brand leaves", async () => {
    const referrer = await brand();
    await env.DB.prepare("UPDATE accounts SET status = 'active', plan_id = 'starter', paid_through = ? WHERE id = ?").bind(cairoDay(new Date(Date.now() + 20 * DAY)), referrer).run();
    const code = (await clientCode(env, referrer))!;
    await pay(await brand({ typed: code }));
    await env.DB.prepare("UPDATE accounts SET status = 'cancelled' WHERE id = ?").bind(referrer).run();
    await partnerSweep(env);
    const c = await env.DB.prepare("SELECT forfeited_at FROM referral_credits WHERE account_id = ?").bind(referrer).first<{ forfeited_at: string | null }>();
    expect(c?.forfeited_at).not.toBeNull();
  });

  it("a brand in its pilot has no referral code yet", async () => {
    expect(await clientCode(env, await brand())).toBeNull();
  });
});
