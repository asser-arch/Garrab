/**
 * What a brand pays for one plan month: the ONLY price function. Invoices, the portal, emails, the admin
 * and the support bot all call it. Money in piastres.
 *
 * Order: the brand's own price set by Garrab (early bird, a deal) → founding offer (months 1–3 at the founding
 * price, then the list price less the lifetime discount) → the list price.
 */
import { FOUNDING_2027_DEFAULT, PLANS, type PaidPlanId } from "./plans.js";

/** Founding offer defaults (the live terms are in D1 and editable in the admin). */
export const FOUNDING_2027: FoundingTerms = FOUNDING_2027_DEFAULT;


/** Founding offer terms (stored in D1 `offers.terms_json`, editable in the admin). */
export interface FoundingTerms {
  /** How many paid months get the founding price. */
  introMonths: number;
  /** Founding price per plan for those months (piastres). */
  intro: Record<PaidPlanId, number>;
  /** Discount on the list price from the month after (basis points, 1000 = 10%). */
  lifetimeDiscountBp: number;
}

export interface PriceFacts {
  monthly_price?: number | null;
  pricing_lock?: string | null;
  founding_lost_at?: string | null;
}

export interface Price {
  /** List price of the plan. */
  list: number;
  /** What the brand pays for this month. */
  amount: number;
  /** list − amount when a founding discount applies (shown as its own invoice line); 0 otherwise. */
  discount: number;
  kind: "list" | "own" | "founding_intro" | "founding_lifetime";
  /** Invoice label for the discount line, or null. */
  label: string | null;
}

export const isFounding = (a: PriceFacts): boolean => !!a.pricing_lock && !a.founding_lost_at;

/** `cycle` = which paid month this is (1 = first paid month after the pilot). */
export function priceFor(a: PriceFacts, plan: PaidPlanId, cycle: number, terms: FoundingTerms | null): Price {
  const list = PLANS[plan].monthlyPrice;
  if (a.monthly_price !== null && a.monthly_price !== undefined) return { list: a.monthly_price, amount: a.monthly_price, discount: 0, kind: "own", label: null };
  if (terms && isFounding(a)) {
    if (cycle <= terms.introMonths) {
      const amount = Math.min(terms.intro[plan], list);
      return { list, amount, discount: list - amount, kind: "founding_intro", label: `Founding offer: month ${cycle} of ${terms.introMonths}` };
    }
    const discount = Math.round((list * terms.lifetimeDiscountBp) / 10_000);
    return { list, amount: list - discount, discount, kind: "founding_lifetime", label: `Founding brand: ${terms.lifetimeDiscountBp / 100}% lifetime discount` };
  }
  return { list, amount: list, discount: 0, kind: "list", label: null };
}
