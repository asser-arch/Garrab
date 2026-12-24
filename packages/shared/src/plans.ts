/**
 * THE single source of prices, limits and billing rules.
 * Never hard-code any of these values anywhere else in the codebase.
 *
 * Money is in integer piastres (1 EGP = 100 piastres) so the ledger never rounds.
 */

export const CURRENCY = "EGP" as const;
export const TIMEZONE = "Africa/Cairo" as const;

/** Convert whole EGP to piastres. */
export const egp = (pounds: number): number => Math.round(pounds * 100);

export type PlanId = "pilot" | "starter" | "growth";

export interface Plan {
  readonly id: PlanId;
  readonly name: string;
  /** Price per billing month in piastres. 0 for the free pilot. */
  readonly monthlyPrice: number;
  /** Previews included per cycle (per month, or per pilot for the pilot). */
  readonly includedPreviews: number;
  /** Maximum products that can be live at once. null = no limit (a per-brand limit can still be set in the admin). */
  readonly maxProducts: number | null;
  /** Size advisor (size chart maths, or an AI estimate without a chart). */
  readonly sizeFinder: boolean;
  /** Can buy extra preview packs. */
  readonly extraPacks: boolean;
}

export const PLANS: Readonly<Record<PlanId, Plan>> = {
  pilot: {
    id: "pilot",
    name: "Founding pilot",
    monthlyPrice: 0,
    includedPreviews: 300,
    maxProducts: 10, // up to 10 products in a pilot (Asser, 3 Dec 2026; was unlimited from 18 Nov). Paid plans: no limit
    sizeFinder: false,
    extraPacks: false,
  },
  starter: {
    id: "starter",
    name: "Starter",
    monthlyPrice: egp(5000), // Asser, 15 Nov: Pitch Deck and Pilot Proposal prices
    includedPreviews: 250,
    // Asser, 14 Nov: no product limit on paid plans; previews are the limit.
    maxProducts: null,
    sizeFinder: true, // Asser, 24 Dec 2026: the size advisor is in Starter and Growth
    extraPacks: true,
  },
  growth: {
    id: "growth",
    name: "Growth",
    monthlyPrice: egp(8500), // Asser, 15 Nov: Pitch Deck and Pilot Proposal prices
    includedPreviews: 600,
    // Asser, 14 Nov: no product limit on paid plans; previews are the limit.
    maxProducts: null,
    sizeFinder: true,
    extraPacks: true,
  },
};

/** Plans a brand can pay for (the pilot is free and time-limited). */
export const PAID_PLAN_IDS = ["starter", "growth"] as const satisfies readonly PlanId[];
export type PaidPlanId = (typeof PAID_PLAN_IDS)[number];

export const SETUP_FEE = egp(1500);

/**
 * Ramadan-Ready Founding Offer defaults (Asser, 15 Dec 2026). The live terms are stored in D1 (`offers`) and
 * edited in the admin; these are the starting values. Founding months: Starter 3,500, Growth 6,000; then the
 * list price less 10% for as long as the brand stays. Setup fee waived.
 */
export const FOUNDING_2027_DEFAULT = {
  introMonths: 3,
  intro: { starter: egp(3500), growth: egp(6000) },
  lifetimeDiscountBp: 1000,
} as const;

export const EXTRA_PACK = {
  previews: 100,
  price: egp(800),
} as const;

export const PILOT = {
  days: 14,
  maxProducts: PLANS.pilot.maxProducts,
  previews: PLANS.pilot.includedPreviews,
  setupFee: 0,
  cardRequired: false,
  /** Pilot clock emails, by day number after pilot_live (day 1 = first day). */
  emailDays: { welcome: 1, checkIn: 7, report: 10, endingSoon: 12, results: 14 },
} as const;

/** Garrab's company line and contact (shown in footers, emails, invoices and the sign-up page). */
export const COMPANY = {
  poweredBy: "Powered by Infinisync by Arotech",
  name: "Infinisync by Arotech",
  url: "https://www.theinfinisync.com",
  /** Garrab logo for emails (PNG: Gmail and Outlook don't show SVG). Light and dark-background versions. */
  emailLogo: "https://app.garrabb.com/email-logo.png",
  emailLogoDark: "https://app.garrabb.com/email-logo-dark.png",
  /** WhatsApp for "Talk to us" (international format, digits only). */
  whatsapp: "201009110001",
  /** Garrab Partners: replies to partner emails go here (the address on the partner one-pager). */
  partnerEmail: "asser@theinfinisync.com",
  /** The partner area on the landing page (one link for everything: apply, sign in, dashboard). */
  partnersUrl: "https://garrabb.com/#partners",
} as const;

/**
 * Card payments through Paymob (pending Paymob's merchant review, 25 Nov 2026). Asser's decision (25 Nov):
 * list prices stay the same; card payments are NOT surcharged. Garrab absorbs the fee and the admin
 * dashboard shows it (revenue, Paymob fees, net) so margins are on real money. InstaPay and bank transfer
 * stay free and are offered first. Fee is on the transaction value before tax; Paymob may add VAT on its fee.
 */
export const PAYMOB_FEE = { percentBp: 275, fixed: egp(3) } as const;

/** Paymob's fee on one card payment (piastres). */
export function paymobFee(amount: number): number {
  return Math.round((amount * PAYMOB_FEE.percentBp) / 10_000) + PAYMOB_FEE.fixed;
}

export const BILLING = {
  /** Invoice is created this many days before the due date (= paid_through). */
  invoiceLeadDays: 7,
  /** Days after the due date during which the widget keeps working (status past_due). */
  graceDays: 5,
  /** Reminder days relative to the due date (0 = due date). */
  reminderOffsetsDays: [0, 1, 3, 5],
  /** Suspended this many days → archived. Data is also kept this long after pilot expiry. */
  archiveAfterDays: 30,
  /** Billing period length. */
  periodMonths: 1,
  /** VAT in basis points (1400 = 14%). 0 until the accountant confirms; shown only if > 0. */
  vatRateBp: 0,
  invoicePrefix: "GRB",
} as const;

export const USAGE = {
  /** Warn the brand at these fractions of included previews. */
  warnAt: [0.8, 1.0],
  /** At 100% previews pause until the next cycle or a paid extra pack. Never on credit. */
  pauseAtFraction: 1.0,
} as const;

export const CAPS = {
  /** Per-account daily cap on shoppers' AI calls = this multiple of the account's average daily allowance
   *  (pilot: 300 / 14 days × 5 = 108 a day). Hitting it stops previews until midnight; it never pauses the account. */
  perAccountDailyMultiple: 5,
  /** How many products the automatic first pick selects for testing (also the pilot limit). */
  autoSelectProducts: 10,
  /** Global daily AI spend cap in USD. Overridable in settings. */
  globalDailyUsd: 50,
  /** Brands with more products than this get 1 test preview per product instead of 2 (Asser, 19 Nov). */
  singleTestPreviewAbove: 15,
  /** Budget for automatic product quality tests, per account per rolling 30 days, in USD. */
  onboardingTestBudgetUsd: 3,
} as const;

/** Account statuses in which the widget and AI calls are allowed. */
export const SERVING_STATUSES = ["pilot", "active", "past_due"] as const;

export const TIMINGS = {
  ctxTokenMinutes: 10,
  magicLinkMinutes: 15,
  /** Brands stay signed in this long; renewed whenever they use the portal (Asser, 15 Nov). */
  portalSessionDays: 60,
  /** Wrong sign-in code attempts before that code stops working. */
  signInCodeAttempts: 5,
  /** Widget keeps /v1/config in memory at most this long (never localStorage). */
  widgetConfigTtlSeconds: 30,
  /** Per-instance server cache of account status. */
  statusCacheSeconds: 15,
  /** Onboarding step older than this → stuck detector. */
  stuckAfterHours: 48,
  /** No install detected this long after approval → reminder. */
  installReminderHours: 48,
} as const;

export const PHOTO = {
  maxBytes: 8 * 1024 * 1024,
  acceptedMime: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"],
  /** Long side after in-browser re-encode. */
  maxSidePx: 1600,
} as const;

export function getPlan(id: PlanId): Plan {
  return PLANS[id];
}

/** Average daily allowance used for the per-account daily cap. */
export function dailyCap(plan: Plan): number {
  const days = plan.id === "pilot" ? PILOT.days : 30;
  return Math.ceil((plan.includedPreviews / days) * CAPS.perAccountDailyMultiple);
}

/** A per-brand limit this high means "no limit" (set from the admin: "Set product limit" → none). */
export const NO_PRODUCT_LIMIT = 10_000;

/** A brand's product limit: its own limit if Asser set one, else the plan's. null = no limit. */
export function productLimit(planId: PlanId, override: number | null | undefined): number | null {
  const limit = override ?? PLANS[planId].maxProducts;
  return limit !== null && limit >= NO_PRODUCT_LIMIT ? null : limit;
}

/** Support chat (portal ↔ admin). The bot answers until a person from Garrab replies. */
export const SUPPORT = {
  /** Automatic replies per conversation before only a person answers. */
  botReplies: 3,
  /** After Garrab support replies, the bot stays quiet this long (the person is handling it). */
  quietHoursAfterReply: 12,
  /** A conversation "starts again" (bot may answer again) after this long without messages. */
  newConversationHours: 12,
  maxMessageChars: 2000,
  /** Brand messages per hour (spam guard). */
  brandMessagesPerHour: 30,
  /** Don't email the brand about every reply: at most one "support replied" email per this many minutes. */
  replyEmailEveryMinutes: 30,
  handoff: { en: "Someone from Garrab's support team will be here shortly.", ar: "سيكون أحد أفراد فريق دعم جرّاب معك قريبًا." },
} as const;

/**
 * Garrab Partners (offer brief §2). Commission on what referred brands actually pay (subscription and extra
 * previews, never the setup fee), for 12 months from their first paid invoice. Defaults; Garrab can change the
 * rates in the admin (audit-logged), and a change applies to new invoices only.
 */
export const PARTNERS_DEFAULT = {
  rateBp: 2000, // 20%
  boostedRateBp: 2500, // 25% once a partner has this many referred brands paying
  boostAtPaying: 5,
  windowMonths: 12,
  holdDays: 7,
  payoutMin: egp(500),
  payoutDay: 5, // monthly, by hand (InstaPay or Vodafone Cash)
  cookieDays: 60,
} as const;
export type PartnerTerms = { -readonly [K in keyof typeof PARTNERS_DEFAULT]: number };
