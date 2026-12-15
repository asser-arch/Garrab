/**
 * Ramadan-Ready Founding Offer (brief: docs/offer-partners/BRIEF.md §1).
 *   - Account created while the offer is open → founding reserved (pricing_lock, setup fee waived).
 *   - Seat #N is given at "pilot live" while seats used < cap; the brand after the last seat gets normal prices.
 *   - A reservation not live within 21 days is released. Cancelled, or unpaid long enough to be archived
 *     (suspended 30+ days), loses founding status for good.
 *   - The offer closes by itself at ends_at or when the last seat is taken; existing founding brands keep it.
 * Prices come only from priceFor (packages/shared/src/pricing.ts).
 */
import { FOUNDING_2027, priceFor, type FoundingTerms, type Price, type PriceFacts } from "@garrab/shared/pricing";
import type { PaidPlanId } from "@garrab/shared/plans";
import type { Env } from "../env.js";
import { ulid } from "../lib/crypto.js";
import { alert } from "../lib/ops.js";
import { addDays, addMonths } from "./dates.js";

export const FOUNDING_CODE = "founding_2027";
const RESERVE_DAYS = 21;

export interface OfferRow {
  id: string;
  code: string;
  name: string;
  starts_at: string;
  ends_at: string;
  seat_cap: number;
  active: number;
  terms_json: string;
  copy_json: string;
}

export interface OfferState {
  id: string;
  code: string;
  name: string;
  startsAt: string;
  endsAt: string;
  seatCap: number;
  seatsUsed: number;
  seatsLeft: number;
  /** Accepting new founding brands right now. */
  open: boolean;
  terms: FoundingTerms;
  copy: Record<string, string>;
}

function parseTerms(json: string): FoundingTerms {
  try {
    const t = JSON.parse(json) as FoundingTerms;
    if (t && typeof t.introMonths === "number" && t.intro && typeof t.lifetimeDiscountBp === "number") return t;
  } catch {
    /* fall through */
  }
  return FOUNDING_2027;
}

export async function offerState(env: Env, now = new Date(), code = FOUNDING_CODE): Promise<OfferState | null> {
  const o = await env.DB.prepare("SELECT * FROM offers WHERE code = ?").bind(code).first<OfferRow>();
  if (!o) return null;
  const used = (await env.DB.prepare("SELECT COUNT(*) AS n FROM accounts WHERE offer_id = ? AND founding_seat_number IS NOT NULL").bind(o.id).first<{ n: number }>())?.n ?? 0;
  const t = now.toISOString();
  let copy: Record<string, string> = {};
  try {
    copy = JSON.parse(o.copy_json) as Record<string, string>;
  } catch {
    /* keep empty */
  }
  return {
    id: o.id,
    code: o.code,
    name: o.name,
    startsAt: o.starts_at,
    endsAt: o.ends_at,
    seatCap: o.seat_cap,
    seatsUsed: used,
    seatsLeft: Math.max(0, o.seat_cap - used),
    open: o.active === 1 && t >= o.starts_at && t <= o.ends_at && used < o.seat_cap,
    terms: parseTerms(o.terms_json),
    copy,
  };
}

/** Terms for an account's own founding offer (null if it has none). */
export async function termsFor(env: Env, offerId: string | null | undefined): Promise<FoundingTerms | null> {
  if (!offerId) return null;
  const o = await env.DB.prepare("SELECT terms_json FROM offers WHERE id = ?").bind(offerId).first<{ terms_json: string }>();
  return o ? parseTerms(o.terms_json) : null;
}

/** Paid plan months so far (pilot not counted). The next month to bill is this + 1. */
export async function paidMonths(env: Env, accountId: string): Promise<number> {
  const r = await env.DB.prepare("SELECT COALESCE(SUM(COALESCE(months, 1)), 0) AS n FROM invoices WHERE account_id = ? AND kind = 'plan' AND status = 'paid'")
    .bind(accountId)
    .first<{ n: number }>();
  return r?.n ?? 0;
}

export interface FoundingFacts extends PriceFacts {
  id: string;
  offer_id?: string | null;
  founding_seat_number?: number | null;
}

/** Price of one month for this account; `cycle` defaults to its next unpaid month. */
export async function accountPrice(env: Env, a: FoundingFacts, plan: PaidPlanId, cycle?: number): Promise<Price & { cycle: number }> {
  const c = cycle ?? (await paidMonths(env, a.id)) + 1;
  return { ...priceFor(a, plan, c, await termsFor(env, a.offer_id)), cycle: c };
}

/** At account creation: reserve founding status if the offer is open. */
export async function reserveFounding(env: Env, accountId: string, now = new Date()): Promise<boolean> {
  const o = await offerState(env, now);
  if (!o?.open) return false;
  const r = await env.DB.prepare(
    "UPDATE accounts SET pricing_lock = ?, offer_id = ?, setup_fee_due = 0 WHERE id = ? AND pricing_lock IS NULL AND founding_lost_at IS NULL AND monthly_price IS NULL",
  )
    .bind(o.code, o.id, accountId)
    .run();
  return r.meta.changes === 1;
}

/**
 * At "pilot live": turn the reservation into seat #N, atomically, while seats are left. No seat left → normal
 * prices (the brand sees it on its billing page before paying). Returns the seat number or null.
 */
export async function claimSeat(env: Env, accountId: string): Promise<number | null> {
  const a = await env.DB.prepare("SELECT name, offer_id, pricing_lock, founding_seat_number, founding_lost_at FROM accounts WHERE id = ?")
    .bind(accountId)
    .first<{ name: string; offer_id: string | null; pricing_lock: string | null; founding_seat_number: number | null; founding_lost_at: string | null }>();
  if (!a?.offer_id || !a.pricing_lock || a.founding_lost_at) return null;
  if (a.founding_seat_number) return a.founding_seat_number;
  const cap = (await env.DB.prepare("SELECT seat_cap FROM offers WHERE id = ?").bind(a.offer_id).first<{ seat_cap: number }>())?.seat_cap ?? 0;
  // One statement: D1 runs writes one at a time, so two brands can never take the same last seat.
  await env.DB.prepare(
    `UPDATE accounts SET founding_seat_number = (SELECT COALESCE(MAX(founding_seat_number), 0) + 1 FROM accounts WHERE offer_id = ?1)
      WHERE id = ?2 AND founding_seat_number IS NULL
        AND (SELECT COUNT(*) FROM accounts WHERE offer_id = ?1 AND founding_seat_number IS NOT NULL) < ?3`,
  )
    .bind(a.offer_id, accountId, cap)
    .run();
  const seat = (await env.DB.prepare("SELECT founding_seat_number AS n FROM accounts WHERE id = ?").bind(accountId).first<{ n: number | null }>())?.n ?? null;
  if (seat) {
    await audit(env, accountId, "system", "founding_seat", `Founding brand #${seat}`);
    return seat;
  }
  await env.DB.prepare("UPDATE accounts SET pricing_lock = NULL, offer_id = NULL WHERE id = ?").bind(accountId).run();
  await audit(env, accountId, "system", "founding_full", "All founding seats were taken when the pilot went live: normal prices");
  await alert(env, "needs_review", accountId, `${a.name} went live after all ${cap} founding seats were taken, so it gets normal prices.`);
  return null;
}

/** Admin: give or take away founding status (reason required, logged). */
export async function setFounding(env: Env, accountId: string, on: boolean, reason: string, actor: string): Promise<{ ok: boolean; error?: string }> {
  if (!reason.trim()) return { ok: false, error: "reason_required" };
  if (on) {
    const o = await offerState(env);
    if (!o) return { ok: false, error: "no_offer" };
    const a = await env.DB.prepare("SELECT pilot_started_at, monthly_price FROM accounts WHERE id = ?").bind(accountId).first<{ pilot_started_at: string | null; monthly_price: number | null }>();
    if (!a) return { ok: false, error: "not_found" };
    await env.DB.prepare("UPDATE accounts SET pricing_lock = ?, offer_id = ?, founding_lost_at = NULL, setup_fee_due = 0 WHERE id = ?").bind(o.code, o.id, accountId).run();
    // Granted by hand: the seat is given even if the public count is full (Garrab's decision).
    if (a.pilot_started_at)
      await env.DB.prepare(
        "UPDATE accounts SET founding_seat_number = (SELECT COALESCE(MAX(founding_seat_number), 0) + 1 FROM accounts WHERE offer_id = ?1) WHERE id = ?2 AND founding_seat_number IS NULL",
      )
        .bind(o.id, accountId)
        .run();
  } else {
    await env.DB.prepare("UPDATE accounts SET pricing_lock = NULL, offer_id = NULL, founding_seat_number = NULL, founding_lost_at = NULL WHERE id = ?").bind(accountId).run();
  }
  await audit(env, accountId, `admin:${actor}`, on ? "founding_granted" : "founding_removed", reason.trim());
  return { ok: true };
}

/** Daily: release reservations not live in 21 days; take founding status from cancelled or archived brands. */
export async function foundingSweep(env: Env, now = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - RESERVE_DAYS * 86_400_000).toISOString();
  const stale = await env.DB.prepare(
    "SELECT id FROM accounts WHERE pricing_lock IS NOT NULL AND founding_seat_number IS NULL AND pilot_started_at IS NULL AND created_at < ? LIMIT 200",
  )
    .bind(cutoff)
    .all<{ id: string }>();
  for (const r of stale.results) {
    await env.DB.prepare("UPDATE accounts SET pricing_lock = NULL, offer_id = NULL WHERE id = ? AND founding_seat_number IS NULL").bind(r.id).run();
    await audit(env, r.id, "system", "founding_released", `Not live within ${RESERVE_DAYS} days of sign-up`);
  }
  // Suspended for non-payment more than 30 days = archived (BILLING.archiveAfterDays).
  const lost = await env.DB.prepare(
    "SELECT id, name FROM accounts WHERE pricing_lock IS NOT NULL AND founding_lost_at IS NULL AND status IN ('cancelled','archived') LIMIT 200",
  ).all<{ id: string; name: string }>();
  for (const r of lost.results) {
    await env.DB.prepare("UPDATE accounts SET founding_lost_at = ? WHERE id = ?").bind(now.toISOString(), r.id).run();
    await audit(env, r.id, "system", "founding_lost", "Cancelled, or unpaid for more than 30 days after suspension");
  }
}

async function audit(env: Env, accountId: string, actor: string, action: string, reason: string): Promise<void> {
  await env.DB.prepare("INSERT INTO audit_log (id, account_id, actor, action, reason) VALUES (?, ?, ?, ?, ?)").bind(ulid(), accountId, actor, action, reason).run();
}

export interface FoundingSummary {
  seat: number | null;
  /** Next month to pay. */
  next: Price & { cycle: number };
  /** Price from the first month after the founding months. */
  after: Price;
  introMonths: number;
  /** Lifetime discount after the founding months, in %. */
  pct: number;
  /** First day of the month the founding price ends (null until the first paid month sets the dates). */
  changesOn: string | null;
  /** One plain sentence for emails and the portal. */
  note: string;
}

const egp = (p: number): string => `${(p / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })} EGP`;

/** What a founding brand pays now and later, with the date it changes. Null if not a founding brand. */
export async function foundingSummary(
  env: Env,
  a: FoundingFacts & { paid_through?: string | null },
  plan: PaidPlanId,
): Promise<FoundingSummary | null> {
  const terms = await termsFor(env, a.offer_id);
  if (!terms || !a.pricing_lock || a.founding_lost_at) return null;
  const paid = await paidMonths(env, a.id);
  const next = { ...priceFor(a, plan, paid + 1, terms), cycle: paid + 1 };
  const after = priceFor(a, plan, terms.introMonths + 1, terms);
  let changesOn: string | null = null;
  if (a.paid_through && paid >= 1 && paid < terms.introMonths) changesOn = addMonths(addDays(a.paid_through, 1), terms.introMonths - paid);
  const pct = terms.lifetimeDiscountBp / 100;
  const note =
    next.kind === "founding_intro"
      ? `As a founding brand you pay ${egp(next.amount)} a month for your first ${terms.introMonths} paid months${changesOn ? ` (until ${addDays(changesOn, -1)})` : ""}, then ${egp(after.amount)} a month: ${pct}% off for as long as you stay.`
      : `As a founding brand you pay ${egp(next.amount)} a month: ${pct}% off the list price for as long as you stay.`;
  return { seat: a.founding_seat_number ?? null, next, after, introMonths: terms.introMonths, pct, changesOn, note };
}

/** One sentence for the welcome and pilot-live emails (null if not founding). */
export async function foundingLine(env: Env, accountId: string): Promise<string | null> {
  const a = await env.DB.prepare(
    "SELECT id, plan_id, target_plan_id, paid_through, monthly_price, pricing_lock, founding_lost_at, offer_id, founding_seat_number FROM accounts WHERE id = ?",
  )
    .bind(accountId)
    .first<FoundingFacts & { plan_id: string; target_plan_id: string | null; paid_through: string | null }>();
  if (!a) return null;
  const plan: PaidPlanId = a.plan_id === "growth" || (a.plan_id !== "starter" && a.target_plan_id === "growth") ? "growth" : "starter";
  const s = await foundingSummary(env, a, plan);
  if (!s) return null;
  return `${s.seat ? `You're founding brand #${s.seat}.` : "You're one of our founding brands."} Setup is free. ${s.note}`;
}
