import type { Job } from "./jobs-types.js";

export interface Env {
  DB: D1Database;
  CONFIG_KV: KVNamespace;
  /** Stock-model test results and (Phase 3) invoice PDFs. Never shopper photos. */
  FILES: R2Bucket;
  JOBS: Queue<Job>;
  RL_TRYON_IP?: RateLimit;
  RL_TRYON_KEY?: RateLimit;
  RL_CONFIG_IP?: RateLimit;

  ENVIRONMENT: "dev" | "test" | "staging" | "prod";
  /** Origin of the frame, hosted pages and portal (our own site Worker). */
  APP_ORIGIN: string;
  /** The marketing site (prod: https://garrabb.com), where the partner area lives. Unset: same as APP_ORIGIN. */
  LANDING_ORIGIN?: string;
  /** Where w.js is served from, for the install snippet. */
  CDN_ORIGIN?: string;

  CTX_SIGNING_KEY?: string;
  TURNSTILE_SECRET?: string;
  /** "pass" skips Turnstile. Refused in prod. */
  MOCK_TURNSTILE?: string;

  GENLOOK_API_KEY?: string;
  GENLOOK_MOCK?: string;
  /** "gemini" (default: nano-banana, flash-image backup) or "genlook". */
  TRYON_PROVIDER?: string;
  /** "true": free fake AI (no Google calls). Staging uses it so testing costs nothing; live never. */
  AI_MOCK?: string;
  GENLOOK_USD_PER_CREDIT?: string;
  GEMINI_API_KEY?: string;
  /** Meta Conversions API token for the "Garrab" dataset (GitHub secret META_CAPI_TOKEN). Unset: nothing sent. */
  META_CAPI_TOKEN?: string;
  GEMINI_TEXT_MODEL?: string;

  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  OPERATOR_EMAIL?: string;

  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  /** Secret Telegram echoes in X-Telegram-Bot-Api-Secret-Token (set with setWebhook). */
  TELEGRAM_WEBHOOK_SECRET?: string;
  /** Signs the Confirm / Not received buttons. */
  TELEGRAM_CALLBACK_KEY?: string;

  /** Direct InstaPay: where brands pay (not secret: it is shown on the pay page). */
  INSTAPAY_IPA?: string;
  INSTAPAY_ACCOUNT_NAME?: string;
  /** Optional InstaPay payment link generated in the InstaPay app. */
  INSTAPAY_LINK?: string;
  /** Seller line on invoices, e.g. "Garrab · hello@…". */
  BILLING_CONTACT?: string;
  KASHIER_PAYMENT_API_KEY?: string;

  /** Admin console origin, for links in the digest. */
  ADMIN_ORIGIN?: string;

  /** Admin auth: Cloudflare Access. */
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  /** Dev/test only: bearer token accepted instead of Access. Refused in staging/prod. */
  ADMIN_DEV_TOKEN?: string;
}

export function isProd(env: Env): boolean {
  return env.ENVIRONMENT === "prod";
}

export function isLocal(env: Env): boolean {
  return env.ENVIRONMENT === "dev" || env.ENVIRONMENT === "test";
}

/** Signing key for ctx tokens. A fixed dev key is allowed only outside staging/prod. */
export function ctxKey(env: Env): string {
  if (env.CTX_SIGNING_KEY && env.CTX_SIGNING_KEY.length >= 32) return env.CTX_SIGNING_KEY;
  if (isLocal(env)) return "dev-only-ctx-signing-key-not-for-production";
  throw new Error("CTX_SIGNING_KEY missing");
}

export function cdnOrigin(env: Env): string {
  return env.CDN_ORIGIN ?? env.APP_ORIGIN;
}
