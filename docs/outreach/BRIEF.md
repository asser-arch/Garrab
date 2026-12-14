# Garrab: Outreach module, build brief for Claude Code

This extends the existing Garrab admin (`apps/admin`, Cloudflare Workers + Hono + D1, see the main build brief). The admin already has an **Outreach** section that creates samples for potential clients. **Do not rebuild that part.** Extend it into a full outreach pipeline so I (Asser, working alone) can find brands, contact them once, follow up on time and move replies to pilots, without ever messaging the same brand twice.

Attached in `docs/outreach/`:
- `Garrab_Outreach_Contacted_final.xlsx`: my original tracker (157 brands contacted by Instagram DM from @arotechh, 26 Nov to 14 Dec 2026, plus 6 not yet contacted).
- `garrab_leads_seed.csv`: the same data, cleaned and normalised for import (one row per brand; columns explained in section 4).

---

## 0. How to work

1. **Read the existing code first.** Before writing anything, find the current Outreach section: its routes, D1 tables, sample-generation flow, storage of sample images and UI. Write `OUTREACH_PLAN.md` that lists what exists, what you will reuse, what you will add, and every table or column you will change. Wait for my OK on that plan before migrating data.
2. **Reuse, don't duplicate.** The existing sample maker becomes one step ("Make sample") inside the new lead page. Reuse its tables, components and brand styles. If something already exists under another name, extend it instead of adding a parallel version.
3. **Never invent an API.** For Meta (Instagram Messaging, WhatsApp Cloud API) and Resend, read the current official docs and confirm each capability with a real test call. Record results in `DECISIONS.md`. Where this brief says **VERIFY**, do exactly that.
4. Migrations are additive and reversible. Keep the brand design tokens already in the admin.

## 1. Hard rules (non-negotiable)

1. **One first contact per brand, ever.** A brand gets one first message across all channels. After that, only follow-ups (max 2, see section 6) or replies to their messages.
2. **Duplicate check before any send.** A brand is the same brand if any of these match, after normalising: Instagram handle (lowercase, no `@`, no URL), website domain (no `www.`, no path), phone number (digits only, Egyptian format `01XXXXXXXXX`), or email. Brand-name similarity (fuzzy match) shows a warning, not a block.
3. **Do-not-contact is permanent.** `do_not_contact = true` blocks every send button for that brand, on every channel, and shows the reason.
4. **No automated cold Instagram or WhatsApp messages.** No password logins, no unofficial Instagram libraries, no browser bots, no scraping of Instagram. Instagram and WhatsApp first contacts and follow-ups are sent **by me**, from a one-click link with the message prefilled (section 5). The system only logs them.
5. **Email may be sent automatically** through Resend from a Garrab domain, with daily caps, an opt-out line, and a stop on reply or bounce.
6. **Every send is logged** as a `touch` with channel, type, template, timestamp and who sent it. The log is the source of truth for the rules above.

## 2. What I need the module to do

1. **Leads:** one list of every brand (contacted or not), with search, filters (stage, niche group, channel, next action due), and a lead page per brand.
2. **Import:** load `garrab_leads_seed.csv` (and later any CSV in the same shape) with a dry-run preview showing new, matched and conflicting rows before anything is written.
3. **Add a lead:** paste an Instagram handle, website or phone; the duplicate check runs instantly and blocks if the brand exists, showing the existing record.
4. **Make sample:** the existing sample maker, launched from the lead page, saved to that lead.
5. **Daily queue:** today's work in order: replies to answer, follow-ups due, then new first contacts up to the daily cap.
6. **Send by channel:** Instagram and WhatsApp open with the message prefilled (I press Send, then click "Sent"); email sends automatically from the queue.
7. **Inbox:** replies from Instagram (official API), WhatsApp (official API, if verified) and email in one place, matched to the lead.
8. **Pipeline board:** drag a lead between stages; stage changes are logged.
9. **Pilot hand-off:** "Start pilot" on a lead triggers the existing onboarding automation (Invite brand / magic link) with the lead's details prefilled, and links the new account to the lead.
10. **Today's numbers:** a strip at the top of the Outreach section (section 8).

## 3. Data model (adapt to what exists)

- `leads`: id, brand_name, instagram_handle (unique, nullable), website_domain (unique, nullable), phones (json array of normalised numbers), emails (json array), niche, niche_group (`fashion` | `home_decor` | `unknown`), city, notes, stage, next_action, next_action_due, do_not_contact (bool), dnc_reason, source (`import_xlsx_2026-12-14`, `manual`, `ad`, `referral`, `bazaar`), account_id (nullable, set at pilot hand-off), created_at, updated_at.
- `lead_identities`: lead_id, kind (`instagram` | `domain` | `phone` | `email`), value_normalised; unique on (kind, value_normalised). This is what the duplicate check queries.
- `touches`: id, lead_id, channel (`instagram_dm` | `whatsapp` | `email` | `call` | `in_person`), direction (`out` | `in`), type (`first_contact` | `follow_up_1` | `follow_up_2` | `reply` | `sample` | `meeting_request` | `auto_reply`), template_id, body_snapshot, sample_id, sent_at, logged_by (`asser` | `system`), external_id.
- `message_templates`: id, channel, type, niche_group, language (`ar_eg` | `en`), variant (A, B, C), body with placeholders `{brand}`, `{product}`, `{sample_link}`.
- `samples`: reuse the existing table; add `lead_id` if missing.
- `outreach_settings`: daily caps per channel, follow-up delays, quiet hours.

## 4. Import mapping (`garrab_leads_seed.csv`)

| CSV column | Meaning | Maps to |
|---|---|---|
| brand | Brand name | `leads.brand_name` |
| instagram | Normalised handle, `@` + lowercase; empty if unknown | identity `instagram` |
| website_domain | Normalised domain | identity `domain` |
| niche, niche_group | Free-text niche and its group | `leads.niche`, `leads.niche_group` |
| first_contact_channel, first_contacted_on | All contacted rows were Instagram DMs from @arotechh | one `touches` row: `out`, `first_contact`, `logged_by = asser` |
| follow_ups_sent | 0, 1 or 2 | that many `follow_up_N` touches (date unknown: use first_contacted_on + 3 days, mark `body_snapshot = "imported"`) |
| stage | Pre-mapped stage (below) | `leads.stage` |
| do_not_contact | `true` for brands that must never be messaged again | `leads.do_not_contact`, reason from response_details |
| phones | Numbers found in the notes, digits only | identities `phone` |
| next_action, response_details, notes, sheet_status, send_day, source_row | My original tracker text | keep in `leads.notes` (prefixed) and as one imported `touches` note |

Stage values in the CSV and what they become:

| CSV stage | Pipeline stage |
|---|---|
| new_needs_check | New (needs check) |
| contacted | Contacted |
| auto_reply | Contacted (flag: auto-reply, waiting for a human) |
| sample_sent | Sample sent |
| replied | Replied |
| meeting_requested | Call requested |
| in_conversation | In conversation |

After import, show: rows imported, identities created, duplicates found (should be 0), leads with no Instagram handle (Murano Gallery, EGY CRAFT, Kandil Egypt: mark "verify handle").

## 5. Sending by channel

- **Instagram:** button "Open DM" opens `https://ig.me/m/{handle}` in a new tab and copies the prefilled message to the clipboard (Instagram links cannot prefill text, **VERIFY**). After I send, I click **Sent**, which logs the touch. If I don't click Sent within 10 minutes, ask me on my next action whether it was sent.
- **WhatsApp:** button "Open WhatsApp" opens `https://wa.me/20{number}?text={encoded message}` (Egyptian numbers: strip the leading 0, prefix 20). Then **Sent** logs it.
- **Email:** sends through the existing `EmailProvider` (Resend) with the branded HTML template I already use for pitches (logo, headline, the brand's sample images inline, free 14-day pilot box, signature). Plain-text alternative included. Opt-out line at the bottom. Stops follow-ups on reply or bounce.
- **Call / in person:** "Log call" or "Log meeting" with a short note.
- Before any of these buttons work, run the duplicate and do-not-contact checks and the first-contact rule. Blocked buttons say why.

## 6. Follow-ups and the queue (mechanical rules)

1. Follow-up 1: 3 days after the first contact if no human reply. Follow-up 2: 7 days after follow-up 1. Then stop and set stage "No response", next action "Try another channel once" (only if that channel has not been used).
2. An auto-reply does not count as a reply. A human reply stops all automatic follow-ups for that lead.
3. Daily caps (editable in settings): Instagram 20 first contacts, WhatsApp 20, email 20. Spread Instagram sends: the queue shows at most 5 Instagram items per hour.
4. Queue order: (1) human replies not yet answered, oldest first; (2) leads in Replied / In conversation with next action due; (3) follow-ups due; (4) new first contacts, home decor and fashion alternating.
5. Template variants rotate A, B, C so no two consecutive sends use the same text.

## 7. Inbox (official APIs only)

- **Instagram:** use the Instagram Messaging API (Instagram API with Instagram Login, or Messenger Platform for Instagram, whichever the current docs recommend; **VERIFY**) for @arotechh, set as a professional account. Receive incoming messages by webhook, match the sender handle to a lead, store as `touches` (`in`, `reply`). Reply from the admin only where the API allows (within the messaging window; **VERIFY** the current rules and record them).
- **WhatsApp:** only if a WhatsApp Cloud API number is set up (**VERIFY** cost and setup). Otherwise skip, and keep WhatsApp as links (section 5).
- **Email:** inbound replies through Resend inbound or a forwarding address (**VERIFY**), matched by sender address or domain.
- Unmatched incoming messages go to an "Unmatched" list with a one-click "Link to lead" or "Create lead".
- Auto-reply detection: a reply within 60 seconds of our message, or one matching common auto-reply phrases (Arabic and English), is tagged `auto_reply` until I confirm otherwise.

## 8. Pipeline and today's numbers

Stages: New (needs check) → Contacted → Sample sent → Replied → Call requested → In conversation → Pilot → Paid → Lost / No response. Every stage change is logged in `touches` or the audit log.

Numbers strip (today, and the last 7 days):
- samples made
- first contacts sent (by channel)
- follow-ups sent
- human replies received
- calls booked
- pilots started
- paid

Show my daily targets next to each (editable): 20 samples, 50 first contacts, 5 calls, 2 pilots. Also show the reply rate by channel and niche group over the last 14 days (the imported baseline is about 7% human replies on Instagram).

## 9. Templates to seed

Seed `message_templates` with first-contact, follow-up 1 and follow-up 2 for each channel (Instagram, WhatsApp, email), in Egyptian Arabic and English, with 3 variants each. Base them on this structure:
- **First contact:** one line on what Garrab does, "I made this for {brand}" with the sample, the free 14-day pilot set up for them (we set up the plugin on 10 products), and a question that invites a reply.
- **Follow-up 1:** short, adds the sample again if not seen, asks for a 10-minute call or WhatsApp.
- **Follow-up 2:** last message, offers to answer by voice note, no pressure.
- Never mention prices in a first contact. Never promise sales numbers or exact fit; say previews are AI images, a close guide.

I will edit the wording in the admin. Mark the seeded templates "draft" until I approve each.

## 10. Phases and "done when"

1. **Plan:** `OUTREACH_PLAN.md` approved by me. *Done when:* it lists the existing Outreach code and what changes.
2. **Data and import:** tables, identities, duplicate check, CSV import with dry run. *Done when:* the seed imports with 163 leads, 0 duplicates, and adding `@maramzy` again is blocked with "do not contact".
3. **Lead page and queue:** lead page with timeline, Make sample (existing flow), templates, Open DM / Open WhatsApp / Send email, Sent logging, follow-up scheduling, daily queue and caps. *Done when:* a full first contact → follow-up 1 → follow-up 2 cycle runs in a test with correct dates and blocks.
4. **Inbox:** Instagram webhook (and email inbound), matching, auto-reply tagging, Unmatched list. *Done when:* a test message to @arotechh appears on the right lead within a minute.
5. **Pipeline, numbers and hand-off:** board, numbers strip, Start pilot → onboarding invite. *Done when:* starting a pilot from a lead creates the account invite with the lead's details and links both records.

## 11. Verify before you build (report in OUTREACH_PLAN.md)

1. What `ig.me` links support today (prefilled text or not).
2. The current Instagram Messaging API: which login type fits @arotechh, the messaging window, whether replies from the admin are allowed, and the permissions and app review needed.
3. WhatsApp Cloud API: setup steps, per-conversation pricing for Egypt, and whether it is worth it now.
4. Resend inbound email support, or the best alternative on Cloudflare (Email Routing to a Worker).
5. Any Instagram rate guidance that affects the daily caps.

## 12. What I will provide

Meta developer app access and the @arotechh professional account, the Resend domain, my sending email, and approval of the plan and templates. If something is missing, mock it and keep going.
