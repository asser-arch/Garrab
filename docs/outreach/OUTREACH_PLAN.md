# Outreach module: plan (for Asser's OK before any data changes)

Brief: `docs/outreach/BRIEF.md`. Seed data: `docs/outreach/garrab_leads_seed.csv`. Written 14 Dec 2026.
Nothing in this plan has been built or migrated yet.

## 1. What exists today

| Piece | Where | What it does |
|---|---|---|
| **Outreach tab (sample maker)** | `apps/admin/src/Outreach.tsx`, `apps/api/src/lib/outreach.ts`, `POST /admin-api/outreach/preview`, `GET /admin-api/outreach/fixtures` | One AI preview of a prospect's product (upload, image link, product page or post link) on a stock model, stock room or bedroom, or on a person/room photo you upload. Reads a home décor size from the page. Builds the "Made for {brand}" card in the browser (EN/AR) and downloads or shares it. |
| What it stores | – | **Nothing.** No samples table and no stored images: the product photo sits in R2 only during the AI call, and the result goes straight back to the browser. The cost is logged under `*outreach` in `usage_events`. |
| `leads` table | `migrations/0002`, `0018` | **Self sign-ups from `/start`**, not outreach: name, email, WhatsApp, website, Instagram, plan, `heard_from`, tracking. Linked to the account it created. |
| `contact_requests` | `migrations/0011` | "Call me back" requests from `/start`. |
| Invite brand | `POST /admin-api/invite` → `createAccount` + magic link | Creates the account and starts onboarding automatically. |
| Email | `lib/email.ts` (Resend, `sendOnce`, `notifications`), `emails.ts` (`layout()` with the logo) | Transactional email from `Garrab <hello@garrabb.com>`. There is **no pitch email template** in the code yet, and no Resend webhooks (bounces, replies). |
| Jobs | `jobs.ts`: every 15 min plus daily (Cairo time) | Where follow-up due dates and checks would run. |
| Audit, alerts, Telegram | `audit_log`, `alerts`, `ops.alert` | Reused for logging and pings. |

## 2. Naming decision

`leads` already means **self sign-ups**, so the outreach pipeline gets its own tables, prefixed `prospects`. The screens still say **Leads**. The two are joined, not merged:
- A `/start` sign-up or call-back whose Instagram, website, phone or email matches a prospect is **linked automatically**. The prospect moves to **Pilot** (sign-up) or **Replied** (call-back), and you get an alert ("a brand you contacted signed up by itself").
- "Start pilot" on a prospect uses the existing Invite and links the new account.
- When a linked account starts paying, the prospect moves to **Paid** on its own.

## 3. New tables (additive, one migration, reversible by dropping them)

```
prospects            id, brand_name, niche, niche_group (fashion|home_decor|unknown), city, notes,
                     stage, auto_reply_flag, next_action, next_action_due, do_not_contact, dnc_reason,
                     source (import_csv_2026-12-14 | manual | ad | referral | bazaar | signup),
                     account_id → accounts, created_at, updated_at
prospect_identities  prospect_id, kind (instagram|domain|phone|email), value  UNIQUE(kind, value)
touches              id, prospect_id, channel (instagram_dm|whatsapp|email|call|in_person),
                     direction (out|in), type (first_contact|follow_up_1|follow_up_2|reply|sample|
                     meeting_request|auto_reply|note|stage_change), template_id, body_snapshot,
                     sample_id, sent_at, logged_by (asser|system), external_id UNIQUE,
                     status (opened|sent|failed|bounced), created_at
message_templates    id, channel, type, niche_group, language (ar_eg|en), variant (A|B|C),
                     subject (email), body ({brand} {product} {sample_link}), status (draft|approved)
outreach_samples     id, prospect_id, mode, model_or_room, product_title, size, card_r2_key,
                     preview_r2_key, created_at
outreach_inbound     id, channel, sender, body, received_at, external_id UNIQUE,
                     prospect_id (null = "Unmatched"), handled_at
settings (existing)  key 'outreach' → caps per channel, follow-up delays, quiet hours, daily targets
```
The only change to existing tables: none. `leads` and `contact_requests` get nothing new; the link is stored on `prospects`.

## 4. Duplicate check (the core rule)

Values are normalised before every check and every save:
- **Instagram:** lowercase, without `@`, without `instagram.com/` or a trailing `/`.
- **Website:** the host only, lowercase, without `www.`.
  - **Shared link hosts never count as a brand's website** (`bit.ly`, `linktr.ee`, `linkin.bio`, `beacons.ai`, `taplink.cc`, `instagram.com`, `facebook.com`, `wa.me`, `tiktok.com`, "(bio link only)"…). Three CSV rows have these. Without this rule, every later brand with a bit.ly link would be wrongly blocked.
- **Phone:** digits only, as Egyptian `01XXXXXXXXX`; `+20…` and `0020…` are converted.
- **Email:** lowercase.

Any match on any identity → **blocked**, showing the existing brand. A similar brand name → **warning** only. `do_not_contact` blocks every send button on every channel and shows the reason. All checks run on the server for every send or log action, not only in the screen.

## 5. Reusing the sample maker

- The current Outreach screen stays as **Quick sample** (no lead needed), unchanged.
- On a lead page, **Make sample** opens the same tool, pre-filled with the lead's brand, website and category. The result is **saved to the lead**: the card and the AI preview go to R2 under `outreach/samples/<id>/`, are listed on the lead's timeline, and are attached to emails.
- **Samples made on a person or room photo you upload are not saved.** We promise such photos are used once and never stored. Those can still be downloaded, as today.
- Each saved sample gets a private link (`app.garrabb.com/s/<random>`), so it can go in a DM or WhatsApp message (`{sample_link}`).

## 6. Sending

The same checks apply on the server first: duplicate, do-not-contact, one first contact ever, at most 2 follow-ups, and daily caps.

- **Instagram:** **Open DM** copies the message to your clipboard and opens `ig.me/m/<handle>` (prefill: see §11). You send it yourself, then press **Sent**, which logs it. If you don't press Sent within 10 minutes, the next time you open Outreach it asks "Did you send it?".
- **WhatsApp:** **Open WhatsApp** opens `wa.me/20<number>?text=<message>`, then **Sent**.
- **Email:** sent automatically from the queue through Resend:
  - Each email has an unsubscribe link, which sets permanent do-not-contact.
  - A reply or a bounce stops the follow-ups.
  - **Recommendation:** send cold email from a **separate subdomain** (for example `hello@go.garrabb.com`), so spam complaints can never hurt the sign-in codes and invoices sent from `hello@garrabb.com`.
- **Call / meeting:** log it with a note.
- **No automated Instagram or WhatsApp sending,** no scraping, no unofficial tools.

## 7. Follow-ups and the daily queue

- **Follow-up 1** is due 3 days after the first contact; **follow-up 2** is due 7 days after follow-up 1. Then the stage becomes **No response**, with "Try another channel once" (only a channel not yet used).
- **An auto-reply doesn't count as a reply;** a human reply stops the follow-ups. A reply is tagged auto-reply if it arrives within 60 s, or matches common phrases in Arabic or English. You can change the tag.
- **Daily caps, editable:** 20 Instagram, 20 WhatsApp, 20 email, and at most 5 Instagram items an hour.
- **Queue order:**
  1. Human replies not yet answered, oldest first.
  2. Replied / In conversation leads with a due next action.
  3. Follow-ups due.
  4. New first contacts, alternating home décor and fashion.
- **Templates rotate A → B → C,** so no two sends in a row use the same text.
- The 15-minute job only recalculates due dates and the queue. **It never sends Instagram or WhatsApp messages;** email follow-ups go out only within quiet-hours rules.

## 8. Screens (admin → Outreach)

**Today** (numbers strip plus the queue) · **Leads** (search and filters) · **Pipeline** (drag between stages) · **Inbox** (with Unmatched) · **Quick sample** · **Templates** · **Import** · **Settings**.

**Lead page:** identities, stage, next action, timeline of every touch and sample, and the action buttons: Make sample, Open DM, Open WhatsApp, Send email, Log call, Start pilot, Do not contact.

**Numbers strip** (today and 7 days, against your targets of 20 samples, 50 first contacts, 5 calls and 2 pilots): samples, first contacts by channel, follow-ups, human replies, calls, pilots, paid, plus the 14-day reply rate by channel and niche. The imported baseline is about 7% on Instagram.

## 9. Import of `garrab_leads_seed.csv`

**Dry run first:** new / matched / conflicting rows, and nothing is written until you confirm. **What the check of the file found:**
- **163 rows, 0 duplicates** by Instagram, website or phone.
  - Stages: 131 contacted, 13 auto-reply, 9 replied, 2 meeting requested, 2 in conversation, 6 new (needs check).
  - Niche groups: 112 home décor, 46 fashion, 5 unknown.
- **1 do-not-contact:** Maramzy (DM sent twice). Adding `@maramzy` again will be blocked.
- **3 without an Instagram handle:** Murano Gallery, EGY CRAFT, Kandil Egypt, flagged "verify handle".
- **4 with follow-up 1 already sent:** Misk Homeware, Valeur Boutique, Cove Designs, Duleec. Their dates are first contact + 3 days, marked "imported".
- **6 with phone numbers** become phone identities.
- **3 rows with link-in-bio "websites"** (bit.ly, linktr.ee, "(bio link only)"): the value is kept in notes, not used as an identity (§4).
- **Already a client:** *Nasa Collection* (@yaranasaofficial) looks like **Yaranasa Collection**, our live client. The dry run matches imported rows against existing accounts (Instagram, website, WhatsApp, email) and proposes linking (stage Pilot/Paid) instead of a cold lead. You confirm.

**Each row becomes:**
- 1 prospect, with its identities;
- 1 imported first-contact touch (Instagram DM from @arotechh, on its date) plus any follow-up touches;
- your tracker text (next action, response details, notes, sheet status, send day, source row) kept in the lead's notes and as one imported note.

**Stage mapping is as in the brief**, with auto_reply → Contacted plus the auto-reply flag.

## 10. Phases (each ends with tests passing; staging first, then live)

1. **This plan** → your OK.
2. **Data and import:** tables, normalisation, duplicate check, CSV dry run and import, account linking. *Done when:* 163 leads, 0 duplicates, and `@maramzy` is blocked with "do not contact".
3. **Lead page and queue:** timeline, Make sample saved to the lead, sample links, templates seeded as **draft** (EN and Egyptian Arabic, 3 variants per channel and type), Open DM / Open WhatsApp / Send email / Sent, follow-up scheduling, queue and caps. *Done when:* an automated test runs first contact → follow-up 1 → follow-up 2 → No response with the right dates and blocks.
4. **Inbox:** email replies and bounces (§11), Instagram webhook once the Meta app is ready (mocked until then), matching, auto-reply tags, Unmatched list. *Done when:* a test message appears on the right lead within a minute.
5. **Pipeline, numbers and hand-off:** board, numbers strip, Start pilot → Invite, sign-up/call-back linking, Paid on payment. *Done when:* starting a pilot from a lead creates the invite with the lead's details and links both.

## 11. Verify before you build (checked 14 Dec 2026 against official docs)

| Question | Answer | Effect on the build |
|---|---|---|
| **ig.me prefill** | `ig.me/m/<handle>` opens a DM thread; the only parameter is `?ref=`. **There's no way to prefill the text.** ig.me links don't work on Instagram Web. [Meta: ig.me links](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/features/ig-me-links) | **Open DM** copies the message to the clipboard, then opens the link; you paste and send. Best used from your phone. |
| **Instagram Messaging API** | New setups use "Instagram API with Unified Login" (business portfolio, no Page needed). Permissions: `instagram_business_basic` and `instagram_business_manage_messages`. Standard Access is enough for your own account (@arotechh). **No cold first messages:** the docs say *"Only after an Instagram user has sent your … account a message can your app send a message."* Replies are allowed within 24 h, or 7 days with the `human_agent` tag. Messages arrive by webhook. [Overview](https://developers.facebook.com/documentation/instagram-platform/overview), [Messaging API](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api), [Policy](https://developers.facebook.com/documentation/business-messaging/messenger-platform/policy) | Use the API only to **read replies into the Inbox** (Phase 4). That needs a Meta app, which you create; it stays mocked until then. **Unverified:** whether Standard Access delivers webhooks for messages from strangers. We'll know after the first real test. |
| **WhatsApp Cloud API** | Opt-in is required, and cold messages must be approved *marketing* templates. Egypt: **$0.0644 per marketing message**; service and utility $0.0036 (Meta rate card, 1 Oct 2026). [Pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing), [Opt-in](https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in) | **Not used.** Cold brands haven't opted in, so it breaks the rules and risks blocks, and it would cost about $28 a month at 20 a day. Use `wa.me/20…?text=` from your phone instead: this does prefill officially. [WhatsApp FAQ](https://faq.whatsapp.com/5913398998672934) |
| **Inbound email** | **Cloudflare Email Routing → Worker:** free and unlimited. The Worker gets the raw email and we parse it. It adds MX records at the root of garrabb.com. Resend's sending records sit on `send.garrabb.com`, so there's **no conflict**. [Cloudflare email handler](https://developers.cloudflare.com/email-service/api/route-emails/email-handler/), [Resend DNS](https://resend.com/docs/guides/dns/hostinger). **Resend Receiving** also works, but received mail counts toward the 3,000-a-month free quota. [Resend receiving](https://resend.com/docs/dashboard/receiving/introduction) | Use **Cloudflare Email Routing** for replies (e.g. `asser@go.garrabb.com` → Worker → Inbox), and Resend for sending only. **Check before switching on:** whether garrabb.com already has MX records, for example a Google Workspace mailbox. If it does, we route a subdomain only, so your current mail is untouched. |
| **Bounces** | Resend reports bounces and complaints by webhook (signed). | A bounce sets the email identity to "bounced" and stops follow-ups; a complaint sets do-not-contact. |
| **Instagram DM limits** | **No official number.** Instagram only says it limits messages "people may not want to get". Figures like "100 a day" come from forums and are unverified. [Instagram Help](https://help.instagram.com/436248864916865) | The caps (20 a day, 5 an hour) are **our own safety limits**, editable in Settings. They're not a Meta rule. |

## 12. Questions for you

1. **Naming:** is it OK to store these as "prospects" in the database (the screens say Leads) because "leads" already holds website sign-ups?
2. **Cold email sender:** use a separate subdomain, e.g. `Asser from Garrab <asser@go.garrabb.com>`? It needs 3 DNS records in Resend and Cloudflare (I'll list them).
3. **Pitch email:** your brief mentions "the branded HTML template I already use for pitches". It isn't in the code. Send it to me, or should I design one from Garrab's email style (logo, headline, the sample images, free 14-day pilot box, signature)?
4. **Samples on uploaded person photos:** OK that these are not saved (privacy promise), only downloaded?
5. **Nasa Collection = Yaranasa Collection?** Link it to the existing account on import?
6. **Inbox for Instagram replies** needs a Meta app on @arotechh (I'll give click-by-click steps in Phase 4). OK to leave Instagram replies as "log by hand" until then?
7. The **xlsx tracker** you mentioned didn't come through, only the CSV. Is the CSV the full data?
