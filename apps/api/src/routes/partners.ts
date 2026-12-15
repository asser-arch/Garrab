/**
 * Garrab Partners, public side (offer brief §2): everything lives in the partner area on the landing page
 * (garrabb.com/#partners), so partners need one link only.
 *
 *   POST /v1/partners/apply    application form (honeypot + rate limit; Telegram alert; acknowledgement email)
 *   POST /v1/partners/signin   email → 6-digit code (same answer whether or not the email is a partner)
 *   POST /v1/partners/verify   email + code → session cookie (60 days)
 *   GET  /v1/partners/me       the partner's code, link, QR, brands (name and stage only), earnings, payouts, leads
 *   POST /v1/partners/leads    submit a brand lead (checked against brands Garrab already has)
 *   POST /v1/partners/signout
 *   POST /v1/partners/click    a partner link was opened (counts only; no personal data)
 */
import { Hono } from "hono";
import qrcode from "qrcode-generator";
import { z } from "zod";
import { COMPANY, TIMINGS } from "@garrab/shared/plans";
import { emails } from "../emails.js";
import type { Env } from "../env.js";
import { normCode, partnerTerms } from "../billing/partners.js";
import { randomToken, sha256Hex, ulid } from "../lib/crypto.js";
import { readCookie } from "../lib/auth.js";
import { sendOnce } from "../lib/email.js";
import { log } from "../lib/log.js";
import { alert } from "../lib/ops.js";

export const partnersApi = new Hono<{ Bindings: Env }>();

export const PARTNER_COOKIE = "__Host-garrab_p";
const SESSION_DAYS = 60;
export const AGREEMENT_VERSION = "draft-2026-12";

const origins = (env: Env): string[] => [env.APP_ORIGIN, ...(env.LANDING_ORIGIN ? [env.LANDING_ORIGIN] : [])];

partnersApi.use("/partners/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  const origin = c.req.header("origin");
  if (c.req.method !== "GET" && (!origin || !origins(c.env).includes(origin))) return c.json({ error: "forbidden_origin" }, 403);
  await next();
});

async function limited(env: Env, key: string): Promise<boolean> {
  return !!env.RL_CONFIG_IP && !(await env.RL_CONFIG_IP.limit({ key })).success;
}
const ipOf = (h: (n: string) => string | undefined): string => h("cf-connecting-ip") ?? "unknown";

const egyptPhone = z
  .string()
  .trim()
  .transform((s) => s.replace(/[\s()-]/g, ""))
  .refine((s) => /^(\+?20|0)?1[0125]\d{8}$/.test(s) || /^\+\d{8,15}$/.test(s), "A WhatsApp number, like 0100 123 4567");

export const PartnerApplication = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(254),
  phone: egyptPhone,
  instagram: z
    .string()
    .trim()
    .max(31)
    .regex(/^@?[A-Za-z0-9._]{0,30}$/, "Instagram handle")
    .optional()
    .or(z.literal("")),
  website: z.string().trim().max(200).optional().or(z.literal("")),
  whatYouDo: z.enum(["agency", "creator", "influencer", "consultant", "other"]),
  brandsWorkedWith: z.string().trim().max(600).optional().or(z.literal("")),
  payoutMethod: z.enum(["instapay", "vodafone_cash"]),
  payoutHandle: z.string().trim().min(3).max(80),
  agree: z.literal(true),
  /** Honeypot: people never see or fill this field. */
  company: z.string().max(0).optional().or(z.literal("")),
});

partnersApi.post("/partners/apply", async (c) => {
  if (await limited(c.env, `papply:${ipOf((n) => c.req.header(n))}`)) return c.json({ error: "rate_limited" }, 429);
  const parsed = PartnerApplication.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid", fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, 400);
  const f = parsed.data;
  const existing = await c.env.DB.prepare("SELECT id, status FROM partners WHERE type = 'partner' AND email = ?").bind(f.email).first<{ id: string; status: string }>();
  if (!existing) {
    const id = ulid();
    await c.env.DB.prepare(
      `INSERT INTO partners (id, type, name, email, phone, instagram, website, what_you_do, brands_worked_with, payout_method, payout_handle, agreement_accepted_at, agreement_version)
       VALUES (?, 'partner', ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'), ?)`,
    )
      .bind(id, f.name, f.email, f.phone, f.instagram?.replace(/^@/, "") || null, f.website || null, f.whatYouDo, f.brandsWorkedWith || null, f.payoutMethod, f.payoutHandle, AGREEMENT_VERSION)
      .run();
    await alert(
      c.env,
      "partner_application",
      null,
      `🤝 New partner application: ${f.name} (${f.whatYouDo}). WhatsApp ${f.phone} · ${f.email}${f.instagram ? ` · Instagram @${f.instagram.replace(/^@/, "")}` : ""}. Review it in admin → Partners.`,
    );
    await sendOnce(c.env, { accountId: null, template: "partner_applied", dedupeKey: `partner_applied:${id}`, msg: emails.partnerApplied(f.email, f.name) });
    log("partner_applied", { ok: true });
  }
  // Same answer either way (no probing who applied).
  return c.json({ ok: true });
});

partnersApi.post("/partners/signin", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { email?: unknown };
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return c.json({ error: "invalid" }, 400);
  if (await limited(c.env, `psignin:${email}`)) return c.json({ error: "rate_limited" }, 429);
  const p = await c.env.DB.prepare("SELECT id FROM partners WHERE type = 'partner' AND email = ? AND status IN ('approved','paused')").bind(email).first<{ id: string }>();
  if (p) {
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, "0");
    const id = ulid();
    await c.env.DB.prepare("INSERT INTO partner_signins (id, partner_id, token_hash, code_hash, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(id, p.id, await sha256Hex(randomToken(32)), await sha256Hex(`partner:${email}:${code}`), new Date(Date.now() + TIMINGS.magicLinkMinutes * 60_000).toISOString())
      .run();
    await sendOnce(c.env, { accountId: null, template: "partner_code", dedupeKey: `partner_code:${id}`, msg: emails.partnerCode(email, code) });
  }
  return c.json({ ok: true });
});

partnersApi.post("/partners/verify", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { email?: unknown; code?: unknown };
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!email || !/^\d{6}$/.test(code)) return c.json({ error: "invalid" }, 400);
  const now = new Date().toISOString();
  const row = await c.env.DB.prepare(
    `SELECT s.id, s.partner_id, s.code_hash, s.attempts FROM partner_signins s JOIN partners p ON p.id = s.partner_id
      WHERE p.email = ? AND s.used_at IS NULL AND s.expires_at > ? ORDER BY s.expires_at DESC LIMIT 1`,
  )
    .bind(email, now)
    .first<{ id: string; partner_id: string; code_hash: string; attempts: number }>();
  if (!row || row.attempts >= TIMINGS.signInCodeAttempts) return c.json({ error: "wrong_code" }, 400);
  if ((await sha256Hex(`partner:${email}:${code}`)) !== row.code_hash) {
    await c.env.DB.prepare("UPDATE partner_signins SET attempts = attempts + 1 WHERE id = ?").bind(row.id).run();
    return c.json({ error: "wrong_code" }, 400);
  }
  const used = await c.env.DB.prepare("UPDATE partner_signins SET used_at = ? WHERE id = ? AND used_at IS NULL").bind(now, row.id).run();
  if (used.meta.changes !== 1) return c.json({ error: "wrong_code" }, 400);
  const token = randomToken(40);
  await c.env.DB.prepare("INSERT INTO partner_sessions (id, partner_id, token_hash, expires_at) VALUES (?, ?, ?, ?)")
    .bind(ulid(), row.partner_id, await sha256Hex(token), new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString())
    .run();
  c.header("Set-Cookie", `${PARTNER_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86_400}`);
  return c.json({ ok: true });
});

async function sessionPartner(env: Env, cookie: string | undefined): Promise<{ id: string; status: string } | null> {
  const token = readCookie(cookie, PARTNER_COOKIE);
  if (!token || !/^[A-Za-z0-9]{40}$/.test(token)) return null;
  return env.DB.prepare(
    "SELECT p.id, p.status FROM partner_sessions s JOIN partners p ON p.id = s.partner_id WHERE s.token_hash = ? AND s.expires_at > ? AND p.status IN ('approved','paused')",
  )
    .bind(await sha256Hex(token), new Date().toISOString())
    .first<{ id: string; status: string }>();
}

partnersApi.post("/partners/signout", async (c) => {
  const token = readCookie(c.req.header("cookie"), PARTNER_COOKIE);
  if (token) await c.env.DB.prepare("DELETE FROM partner_sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
  c.header("Set-Cookie", `${PARTNER_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  return c.json({ ok: true });
});

/** The link a partner shares: the landing page's sign-up, with the code. */
export const partnerLink = (env: Env, code: string): string => `${env.LANDING_ORIGIN ?? env.APP_ORIGIN}/start?ref=${encodeURIComponent(code)}`;

function qrSvg(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

const STAGE: Record<string, string> = { signed_up: "Signed up", pilot_live: "In its free pilot", paying: "Paying", churned: "Left Garrab", rejected: "Not counted" };

partnersApi.get("/partners/me", async (c) => {
  const s = await sessionPartner(c.env, c.req.header("cookie"));
  if (!s) return c.json({ error: "signed_out" }, 401);
  const db = c.env.DB;
  const code = await db.prepare("SELECT code FROM referral_codes WHERE partner_id = ? AND active = 1 ORDER BY created_at LIMIT 1").bind(s.id).first<{ code: string }>();
  const [p, refs, sums, payouts, leads, clicks] = await Promise.all([
    db.prepare("SELECT name, email, payout_method, payout_handle, agreement_version, created_at FROM partners WHERE id = ?").bind(s.id).first<Record<string, string | null>>(),
    db
      .prepare(
        `SELECT a.name, r.status, r.flag, r.locked_at, r.commission_ends_at FROM referrals r JOIN accounts a ON a.id = r.account_id
          WHERE r.partner_id = ? ORDER BY r.locked_at DESC LIMIT 200`,
      )
      .bind(s.id)
      .all<{ name: string; status: string; flag: string | null; locked_at: string; commission_ends_at: string | null }>(),
    db.prepare("SELECT status, COALESCE(SUM(amount), 0) AS total FROM commissions WHERE partner_id = ? GROUP BY status").bind(s.id).all<{ status: string; total: number }>(),
    db.prepare("SELECT period, total, method, reference, paid_at FROM payouts WHERE partner_id = ? ORDER BY paid_at DESC LIMIT 24").bind(s.id).all(),
    db.prepare("SELECT brand_name, status, created_at FROM partner_leads WHERE partner_id = ? ORDER BY created_at DESC LIMIT 50").bind(s.id).all(),
    code
      ? db.prepare("SELECT COUNT(*) AS n FROM referral_clicks WHERE code = ? AND ts > ?").bind(code.code, new Date(Date.now() - 30 * 86_400_000).toISOString()).first<{ n: number }>()
      : Promise.resolve(null),
  ]);
  const t = await partnerTerms(c.env);
  const by = (st: string): number => sums.results.find((r) => r.status === st)?.total ?? 0;
  const link = code ? partnerLink(c.env, code.code) : null;
  const paying = refs.results.filter((r) => r.status === "paying").length;
  return c.json({
    name: p?.name,
    email: p?.email,
    status: s.status,
    payoutMethod: p?.payout_method,
    payoutHandle: p?.payout_handle,
    agreementVersion: p?.agreement_version,
    code: code?.code ?? null,
    link,
    qrSvg: link ? qrSvg(link) : null,
    clicks30d: clicks?.n ?? 0,
    brands: refs.results.map((r) => ({ name: r.name, stage: r.flag ? "Being checked" : (STAGE[r.status] ?? r.status), earningUntil: r.commission_ends_at })),
    earnings: { pending: by("pending_hold"), payable: by("payable"), paid: by("paid") },
    terms: {
      ratePct: t.rateBp / 100,
      boostedPct: t.boostedRateBp / 100,
      boostAt: t.boostAtPaying,
      currentPct: (paying >= t.boostAtPaying ? t.boostedRateBp : t.rateBp) / 100,
      payoutMin: t.payoutMin,
      holdDays: t.holdDays,
      payoutDay: t.payoutDay,
    },
    payouts: payouts.results,
    leads: leads.results,
    contact: COMPANY.partnerEmail,
  });
});

const LeadInput = z.object({
  brandName: z.string().trim().min(2).max(80),
  instagram: z
    .string()
    .trim()
    .max(31)
    .regex(/^@?[A-Za-z0-9._]{0,30}$/)
    .optional()
    .or(z.literal("")),
  contact: z.string().trim().max(120).optional().or(z.literal("")),
});

partnersApi.post("/partners/leads", async (c) => {
  const s = await sessionPartner(c.env, c.req.header("cookie"));
  if (!s) return c.json({ error: "signed_out" }, 401);
  if (s.status !== "approved") return c.json({ error: "paused" }, 403);
  const parsed = LeadInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid" }, 400);
  const f = parsed.data;
  const ig = f.instagram?.replace(/^@/, "").toLowerCase() || null;
  // Already a Garrab brand, or already sent in by a partner? Then it's a duplicate (first one counts).
  const known =
    (await c.env.DB.prepare("SELECT 1 AS x FROM accounts WHERE lower(name) = lower(?) OR (? IS NOT NULL AND lower(trim(instagram, '@')) = ?) LIMIT 1").bind(f.brandName, ig, ig).first()) ??
    (await c.env.DB.prepare("SELECT 1 AS x FROM partner_leads WHERE status != 'duplicate' AND (lower(brand_name) = lower(?) OR (? IS NOT NULL AND lower(trim(instagram, '@')) = ?)) LIMIT 1")
      .bind(f.brandName, ig, ig)
      .first());
  const status = known ? "duplicate" : "new";
  await c.env.DB.prepare("INSERT INTO partner_leads (id, partner_id, brand_name, instagram, contact, status) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(ulid(), s.id, f.brandName, ig, f.contact || null, status)
    .run();
  if (!known) {
    const p = await c.env.DB.prepare("SELECT name FROM partners WHERE id = ?").bind(s.id).first<{ name: string }>();
    await alert(c.env, "partner_lead", null, `📇 Partner ${p?.name ?? ""} sent a brand lead: ${f.brandName}${ig ? ` (@${ig})` : ""}${f.contact ? ` · ${f.contact}` : ""}.`);
  }
  return c.json({ ok: true, duplicate: !!known });
});

partnersApi.post("/partners/click", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { code?: unknown };
  const code = normCode(typeof body.code === "string" ? body.code : "");
  if (!code) return c.json({ ok: true });
  if (await limited(c.env, `pclick:${ipOf((n) => c.req.header(n))}`)) return c.json({ ok: true });
  const known = await c.env.DB.prepare("SELECT 1 AS x FROM referral_codes WHERE code = ? AND active = 1").bind(code).first();
  if (known) await c.env.DB.prepare("INSERT INTO referral_clicks (code, path) VALUES (?, '/start')").bind(code).run();
  return c.json({ ok: true });
});
