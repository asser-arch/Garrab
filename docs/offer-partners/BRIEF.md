# Garrab: Founding offer + Partners (affiliate) program, build brief for Claude Code

This extends the existing Garrab codebase (Cloudflare Workers + Hono + D1; apps: `site`, `portal`, `admin`, `api`; Resend email; billing ledger with Paymob/Manual providers and the kill switch; onboarding state machine; the Outreach module). Read the main build brief and the Outreach brief first.

Two things to build:
1. **The "Ramadan-Ready Founding Offer"**, shown and applied everywhere a brand sees a price or signs up.
2. **Garrab Partners**, an affiliate and client-referral program with tracking, commissions and payouts, run from my admin.

---

## 0. How to work

1. **Read before you write.** Find every place prices, plans, sign-up and invoices live today (site pricing section, `/start` form, onboarding emails, portal billing page, invoice generation, admin account page, Outreach module). List them in `OFFER_PARTNERS_PLAN.md` with what you will change in each, and wait for my OK before migrations.
2. **One source of truth for prices.** No hard-coded prices anywhere. All prices, offer terms and commission rates come from D1 settings tables (sections 1.3 and 2.3). If you find hard-coded prices, replace them with the shared price function.
3. **Money in integer piastres** (EGP × 100). No floats.
4. Migrations additive and reversible. Every change to an offer, rate, commission or payout is in `audit_log`.
5. **VERIFY** anything about payment providers in the current docs, and record it in `DECISIONS.md`.

---

## 1. Founding offer

### 1.1 Terms (store as settings, editable in admin)

| Setting | Value |
|---|---|
| Name | Ramadan-Ready Founding Offer |
| Eligible | New brands whose account is created (sign-up or admin invite) between the offer start and **31 January 2027, 23:59 Africa/Cairo** |
| Cap | First **30** brands that reach "pilot live". When 30 is reached the offer closes automatically, even before the deadline |
| Setup fee | **0 EGP** (normally 1,500) |
| Pilot | Free 14 days on 10 products, no card (unchanged) |
| Months 1–3 after the pilot | Starter **3,500 EGP**, Growth **6,000 EGP** |
| Month 4 onwards | Normal price minus **10%** for as long as the account stays active: Starter **4,500 EGP**, Growth **7,650 EGP** |
| Extra previews | Normal price (800 EGP per 100), no discount |
| Plan change | Upgrading from Starter to Growth keeps the founding status and uses the Growth founding prices for the remaining months |
| Lapse | If an account is cancelled, or suspended for non-payment for more than 30 days, it loses founding status. A returning brand pays normal prices |

### 1.2 How it is applied

- When an account is created during the offer window and the cap is not reached, set `accounts.pricing_lock` = `founding_2027` with the locked prices and `founding_seat_number` (1–30). Seats are counted at "pilot live", not at sign-up; reserve a seat at sign-up and release it if the brand never goes live within 21 days.
- One shared function `priceFor(account, plan, cycleNumber)` returns the amount for any billing cycle. Invoices, portal, emails and admin all call it.
- Invoice lines show the normal price, then a separate discount line ("Founding offer: month 2 of 3"), then the total. The brand always sees what they save and when it ends.
- 14 days before month 4, email the brand: "Your founding price of X ends on [date]; from then you pay Y (your 10% lifetime discount)."
- Accounts created after the offer closes get normal prices. Nothing about existing founding accounts changes when the offer closes.
- The seat counter shown publicly ("X of 30 founding spots left") is computed live from D1, never a fixed number. Hide the counter if more than 25 spots are left (show only the deadline), so it never looks empty.

### 1.3 Data

- `offers`: id, code (`founding_2027`), name, starts_at, ends_at, seat_cap, seats_used (computed), active, terms_json (prices, discount, setup), created_at.
- `accounts`: add `pricing_lock` (nullable), `founding_seat_number` (nullable), `offer_id` (nullable), `founding_lost_at` (nullable).

### 1.4 Show it everywhere (all copy editable in admin, in English and Egyptian Arabic)

1. **Marketing site:** a top banner while the offer is active ("Ramadan-Ready: free setup and founding prices for the first 30 brands, until 31 Jan"); the pricing section shows normal prices crossed through, founding prices, the 10% lifetime line and the deadline; the banner disappears automatically when the offer closes.
2. **`/start` sign-up:** an offer box above the form with the deadline and live seat count; a "Partner or referral code" field (section 2); the summary at the end shows exactly what they will pay in months 1–3 and from month 4.
3. **Onboarding emails:** welcome, pilot-live and pilot-ending emails mention the founding price and its end date for founding accounts.
4. **Brand portal, billing page:** a "Founding brand #N" badge, the current price, the price from month 4, and the date it changes.
5. **Invoices and payment links:** discount line as in 1.2.
6. **Admin:** an Offers page (edit terms, start/stop, seats used, list of founding brands); a founding badge on account pages; a filter in the accounts list.
7. **Outreach module:** templates get a `{offer_line}` placeholder that is filled while the offer is active and empty after it closes; a lead created after the offer ends never gets offer text.

### 1.5 Edge cases to handle and test

- Brand signs up 31 Jan 23:58 and goes live 5 Feb: eligible (account created in window), if a seat is free.
- 31st brand goes live: gets normal prices; the brand sees this before paying.
- Founding brand pauses for 20 days, then pays: keeps status. 31 days: loses it.
- Admin manually grants or removes founding status on one account (reason required, audit-logged).

---

## 2. Garrab Partners (affiliate program)

### 2.1 Two kinds of referrer

1. **Partners:** outside people who bring brands (web developers, agencies, photographers, consultants, creators). Paid cash commission.
2. **Client referrers:** existing paying brands. Rewarded with free months (account credit), not cash.

### 2.2 Partner terms (settings, editable in admin)

| Setting | Value |
|---|---|
| Commission | **20%** of every amount the referred brand actually pays (subscription and extra previews; not setup fees), for **12 months** from the brand's first paid invoice |
| Higher rate | **25%** on new invoices once the partner has **5 or more** referred brands currently paying |
| When it becomes payable | When the brand's payment is confirmed in the ledger, plus a **7-day hold** |
| Refunds | A refunded or reversed payment cancels its commission; if already paid out, deduct it from the next payout |
| Payouts | Monthly, on the 5th, by InstaPay or Vodafone Cash (manual transfer by me, recorded in admin). Minimum **500 EGP**; smaller balances roll over |
| Founding offer | Commission is on the amount actually paid (for example 20% of 3,500) |
| Attribution | Link `garrabb.com/start?ref=CODE` sets a first-party cookie for **60 days**; a code typed in `/start` overrides the cookie. The partner is locked to the account at account creation and cannot be changed later except by me in admin (reason required) |
| Self-referral | Blocked: a partner cannot refer a brand whose email, phone, Instagram handle or website domain matches the partner's own. Flag for my review, do not auto-approve |
| Conduct | No spam or mass DMs, no promises of sales numbers or exact fit, no paid ads on the "Garrab" name, no fake reviews. Breaking these ends the partnership; unpaid commission on affected brands is forfeited |

### 2.3 Client referral terms

- A paying brand gets its own code (for example the brand's name + `-REF`).
- When a brand it referred pays its **first** invoice, the referrer gets **one month free**: a credit equal to its current monthly price, applied to its next invoice. Credits stack and never turn into cash. A referrer who leaves loses unused credits.
- Client referral rewards and partner commissions never both apply to the same new brand: the code locked at sign-up decides.

### 2.4 Data

- `partners`: id, type (`partner` | `client`), account_id (for client referrers), name, email, phone, payout_method (`instapay` | `vodafone_cash`), payout_handle, status (`applied` | `approved` | `paused` | `ended`), rate_tier, agreement_accepted_at, agreement_version, created_at.
- `referral_codes`: code (unique, uppercase, 4–16 chars), partner_id, active.
- `referrals`: id, partner_id, code, account_id (nullable until created), lead_id (nullable, links to Outreach), source (`link` | `code_typed` | `admin`), status (`clicked` | `signed_up` | `pilot_live` | `paying` | `churned` | `rejected`), locked_at, first_paid_at, commission_ends_at.
- `commissions`: id, partner_id, referral_id, payment_id, base_amount, rate_bps, amount, status (`pending_hold` | `payable` | `paid` | `cancelled`), payable_at, payout_id.
- `payouts`: id, partner_id, period, total, method, reference (transfer number), paid_at, paid_by.
- `referral_credits`: id, partner_id (client type), account_id, amount, reason, applied_invoice_id.
- `referral_clicks`: code, ts, landing path, user-agent hash only (no IP stored beyond rate limiting).

### 2.5 Screens

1. **Public `/partners` page** (site): who it is for, how much they can earn (example: one Starter brand ≈ 1,000 EGP a month for 12 months), how it works in 3 steps, the conduct rules, FAQ, and an application form (name, email, phone, what you do, which brands you work with, payout method). Submitting creates a `partners` row with status `applied` and alerts me on Telegram.
2. **Partner portal** (magic-link login, reuse the brand portal's auth): your code and link with copy buttons, a QR code for the link, the partner kit downloads (posters, explainer video, ad videos, one-pager), a list of your referred brands with **name and stage only** (no usage, no invoices), earnings (pending, payable, paid), payout history, and your agreement.
3. **Admin, Partners section:** applications to approve or reject (approval generates the code and sends the welcome email with the agreement); partner list with referred brands, conversion and earnings; a commission ledger; the monthly **Payout run** page listing who is owed what, with a "Mark paid" button that asks for the transfer reference; manual adjustments (reason required); settings for rates and terms.
4. **Brand portal:** a "Refer a brand, get a month free" card with the brand's referral code and link, and its credits.

### 2.6 Hooks into existing flows

- `/start` and admin "Invite brand" accept a code; attribution is stored on the account at creation.
- Billing: when a payment is confirmed in the ledger, create commission rows (or a referral credit) in the same transaction as the payment record. Refund or reversal → cancel or claw back.
- Kill switch: a suspended brand's unpaid invoices create no commission.
- Outreach module: `leads.source = affiliate` and `leads.partner_id` when a partner submits a lead or a brand arrives through a code; the lead page shows the partner. Partners can submit a lead from their portal (brand name, Instagram, contact): it runs the Outreach duplicate check, and if the brand already exists the partner sees "already in our pipeline" with no other details.
- Daily digest (Telegram): new partner applications, new referred sign-ups, commissions that became payable, and the payout total due on the 5th.

### 2.7 Emails (Resend, branded, English and Egyptian Arabic)

Partner: application received; approved with code, link and agreement; a referred brand went live; first commission earned; monthly statement; payout sent. Client referrer: your code; you earned a free month.

---

## 3. Tests (must pass)

1. Founding: brand 30 gets founding prices, brand 31 does not; months 1–3, month 4 and month 13 invoices are correct for Starter and Growth; upgrade mid-offer; 31-day suspension removes the status.
2. Attribution: a link click then a typed code → the typed code wins; a cookie older than 60 days is ignored; self-referral is flagged.
3. Commission: a 3,500 EGP payment → 700 EGP pending, payable 7 days later; a refund cancels it; a partner with 5 paying brands earns 25% on the next invoices only; nothing is created after 12 months from the first paid invoice.
4. Payout: balances under 500 EGP roll over; Mark paid needs a reference and moves the commissions to `paid`.
5. Client referral: credit appears when the referred brand's first invoice is paid and is applied to the referrer's next invoice.
6. Copy: when the offer is closed, no page, email or outreach template mentions it.

## 4. Phases and "done when"

1. **Plan:** `OFFER_PARTNERS_PLAN.md` approved. *Done when:* every price location is listed.
2. **Offer engine:** settings, `priceFor`, pricing lock, seats, invoice lines, emails. *Done when:* tests in section 3 item 1 pass.
3. **Offer everywhere:** site banner and pricing, `/start`, portal billing, admin Offers page, outreach placeholder. *Done when:* closing the offer in admin removes it everywhere within one minute.
4. **Partners core:** tables, codes, attribution, commissions from ledger events, client credits. *Done when:* tests 2, 3 and 5 pass.
5. **Partner screens:** `/partners` page and application, partner portal, admin Partners section and payout run, brand portal referral card, emails, Telegram digest. *Done when:* I can approve a partner, a test brand signs up through their link, pays, and the commission shows in both portals and in the payout run.

## 5. What I will provide

The offer and partner copy in English and Arabic (drafts are in `docs/offer-partners/`), the partner agreement text after a quick legal check, the partner kit files, and my InstaPay/Vodafone Cash details for the payout records. If anything is missing, use the drafts and mocks and keep going.
