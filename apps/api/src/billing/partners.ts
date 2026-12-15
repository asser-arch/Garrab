/**
 * Garrab Partners and client referrals (offer brief §2).
 *
 * - A partner (affiliate) earns a commission on what its referred brands actually pay: subscription and extra
 *   previews, never the setup fee, for 12 months from the brand's first paid invoice. 20%, or 25% on invoices
 *   created once the partner has 5+ referred brands paying. Each commission waits 7 days, then is payable.
 *   A refund cancels it, or claws it back from the next payout if it was already paid out.
 * - A client referrer (a paying brand) gets a credit of one month at its own price when a brand it referred
 *   pays its first invoice. Credits stack, are applied to its next invoices, are never cash, and are lost if it leaves.
 * - Attribution is locked when the account is created: a typed code wins over the link cookie.
 *   Self-referral (same email, phone, Instagram or website) is flagged: no reward until Garrab clears it.
 *
 * All money in piastres. Every change Garrab makes is audit-logged.
 */
import { PARTNERS_DEFAULT, type PartnerTerms } from "@garrab/shared/plans";
import type { Env } from "../env.js";
import { ulid } from "../lib/crypto.js";
import { getSetting, originHost } from "../lib/db.js";
import { log } from "../lib/log.js";
import { alert } from "../lib/ops.js";
import { addMonths } from "./dates.js";
import { accountPrice } from "./offer.js";

export async function partnerTerms(env: Env): Promise<PartnerTerms> {
  return { ...PARTNERS_DEFAULT, ...(await getSetting<Partial<PartnerTerms>>(env, "partner_terms", {})) };
}

/** Codes are shown and stored in capitals: "SARA-25". */
export function normCode(s: string | null | undefined): string | null {
  const c = (s ?? "").trim().toUpperCase();
  return /^[A-Z0-9-]{4,16}$/.test(c) ? c : null;
}

export interface CodeOwner {
  code: string;
  partner_id: string;
  type: "partner" | "client";
  account_id: string | null;
  email: string;
  phone: string | null;
  instagram: string | null;
  website: string | null;
  name: string;
}

/** The partner behind an active code, if that partner can earn now (approved partner, or a paying brand). */
export async function codeOwner(env: Env, raw: string | null | undefined): Promise<CodeOwner | null> {
  const code = normCode(raw);
  if (!code) return null;
  const row = await env.DB.prepare(
    `SELECT r.code, p.id AS partner_id, p.type, p.account_id, p.email, p.phone, p.instagram, p.website, p.name, p.status,
            a.status AS acc_status
       FROM referral_codes r JOIN partners p ON p.id = r.partner_id LEFT JOIN accounts a ON a.id = p.account_id
      WHERE r.code = ? AND r.active = 1`,
  )
    .bind(code)
    .first<CodeOwner & { status: string; acc_status: string | null }>();
  if (!row || row.status !== "approved") return null;
  if (row.type === "client" && !["active", "past_due"].includes(row.acc_status ?? "")) return null;
  return row;
}

const digits = (s: string | null | undefined): string => (s ?? "").replace(/\D/g, "").slice(-10);
const handle = (s: string | null | undefined): string => (s ?? "").trim().replace(/^@/, "").toLowerCase();
const hostOf = (s: string | null | undefined): string => {
  if (!s) return "";
  const h = originHost(/^https?:\/\//i.test(s) ? s : `https://${s}`) ?? "";
  return h.replace(/^www\./, "");
};

/** Why this looks like the partner referring itself, or null. */
export function selfReferral(
  p: Pick<CodeOwner, "email" | "phone" | "instagram" | "website" | "account_id">,
  a: { id: string; email: string; whatsapp: string | null; instagram: string | null; website: string | null },
): string | null {
  if (p.account_id && p.account_id === a.id) return "same brand";
  if (p.email.trim().toLowerCase() === a.email.trim().toLowerCase()) return "same email";
  if (digits(p.phone) && digits(p.phone) === digits(a.whatsapp)) return "same phone";
  if (handle(p.instagram) && handle(p.instagram) === handle(a.instagram)) return "same Instagram";
  if (hostOf(p.website) && hostOf(p.website) === hostOf(a.website)) return "same website";
  return null;
}

/**
 * Lock the partner for a new account (called once, at creation). A typed code wins over the link cookie;
 * an unknown typed code falls back to the link. Returns the referral, or null.
 */
export async function attachReferral(
  env: Env,
  accountId: string,
  input: { typed?: string | null | undefined; link?: string | null | undefined; admin?: string | null | undefined },
): Promise<{ id: string; partnerName: string; flag: string | null } | null> {
  const tries: [string | null | undefined, "code_typed" | "link" | "admin"][] = [
    [input.admin, "admin"],
    [input.typed, "code_typed"],
    [input.link, "link"],
  ];
  let owner: CodeOwner | null = null;
  let source: "code_typed" | "link" | "admin" = "link";
  for (const [c, s] of tries) {
    if (!c) continue;
    owner = await codeOwner(env, c);
    if (owner) {
      source = s;
      break;
    }
  }
  if (!owner) return null;
  const a = await env.DB.prepare("SELECT id, name, email, whatsapp, instagram, website FROM accounts WHERE id = ?")
    .bind(accountId)
    .first<{ id: string; name: string; email: string; whatsapp: string | null; instagram: string | null; website: string | null }>();
  if (!a) return null;
  const why = selfReferral(owner, a);
  if (why === "same brand") return null; // a brand can't refer itself
  const flag = why ? "self_referral" : null;
  const id = ulid();
  const r = await env.DB.prepare("INSERT OR IGNORE INTO referrals (id, partner_id, code, account_id, source, flag) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, owner.partner_id, owner.code, accountId, source, flag)
    .run();
  if (r.meta.changes !== 1) return null; // already attributed: the first lock stands
  // Mark a partner lead with the same brand as signed up.
  await env.DB.prepare(
    "UPDATE partner_leads SET status = 'signed_up', account_id = ? WHERE partner_id = ? AND account_id IS NULL AND status IN ('new','contacted') AND (lower(brand_name) = lower(?) OR (instagram IS NOT NULL AND lower(trim(instagram, '@')) = lower(trim(?, '@'))))",
  )
    .bind(accountId, owner.partner_id, a.name, a.instagram ?? "")
    .run();
  await alert(
    env,
    flag ? "needs_review" : "referral",
    accountId,
    flag
      ? `⚠️ ${a.name} signed up with ${owner.name}'s code ${owner.code}, but it looks like a self-referral (${why}). No reward until you clear it (admin → Partners).`
      : `🤝 ${a.name} signed up through ${owner.type === "client" ? "brand" : "partner"} ${owner.name} (code ${owner.code}).`,
  );
  log("referral_locked", { account: accountId, source, flagged: !!flag });
  return { id, partnerName: owner.name, flag };
}

interface ReferralRow {
  id: string;
  partner_id: string;
  account_id: string;
  status: string;
  flag: string | null;
  first_paid_at: string | null;
  commission_ends_at: string | null;
  type: "partner" | "client";
  p_status: string;
  p_account_id: string | null;
}

async function referralFor(env: Env, accountId: string): Promise<ReferralRow | null> {
  return env.DB.prepare(
    `SELECT r.id, r.partner_id, r.account_id, r.status, r.flag, r.first_paid_at, r.commission_ends_at, p.type, p.status AS p_status, p.account_id AS p_account_id
       FROM referrals r JOIN partners p ON p.id = r.partner_id WHERE r.account_id = ?`,
  )
    .bind(accountId)
    .first<ReferralRow>();
}

/** Is this invoice line the one-off setup fee (never earns commission)? */
export const isSetupLine = (label: string): boolean => /setup|تجهيز|إعداد/i.test(label);

/**
 * After a payment is applied: mark the referral paying, then a partner's commission or a client's free-month
 * credit. Idempotent per payment (UNIQUE payment_id+kind; credits UNIQUE per referred brand).
 */
export async function onPaymentApplied(env: Env, paymentId: string, now = new Date()): Promise<void> {
  const pay = await env.DB.prepare(
    `SELECT p.id, p.amount, p.account_id, p.created_at, p.refunded_at, i.lines_json, i.kind, i.created_at AS inv_created
       FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE p.id = ?`,
  )
    .bind(paymentId)
    .first<{ id: string; amount: number; account_id: string; created_at: string; refunded_at: string | null; lines_json: string; kind: string; inv_created: string }>();
  if (!pay || pay.refunded_at) return;
  const ref = await referralFor(env, pay.account_id);
  if (!ref || ref.flag || ref.status === "rejected") return;
  const t = await partnerTerms(env);
  const paidAt = pay.created_at;

  if (!ref.first_paid_at) {
    const ends = new Date(Date.parse(addMonths(paidAt.slice(0, 10), t.windowMonths) + "T00:00:00.000Z")).toISOString();
    await env.DB.prepare("UPDATE referrals SET status = 'paying', first_paid_at = ?, commission_ends_at = ? WHERE id = ? AND first_paid_at IS NULL")
      .bind(paidAt, ends, ref.id)
      .run();
    ref.first_paid_at = paidAt;
    ref.commission_ends_at = ends;
  } else if (ref.status !== "paying") {
    await env.DB.prepare("UPDATE referrals SET status = 'paying' WHERE id = ?").bind(ref.id).run();
  }

  if (ref.type === "client") {
    await clientCredit(env, ref, now);
    return;
  }
  if (ref.p_status !== "approved") return;
  if (ref.commission_ends_at && paidAt >= ref.commission_ends_at) return; // 12 months are over

  const lines = JSON.parse(pay.lines_json) as { label: string; amount: number }[];
  const base = Math.max(0, Math.min(pay.amount, lines.filter((l) => !isSetupLine(l.label)).reduce((s, l) => s + l.amount, 0)));
  if (base <= 0) return;
  // 25% applies to invoices made once the partner already had 5+ paying brands (new invoices only).
  const paying = await env.DB.prepare("SELECT COUNT(*) AS n FROM referrals WHERE partner_id = ? AND first_paid_at IS NOT NULL AND first_paid_at < ? AND flag IS NULL AND id != ?")
    .bind(ref.partner_id, pay.inv_created, ref.id)
    .first<{ n: number }>();
  const rate = (paying?.n ?? 0) >= t.boostAtPaying ? t.boostedRateBp : t.rateBp;
  const amount = Math.round((base * rate) / 10_000);
  const payableAt = new Date(Date.parse(paidAt) + t.holdDays * 86_400_000).toISOString();
  const r = await env.DB.prepare(
    "INSERT OR IGNORE INTO commissions (id, partner_id, referral_id, payment_id, kind, base_amount, rate_bps, amount, status, payable_at) VALUES (?, ?, ?, ?, 'earn', ?, ?, ?, 'pending_hold', ?)",
  )
    .bind(ulid(), ref.partner_id, ref.id, pay.id, base, rate, amount, payableAt)
    .run();
  if (r.meta.changes === 1) log("commission_earned", { partner: ref.partner_id, amount });
}

async function clientCredit(env: Env, ref: ReferralRow, now: Date): Promise<void> {
  if (!ref.p_account_id) return;
  const referrer = await env.DB.prepare("SELECT * FROM accounts WHERE id = ?")
    .bind(ref.p_account_id)
    .first<{ id: string; name: string; status: string; plan_id: string; target_plan_id: string | null } & Parameters<typeof accountPrice>[1]>();
  if (!referrer || !["active", "past_due"].includes(referrer.status)) return;
  const plan = referrer.plan_id === "growth" || (referrer.plan_id !== "starter" && referrer.target_plan_id === "growth") ? "growth" : "starter";
  const price = await accountPrice(env, referrer, plan);
  const r = await env.DB.prepare("INSERT OR IGNORE INTO referral_credits (id, partner_id, account_id, referred_account_id, amount, reason) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(ulid(), ref.partner_id, referrer.id, ref.account_id, price.amount, "A brand you referred paid its first invoice")
    .run();
  if (r.meta.changes === 1) {
    const name = await env.DB.prepare("SELECT name FROM accounts WHERE id = ?").bind(ref.account_id).first<{ name: string }>();
    await alert(env, "referral", referrer.id, `🎁 ${referrer.name} earned a free month (${price.amount / 100} EGP credit): ${name?.name ?? "a brand"} they referred paid.`);
  }
  void now;
}

/**
 * Unused referral credits for this brand, as negative invoice lines (up to the invoice's own amount), marked
 * used by that invoice. Called while making a renewal invoice; never turns into cash.
 */
export async function takeCredits(env: Env, accountId: string, invoiceId: string, upTo: number): Promise<{ label: string; amount: number }[]> {
  if (upTo <= 0) return [];
  const rows = await env.DB.prepare("SELECT id, amount FROM referral_credits WHERE account_id = ? AND applied_invoice_id IS NULL AND forfeited_at IS NULL ORDER BY created_at")
    .bind(accountId)
    .all<{ id: string; amount: number }>();
  const out: { label: string; amount: number }[] = [];
  let left = upTo;
  for (const c of rows.results) {
    if (left <= 0) break;
    const r = await env.DB.prepare("UPDATE referral_credits SET applied_invoice_id = ? WHERE id = ? AND applied_invoice_id IS NULL").bind(invoiceId, c.id).run();
    if (r.meta.changes !== 1) continue;
    const use = Math.min(c.amount, left);
    out.push({ label: "Referral credit: a free month for referring a brand", amount: -use });
    left -= use;
  }
  return out;
}

/**
 * Garrab refunds (or reverses) a payment: the payment is marked refunded, and its commission is cancelled if not
 * paid out yet, or clawed back from the next payout if it was. Reason required; audit-logged.
 */
export async function refundPayment(env: Env, paymentId: string, reason: string, actor: string, now = new Date()): Promise<{ ok: boolean; error?: string }> {
  if (reason.trim().length < 3) return { ok: false, error: "reason_required" };
  const pay = await env.DB.prepare("SELECT id, account_id, amount, refunded_at FROM payments WHERE id = ?").bind(paymentId).first<{ id: string; account_id: string; amount: number; refunded_at: string | null }>();
  if (!pay) return { ok: false, error: "not_found" };
  if (pay.refunded_at) return { ok: false, error: "already_refunded" };
  const at = now.toISOString();
  await env.DB.prepare("UPDATE payments SET refunded_at = ?, refund_reason = ?, refunded_by = ? WHERE id = ?").bind(at, reason, actor, pay.id).run();
  const c = await env.DB.prepare("SELECT * FROM commissions WHERE payment_id = ? AND kind = 'earn'").bind(pay.id).first<{ id: string; partner_id: string; referral_id: string; amount: number; status: string }>();
  if (c && (c.status === "pending_hold" || c.status === "payable")) {
    await env.DB.prepare("UPDATE commissions SET status = 'cancelled', reason = ? WHERE id = ?").bind(`Payment refunded: ${reason}`, c.id).run();
  } else if (c && c.status === "paid") {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO commissions (id, partner_id, referral_id, payment_id, kind, amount, status, payable_at, reason) VALUES (?, ?, ?, ?, 'clawback', ?, 'payable', ?, ?)",
    )
      .bind(ulid(), c.partner_id, c.referral_id, pay.id, -c.amount, at, `Payment refunded: ${reason}`)
      .run();
  }
  await env.DB.prepare("INSERT INTO audit_log (id, account_id, actor, action, reason, meta_json) VALUES (?, ?, ?, 'payment_refunded', ?, ?)")
    .bind(ulid(), pay.account_id, actor, reason, JSON.stringify({ payment: pay.id, amount: pay.amount, commission: c?.status ?? null }))
    .run();
  return { ok: true };
}

/** Daily: commissions past their 7-day hold become payable; credits of brands that left are lost; live pilots marked. */
export async function partnerSweep(env: Env, now = new Date()): Promise<void> {
  const at = now.toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE commissions SET status = 'payable' WHERE status = 'pending_hold' AND payable_at <= ?").bind(at),
    env.DB.prepare(
      "UPDATE referral_credits SET forfeited_at = ? WHERE applied_invoice_id IS NULL AND forfeited_at IS NULL AND account_id IN (SELECT id FROM accounts WHERE status IN ('cancelled','archived'))",
    ).bind(at),
    env.DB.prepare(
      "UPDATE referrals SET status = 'pilot_live' WHERE status = 'signed_up' AND account_id IN (SELECT id FROM accounts WHERE status != 'onboarding')",
    ),
    env.DB.prepare(
      "UPDATE referrals SET status = 'churned' WHERE status = 'paying' AND account_id IN (SELECT id FROM accounts WHERE status IN ('cancelled','archived','expired'))",
    ),
  ]);
}

export interface PayoutLine {
  partner_id: string;
  name: string;
  payout_method: string | null;
  payout_handle: string | null;
  balance: number;
  due: boolean;
}

/** What each partner is owed now (payable commissions minus claw-backs). Under the minimum rolls over. */
export async function payoutPreview(env: Env): Promise<PayoutLine[]> {
  const t = await partnerTerms(env);
  const rows = await env.DB.prepare(
    `SELECT p.id AS partner_id, p.name, p.payout_method, p.payout_handle, COALESCE(SUM(c.amount), 0) AS balance
       FROM partners p JOIN commissions c ON c.partner_id = p.id AND c.status = 'payable'
      WHERE p.type = 'partner' GROUP BY p.id ORDER BY balance DESC`,
  ).all<Omit<PayoutLine, "due">>();
  return rows.results.map((r) => ({ ...r, due: r.balance >= t.payoutMin }));
}

/** Garrab paid a partner by hand: needs the InstaPay / Vodafone Cash reference. Moves its payable balance to paid. */
export async function markPaid(env: Env, partnerId: string, reference: string, actor: string, now = new Date()): Promise<{ ok: boolean; error?: string; total?: number }> {
  if (reference.trim().length < 4) return { ok: false, error: "reference_required" };
  const t = await partnerTerms(env);
  const p = await env.DB.prepare("SELECT id, name, payout_method FROM partners WHERE id = ? AND type = 'partner'").bind(partnerId).first<{ id: string; name: string; payout_method: string | null }>();
  if (!p) return { ok: false, error: "not_found" };
  const ids = await env.DB.prepare("SELECT id, amount FROM commissions WHERE partner_id = ? AND status = 'payable'").bind(partnerId).all<{ id: string; amount: number }>();
  const total = ids.results.reduce((s, r) => s + r.amount, 0);
  if (total < t.payoutMin) return { ok: false, error: "under_minimum" };
  const payoutId = ulid();
  const at = now.toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO payouts (id, partner_id, period, total, method, reference, paid_at, paid_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(
      payoutId,
      partnerId,
      at.slice(0, 7),
      total,
      p.payout_method,
      reference.trim(),
      at,
      actor,
    ),
    ...ids.results.map((r) => env.DB.prepare("UPDATE commissions SET status = 'paid', payout_id = ? WHERE id = ? AND status = 'payable'").bind(payoutId, r.id)),
    env.DB.prepare("INSERT INTO audit_log (id, account_id, actor, action, reason, meta_json) VALUES (?, NULL, ?, 'partner_paid', ?, ?)").bind(
      ulid(),
      actor,
      `Paid ${p.name}`,
      JSON.stringify({ partner: partnerId, total, reference: reference.trim() }),
    ),
  ]);
  return { ok: true, total };
}

/** A manual plus or minus on a partner's balance (reason required, audit-logged). */
export async function adjust(env: Env, partnerId: string, amount: number, reason: string, actor: string, now = new Date()): Promise<{ ok: boolean; error?: string }> {
  if (!Number.isInteger(amount) || amount === 0) return { ok: false, error: "amount" };
  if (reason.trim().length < 3) return { ok: false, error: "reason_required" };
  const at = now.toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO commissions (id, partner_id, kind, amount, status, payable_at, reason) VALUES (?, ?, 'adjust', ?, 'payable', ?, ?)").bind(ulid(), partnerId, amount, at, reason),
    env.DB.prepare("INSERT INTO audit_log (id, account_id, actor, action, reason, meta_json) VALUES (?, NULL, ?, 'partner_adjusted', ?, ?)").bind(
      ulid(),
      actor,
      reason,
      JSON.stringify({ partner: partnerId, amount }),
    ),
  ]);
  return { ok: true };
}

/** Garrab clears a flagged referral (e.g. not really a self-referral): rewards from payments so far are made now. */
export async function clearFlag(env: Env, referralId: string, reason: string, actor: string, now = new Date()): Promise<{ ok: boolean; error?: string }> {
  if (reason.trim().length < 3) return { ok: false, error: "reason_required" };
  const r = await env.DB.prepare("SELECT id, account_id FROM referrals WHERE id = ?").bind(referralId).first<{ id: string; account_id: string }>();
  if (!r) return { ok: false, error: "not_found" };
  await env.DB.batch([
    env.DB.prepare("UPDATE referrals SET flag = NULL WHERE id = ?").bind(r.id),
    env.DB.prepare("INSERT INTO audit_log (id, account_id, actor, action, reason) VALUES (?, ?, ?, 'referral_cleared', ?)").bind(ulid(), r.account_id, actor, reason),
  ]);
  const pays = await env.DB.prepare("SELECT id FROM payments WHERE account_id = ? AND refunded_at IS NULL ORDER BY created_at").bind(r.account_id).all<{ id: string }>();
  for (const p of pays.results) await onPaymentApplied(env, p.id, now);
  return { ok: true };
}

/** A new code from a name: "Sara Ali" → "SARA-4821" (unique). */
export async function newCode(env: Env, name: string): Promise<string> {
  const stem =
    name
      .normalize("NFKD")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "")
      .slice(0, 8) || "GARRAB";
  for (let i = 0; i < 20; i++) {
    const n = crypto.getRandomValues(new Uint16Array(1))[0]! % 10_000;
    const code = `${stem}-${String(n).padStart(4, "0")}`;
    if (!(await env.DB.prepare("SELECT 1 FROM referral_codes WHERE code = ?").bind(code).first())) return code;
  }
  return `${stem}-${ulid().slice(-6)}`;
}

/**
 * The paying brand's own referral code ("Refer a brand, get a month free"), created the first time it's asked for.
 * Only paying brands get one.
 */
export async function clientCode(env: Env, accountId: string): Promise<string | null> {
  const a = await env.DB.prepare("SELECT id, name, email, whatsapp, instagram, website, status FROM accounts WHERE id = ?")
    .bind(accountId)
    .first<{ id: string; name: string; email: string; whatsapp: string | null; instagram: string | null; website: string | null; status: string }>();
  if (!a || !["active", "past_due"].includes(a.status)) return null;
  const existing = await env.DB.prepare("SELECT r.code FROM partners p JOIN referral_codes r ON r.partner_id = p.id AND r.active = 1 WHERE p.account_id = ?")
    .bind(accountId)
    .first<{ code: string }>();
  if (existing) return existing.code;
  const id = ulid();
  const code = await newCode(env, a.name);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO partners (id, type, account_id, name, email, phone, instagram, website, status, decided_at) VALUES (?, 'client', ?, ?, ?, ?, ?, ?, 'approved', strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
    ).bind(id, a.id, a.name, a.email, a.whatsapp, a.instagram, a.website),
    env.DB.prepare("INSERT INTO referral_codes (code, partner_id) SELECT ?, id FROM partners WHERE account_id = ?").bind(code, a.id),
  ]);
  return code;
}
