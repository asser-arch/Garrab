# Founding offer + Garrab Partners: plan (for Asser's OK before any database change)

Brief: `BRIEF.md`. Copy drafts: `MESSAGES.md`. One-pager: `Garrab_Partners_One-Pager.pdf`. Written 15 Dec 2026.
Nothing is built or migrated yet.

## 1. Every place a price lives today, and what changes

| # | Where | Today | Change |
|---|---|---|---|
| 1 | `packages/shared/src/plans.ts` | Single source of list prices: Starter 5,000, Growth 8,500, setup 1,500, extra previews 800/100, pilot terms. | Stays the source of **list prices** (defaults). Offer terms, commission rates and partner terms go in D1 (§3), editable in admin. New shared `priceFor(account, plan, cycle)` is the only way any screen, email or invoice gets an amount. |
| 2 | `apps/api/src/billing/ledger.ts` `monthlyPrice()`, `createInvoice()` | Per-brand `monthly_price` override (Nadiz 2,000) or list price; setup fee if `setup_fee_due`. | Replaced by `priceFor`. Invoice lines become: list price, then a discount line ("Founding offer: month 2 of 3"), then the total. Multi-month invoices get one discount line per month. |
| 3 | `ledger.ts` `applyPayment()` | Records a payment, extends paid-through. | In the same DB batch: create commission rows or a client credit. Credits are applied as a negative line on the next invoice. |
| 4 | Ledger refunds | **Don't exist.** | New admin action **Refund / reverse payment** (reason required). It cancels the payment's commission, or claws it back from the next payout if already paid. |
| 5 | `apps/admin/src/BillByHand.tsx`, `admin.ts` `/invoices` | Hand-made invoices with a custom price. | Pre-filled from `priceFor`, with the discount line shown. A custom price still wins (deals). |
| 6 | `jobs.ts` pilot day-12 email and text | `monthlyPrice()`. | `priceFor`, plus "founding price until [date]". New job: email 14 days before month 4. |
| 7 | `apps/api/src/emails.ts` | Welcome, pilot-live, day-12, results emails; prices in day-12. | Founding lines in welcome, pilot-live and pilot-ending emails. New partner and referral emails (§5.4). |
| 8 | `apps/api/src/routes/portal.ts` `/billing` + `apps/portal/src/pages/Billing.tsx` | Plan name and current price. | "Founding brand #N" badge, current price, price from month 4 and the date it changes, credits, and the "Refer a brand, get a month free" card. |
| 9 | `apps/site/pages/landing.html`, `landing-ar.html` | Prices typed into the HTML (pricing cards, the FAQ, and the data for Google and AI assistants). | The site worker fills prices and the offer at serve time from the API (cached under 1 minute): top banner, crossed-out prices, founding prices, the 10% lifetime line, the deadline, and the seat counter (hidden while more than 25 seats are left). All of it disappears when the offer closes. |
| 10 | `apps/site/pages/start.html` + `start.js`, `apps/api/src/routes/start.ts` | Sign-up form; `referred_by` = slug of the brand try-on page the visitor came from. | Offer box (deadline and seats), a "Partner or referral code" field, the `?ref=` cookie (60 days), and a summary of what they pay in months 1–3 and from month 4. |
| 11 | `apps/api/src/providers/support.ts` (support chat bot) | Prices from `plans.ts`. | Adds the offer while it's active. |
| 12 | `apps/admin/src/main.tsx` dashboard, account page, client list | MRR from `monthly_price`; "Set price". | MRR uses `priceFor`; founding badge and filter; **Offers** page; **Partners** section. |
| 13 | `admin.ts` `/invite` | Invite a brand. | Accepts a referral code; can mark founding. |
| 14 | Invoice PDF (`billing/pdf.ts`) and pay page | Prints `lines_json`. | No change needed: the discount and credit lines print automatically. |
| 15 | Outreach module | **Removed** (14 Dec). | `{offer_line}` and partner-submitted leads become a simple **Partner leads** list (duplicate-checked against existing brands and sign-ups). See question 1. |

## 2. How prices are worked out: `priceFor(account, plan, cycle)`

The rules, in order:
1. If Garrab has set a brand's own monthly price (for example Nadiz at 2,000), that price is used.
2. Otherwise, a founding brand that hasn't lost its status pays:
   - for months 1–3: Starter 3,500 or Growth 6,000;
   - from month 4: list price less 10% (4,500 or 7,650).
3. Otherwise, the brand pays the list price.

- **Month number:** the count of paid plan months so far, plus 1. Pilot days don't count.
- **Upgrading** keeps founding status, and the month count carries on.
- **Setup fee:** founding brands pay 0 (existing `setup_fee_due = 0`).
- **Extra previews:** always 800 per 100.
- **All amounts are in piastres;** no decimals anywhere.

## 3. Database changes (one migration, add-only)

```
offers            id, code UNIQUE ('founding_2027'), name, starts_at, ends_at, seat_cap, active,
                  terms_json {starter:[350000,600000 months 1-3], lifetime_discount_bp:1000, setup:0, months:3},
                  copy_json {banner_en, banner_ar, …}, created_at
accounts          + pricing_lock, founding_seat_number, offer_id, founding_lost_at, referral_code_used, partner_id
partners          id, type (partner|client), account_id, name, email, phone, payout_method (instapay|vodafone_cash),
                  payout_handle, status (applied|approved|paused|ended), rate_tier, about, brands_worked_with,
                  agreement_accepted_at, agreement_version, created_at
referral_codes    code PK (4–16 chars, A–Z 0–9 -), partner_id, active
referrals         id, partner_id, code, account_id, partner_lead_id, source (link|code_typed|admin),
                  status (clicked|signed_up|pilot_live|paying|churned|rejected), flag (self_referral…),
                  locked_at, first_paid_at, commission_ends_at
commissions       id, partner_id, referral_id, payment_id UNIQUE, base_amount, rate_bps, amount,
                  status (pending_hold|payable|paid|cancelled), payable_at, payout_id, clawback_of
payouts           id, partner_id, period, total, method, reference, paid_at, paid_by
referral_credits  id, partner_id, account_id, amount, reason, applied_invoice_id, created_at
referral_clicks   code, ts, path, ua_hash
partner_leads     id, partner_id, brand_name, instagram, contact, status (new|duplicate|contacted|signed_up), account_id
payments          + refunded_at, refund_reason
settings (existing) 'partners' → rate 2000 bp, top rate 2500 bp at 5 paying brands, 12 months, hold 7 days,
                  minimum payout 50000, cookie 60 days; 'client_referral' → one free month
```
The partner portal sign-in reuses the brand portal's sign-in by email code, with a separate session type, so a partner never sees a brand's portal.

## 4. Founding seats

- **Eligibility:** the account is created between the offer start and **31 Jan 2027, 23:59 Cairo time**.
- **A seat is reserved at sign-up** and turns into seat #N at **Pilot live**.
- **A reservation is released** if the brand isn't live within 21 days.
- **Brands go live in order** until 30. The 31st brand is told before paying that it gets normal prices, on the portal billing page and in the day-12 email.
- **The counter** ("X of 30 left") is worked out live, and is hidden while more than 25 seats are left.
- **Losing founding status:** cancelling, or being suspended for not paying for more than 30 days, sets `founding_lost_at`.
- **By hand:** you can grant or remove founding status in the admin; a reason is required and the change is logged.

## 5. Partners

### 5.1 Attribution
- **Link:** `garrabb.com/start?ref=CODE` redirects to `app.garrabb.com/start` and sets a 60-day first-party cookie on `.garrabb.com`.
- **A code typed in the form wins over the cookie.** The partner is locked to the account when the account is created; only you can change it, with a reason.
- **Self-referral:** if the new brand's email, phone, Instagram or website matches the partner's, the referral is flagged for your review and earns nothing until you approve it.
- **Existing try-on page referrals** (`referred_by` = a brand's try-on page) are kept as they are.

### 5.2 Commission
- **Partners earn 20%** of each confirmed payment (plan and extra previews, never the setup fee), for 12 months from the brand's first paid invoice.
- **The rate rises to 25%** on new payments once the partner has 5 or more brands paying at the same time.
- **Payable 7 days after the payment.**
- **If a payment is refunded,** its commission is cancelled, or deducted from the next payout if already paid.
- **No commission** on payments from a suspended brand that are never paid.

### 5.3 Payouts
- **When:** the 5th of each month.
- **Minimum:** 500 EGP; smaller balances roll over.
- **Payout run page:** **Mark paid** requires the transfer reference and moves the commissions to paid.

### 5.4 Client referrals
- **Codes:** each paying brand gets a code, for example `NADIZ-REF`.
- **Reward:** when a brand it referred pays its first invoice, the referrer gets a credit of one month at its own current price. Credits are applied to its next invoice, stack, are never cash, and are lost if it leaves.
- **One reward per new brand:** a partner commission or a client credit, never both.

### 5.5 Screens
- **Public:** the `/partners` page (EN/AR) with an application form. Submitting sends you a Telegram alert.
- **Partner portal:** code, link, QR code, kit downloads, referred brands (name and stage only), earnings, payouts, agreement, and Submit a brand.
- **Admin, Partners section:** applications, partners, the commission ledger, the payout run, adjustments and settings.
- **Brand portal:** the referral card.
- **Emails (EN/AR):**
  - For partners: application received, approved, a referred brand went live, first commission, monthly statement, payout sent.
  - For referring brands: your code, you earned a free month.
- **Daily Telegram digest:** applications, referred sign-ups, commissions that became payable, and the total due on the 5th.

## 6. Verify (payment providers)

| Item | Finding | Effect |
|---|---|---|
| Paymob | Not connected yet (still in merchant review since 25 Nov). | Commissions are created from **our own ledger's confirmed payments** (InstaPay confirmations, payments recorded by hand, and later Paymob), so they don't depend on Paymob. Paymob refund webhooks get wired up when Paymob is connected. |
| InstaPay / Vodafone Cash payouts | Neither has an API for paying out from a business; transfers are done by hand. | The payout run is a checklist: you transfer, then enter the reference. |

## 7. Phases (tests pass and staging works before each goes live)

1. **This plan** → your OK.
2. **Offer engine:** `priceFor`, seats, invoice lines, losing founding status, the month-4 email. Tests from §3.1 of the brief.
3. **Offer everywhere:** landing banner and prices, `/start`, portal billing, admin Offers page, emails, support bot. Done when closing the offer in admin removes it everywhere within 1 minute.
4. **Partners core:** tables, codes, cookie, attribution, commissions, refunds, client credits. Tests 2, 3 and 5.
5. **Partner screens:** `/partners`, partner portal, admin Partners and payout run, referral card, emails, digest. Done when a test partner's brand signs up, pays, and the commission shows in both portals and in the payout run.

## 8. Questions for Asser

1. **Outreach:** it was removed, so where should "partner submits a brand" go? My suggestion is a simple Partner leads list in the admin, duplicate-checked against existing brands. And drop `{offer_line}`?
2. **Offer start date:** from the day it goes live? Should your current pilots that haven't paid yet (Cloud, Yaranasa) get founding prices too? By the brief's rule (account created in the window) they wouldn't.
3. **Brands with their own price** (Nadiz at 2,000): keep their own price. Is that right?
4. **List prices:** keep them in the code as today, with the offer and partner terms editable in the admin? Or must Starter and Growth list prices also be editable in the admin? That's possible, but they're also in your deck and proposals.
5. **Partner agreement text** and the **partner kit files** (posters, videos): until you send them I'll use a short placeholder agreement (marked draft) and an empty kit list.
6. **Contact on the one-pager:** it shows asser@theinfinisync.com. Should partner emails come from `hello@garrabb.com` with replies going to that address?
