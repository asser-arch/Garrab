/**
 * Site Worker (app.<domain>):
 *  - /w.js, /frame.*            widget and try-on flow assets
 *  - /frame                     try-on flow inside brand pages' iframes (embeddable anywhere)
 *  - /t/<slug>/<product>        hosted try-on page (not embeddable)
 *  - /t/<slug>                  brand page listing those products (the Instagram bio link)
 *  - /portal, /portal/*         brand portal (single-page app)
 *  - /start, /privacy, /terms   public pages
 *  - garrabb.com (LANDING_HOST)  landing page (EN /, AR /ar), robots.txt, sitemap.xml, llms.txt; www redirects there
 *  - /portal-api/*, /api/start  forwarded to the API Worker (same origin: first-party cookies, no CORS)
 */
interface Env {
  ASSETS: Fetcher;
  API: Fetcher;
  API_ORIGIN: string;
  TURNSTILE_SITE_KEY: string;
  ENVIRONMENT: string;
  /** Canonical host (app.<domain>). The apex and www redirect here; cdn.<domain> serves only the widget. */
  APP_HOST?: string;
  /** Marketing host (prod: garrabb.com): serves the landing page, robots, sitemap, llms.txt. www redirects here.
   *  Unset (dev, staging): the landing page is served on the app host instead, marked noindex. */
  LANDING_HOST?: string;
  /** Local dev only: reach the API over HTTP (local service bindings between wrangler processes are flaky). */
  API_DEV_URL?: string;
}

const FRAME_RE = /^\/frame\/?$/;
const HOSTED_RE = /^\/t\/[a-z0-9-]{1,60}(\/[A-Za-z0-9]{1,40})?\/?$/;

const BASE_HEADERS: Record<string, string> = {
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

function frameCsp(env: Env, embeddable: boolean): string {
  const turnstile = env.TURNSTILE_SITE_KEY === "mock" ? "" : " https://challenges.cloudflare.com";
  return [
    "default-src 'none'",
    `script-src 'self' 'unsafe-inline'${turnstile}`,
    "style-src 'self' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    `img-src 'self' blob: https:${env.ENVIRONMENT === "dev" ? " http://localhost:* http://127.0.0.1:*" : ""}`,
    `connect-src ${env.API_ORIGIN}`,
    `frame-src${turnstile || " 'none'"}`,
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${embeddable ? "*" : "'none'"}`,
  ].join("; ");
}

/** Meta Pixel hosts: Garrab's own marketing pages only (landing + /start), never brand or shopper pages. */
const META = { script: " https://connect.facebook.net", connect: " https://www.facebook.com https://connect.facebook.net" };

function pageCsp(env: Env, extraScript = "", meta = false): string {
  const turnstile = env.TURNSTILE_SITE_KEY === "mock" ? "" : " https://challenges.cloudflare.com";
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${turnstile}${extraScript}${meta ? META.script : ""}`,
    "style-src 'self' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    `img-src 'self' data: blob: https:${env.ENVIRONMENT === "dev" ? " http://localhost:* http://127.0.0.1:*" : ""}`,
    `connect-src 'self'${meta ? META.connect : ""}`,
    `frame-src${turnstile || " 'none'"}`,
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

async function template(req: Request, env: Env, path: string, csp: string, inject: Record<string, string>): Promise<Response> {
  const tpl = await env.ASSETS.fetch(new Request(new URL(path, req.url)));
  let html = await tpl.text();
  html = html.replace(/\/\*GARRAB_CONFIG\*\/.*?\/\*END\*\//, JSON.stringify(inject));
  if (env.TURNSTILE_SITE_KEY !== "mock") {
    html = html.replace("<!--TURNSTILE-->", '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" async defer></script>');
  }
  return new Response(html, {
    headers: {
      ...BASE_HEADERS,
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": csp,
      "permissions-policy": "camera=(self), microphone=(), geolocation=()",
    },
  });
}

// ---------------------------------------------------------------- landing page (garrabb.com)

const LANDING_PAGES: Record<string, string> = { "/": "/landing.html", "/ar": "/landing-ar.html", "/ar/": "/landing-ar.html" };
const LANDING_FILES = new Set([
  "/landing.css", "/landing.js", "/partners.js", "/pixel.js", "/robots.txt", "/sitemap.xml", "/llms.txt", "/og-en.png", "/og-ar.png",
  "/favicon.ico", "/favicon.svg", "/favicon-32.png", "/apple-touch-icon.png", "/email-logo.png", "/email-logo-dark.png",
]);

interface PublicOffer {
  open: boolean;
  endsAt: string;
  seatCap: number;
  seatsLeft: number;
  showSeats: boolean;
  introMonths: number;
  pct: number;
  setupFee: number;
  starter: { list: number; intro: number; after: number };
  growth: { list: number; intro: number; after: number };
  copy: { bannerEn: string; bannerAr: string };
}

/** The live founding offer from the API (null when closed or unreachable: the page then shows list prices). */
async function publicOffer(req: Request, env: Env): Promise<PublicOffer | null> {
  try {
    const r = await forward(new Request(req.url, { method: "GET" }), env, "/v1/offer");
    if (!r.ok) return null;
    const o = (await r.json()) as PublicOffer;
    return o.open ? o : null;
  } catch {
    return null;
  }
}

const escHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Banner, crossed-out prices, founding prices and the deadline, in the page's language. */
/** One plain sentence about the open offer (no HTML or quotes: also used inside the FAQ data for search engines). */
function offerSentence(o: PublicOffer, ar: boolean): string {
  const n = (piastres: number): string => (piastres / 100).toLocaleString(ar ? "ar-EG" : "en-US");
  const num = (x: number): string => x.toLocaleString(ar ? "ar-EG" : "en-US");
  const deadline = new Intl.DateTimeFormat(ar ? "ar-EG" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Cairo" }).format(new Date(o.endsAt));
  return ar
    ? ` عرض المؤسسين لحد ${deadline} لأول ${num(o.seatCap)} براند: Starter بـ${n(o.starter.intro)} وGrowth بـ${n(o.growth.intro)} جنيه في الشهر أول ${num(o.introMonths)} شهور، وبعدها خصم ${num(o.pct)}٪ على طول، والتركيب ببلاش.`
    : ` Founding offer until ${deadline}, for the first ${o.seatCap} brands: Starter ${n(o.starter.intro)} EGP and Growth ${n(o.growth.intro)} EGP a month for the first ${o.introMonths} months, then ${o.pct}% off for as long as you stay, and no setup fee.`;
}

function applyOffer(html: string, o: PublicOffer | null, ar: boolean, startUrl: string): string {
  html = html.split("{{OFFER_FAQ}}").join(o ? offerSentence(o, ar) : "");
  if (!o) return html.replace("<!--OFFER_BANNER-->", "").replace("<!--OFFER_NOTE-->", "");
  const n = (piastres: number): string => (piastres / 100).toLocaleString(ar ? "ar-EG" : "en-US");
  const num = (x: number): string => x.toLocaleString(ar ? "ar-EG" : "en-US");
  const deadline = new Intl.DateTimeFormat(ar ? "ar-EG" : "en-GB", { day: "numeric", month: "long", timeZone: "Africa/Cairo" }).format(new Date(o.endsAt));
  const seats = o.showSeats
    ? `<span class="seats">${ar ? `فاضل ${num(o.seatsLeft)} من ${num(o.seatCap)} مكان` : `${o.seatsLeft} of ${o.seatCap} founding spots left`}</span>`
    : "";
  const banner = `<div class="offer-banner" role="note"><div class="wrap"><span>${escHtml(ar ? o.copy.bannerAr : o.copy.bannerEn)}</span>${seats}<a href="${startUrl}">${ar ? "ابدأ التجربة ببلاش" : "Start your free pilot"}</a></div></div>`;
  const note = ar
    ? `<p class="offer-note">عرض المؤسسين لحد ${deadline}: التركيب ببلاش (بدل ${n(o.setupFee)} جنيه)، وأسعار المؤسسين أول ${num(o.introMonths)} شهور، وبعدها خصم ${num(o.pct)}٪ على طول. لأول ${num(o.seatCap)} براند.${seats ? ` ${seats}` : ""}</p>`
    : `<p class="offer-note">Founding offer until ${deadline}: free setup (normally ${n(o.setupFee)} EGP), founding prices for your first ${o.introMonths} months, then ${o.pct}% off for as long as you stay. For the first ${o.seatCap} brands.${seats ? ` ${seats}` : ""}</p>`;
  let out = html.replace("<!--OFFER_BANNER-->", banner).replace("<!--OFFER_NOTE-->", note);
  for (const plan of ["starter", "growth"] as const) {
    const p = o[plan];
    const price = `<p class="price" data-plan="${plan}"><s>${n(p.list)}</s> ${n(p.intro)} <span>${ar ? "جنيه / شهر" : "EGP / month"}</span></p><p class="small founding-line">${
      ar
        ? `سعر المؤسسين أول ${num(o.introMonths)} شهور، وبعدها ${n(p.after)} جنيه (خصم ${num(o.pct)}٪ على طول).`
        : `Founding price for your first ${o.introMonths} months, then ${n(p.after)} EGP (${o.pct}% off for as long as you stay).`
    }</p>`;
    out = out.replace(new RegExp(`<p class="price" data-plan="${plan}">[\\s\\S]*?</p>`), price);
  }
  return out;
}

async function landingPage(req: Request, env: Env, file: string, indexable: boolean): Promise<Response> {
  const res = await env.ASSETS.fetch(new Request(new URL(file, req.url)));
  const startUrl = `https://${env.APP_HOST ?? new URL(req.url).host}/start`;
  const html = applyOffer(await res.text(), await publicOffer(req, env), file.includes("-ar"), startUrl);
  const headers: Record<string, string> = {
    ...BASE_HEADERS,
    "content-type": "text/html; charset=utf-8",
    // Short, so closing the offer in the admin reaches visitors within a minute.
    "cache-control": "public, max-age=60",
    "content-security-policy": pageCsp(env, "", true),
    // Keep the referrer for outbound links from marketing pages (WhatsApp, the app) — still nothing sensitive here.
    "referrer-policy": "strict-origin-when-cross-origin",
  };
  if (!indexable) headers["x-robots-tag"] = "noindex"; // staging/dev copies must never compete with garrabb.com
  return new Response(html, { headers });
}

const path0 = (req: Request): string => new URL(req.url).pathname;

async function landingFile(req: Request, env: Env): Promise<Response> {
  const res = await env.ASSETS.fetch(req);
  let out = new Response(res.body, res);
  if (new URL(req.url).pathname === "/llms.txt" && res.ok) {
    // AI assistants read this: state the founding offer while it's open, nothing once it closes.
    const o = await publicOffer(req, env);
    const text = (await res.text()).replace("{{OFFER_LLMS}}", o ? `-${offerSentence(o, false)}` : "").replace(/\n{3,}/g, "\n\n");
    out = new Response(text, res);
    out.headers.set("cache-control", "public, max-age=60");
  }
  for (const [k, v] of Object.entries(BASE_HEADERS)) out.headers.set(k, v);
  if (path0(req) !== "/llms.txt") out.headers.set("cache-control", "public, max-age=3600");
  const path = new URL(req.url).pathname;
  if (path.endsWith(".txt")) out.headers.set("content-type", "text/plain; charset=utf-8");
  if (path.endsWith(".js") || path.endsWith(".css")) out.headers.set("cache-control", "public, max-age=300"); // design changes reach visitors within minutes
  return out;
}

/** robots.txt on the app host: public pages yes; brand portal, payments and the try-on internals no. */
function appRobots(env: Env): Response {
  const body =
    env.ENVIRONMENT === "prod"
      ? [
          "User-agent: *",
          "Allow: /start",
          "Allow: /privacy",
          "Allow: /terms",
          "Disallow: /portal",
          "Disallow: /portal-api/",
          "Disallow: /pay",
          "Disallow: /pay-api/",
          "Disallow: /frame",
          "Disallow: /api/",
          "Disallow: /pi/",
          "Disallow: /bl/",
          "",
          `Sitemap: https://${env.LANDING_HOST ?? "garrabb.com"}/sitemap.xml`,
        ].join("\n")
      : "User-agent: *\nDisallow: /"; // staging and dev: never indexed
  return new Response(`${body}\n`, { headers: { ...BASE_HEADERS, "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}

/** Garrab Partners area on the landing page: /api/partners/<action> → API /v1/partners/<action>. */
function partnersApiPath(p: string): string | null {
  const m = /^\/api\/partners\/(apply|signin|verify|me|leads|signout|click)$/.exec(p);
  return m ? `/v1/partners/${m[1]}` : null;
}

/** Forward to the API Worker, keeping cookies; the API checks Origin itself. */
function forward(req: Request, env: Env, path: string): Promise<Response> {
  const url = new URL(req.url);
  if (env.ENVIRONMENT === "dev" && env.API_DEV_URL) return fetch(new Request(`${env.API_DEV_URL}${path}${url.search}`, req));
  return env.API.fetch(new Request(`https://api.internal${path}${url.search}`, req));
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const p = url.pathname;

    // Marketing site: garrabb.com (www redirects to it). Only the landing files live there; anything
    // else (/start, /portal, /privacy…) goes to the app host.
    const landing = env.LANDING_HOST;
    if (landing && url.hostname === `www.${landing}`) return Response.redirect(`https://${landing}${p}${url.search}`, 301);
    if (landing && url.hostname === landing) {
      if (LANDING_PAGES[p]) return landingPage(req, env, LANDING_PAGES[p], true);
      if (LANDING_FILES.has(p)) return landingFile(req, env);
      const partnerApi = partnersApiPath(p);
      if (partnerApi) return forward(req, env, partnerApi);
      if (p === "/partners" || p === "/partners/") return Response.redirect(`https://${landing}/#partners`, 302);
      if (p === "/ar/partners") return Response.redirect(`https://${landing}/ar#partners`, 302);
      return Response.redirect(`https://${env.APP_HOST ?? landing}${p}${url.search}`, 301);
    }

    if (env.APP_HOST && env.ENVIRONMENT !== "dev" && url.hostname !== env.APP_HOST) {
      const cdnWidget = url.hostname.startsWith("cdn.") && p === "/w.js";
      if (!cdnWidget) return Response.redirect(`https://${env.APP_HOST}${p}${url.search}`, 301);
    }

    // App host: the landing page lives on the marketing host in prod; elsewhere it's shown here (noindex).
    if (LANDING_PAGES[p]) {
      if (landing) return Response.redirect(`https://${landing}${p === "/" ? "/" : p}`, 301);
      return landingPage(req, env, LANDING_PAGES[p], false);
    }
    if (p === "/robots.txt") return appRobots(env);
    if (p === "/llms.txt") return landingFile(req, env); // carries the live offer text

    if (p.startsWith("/portal-api/")) return forward(req, env, p);
    const productImage = /^\/pi\/([A-Z0-9]{26})\/([a-z0-9]{26}\.(?:jpg|png|webp))$/.exec(p);
    if (productImage && (req.method === "GET" || req.method === "HEAD")) return forward(req, env, `/v1/product-image/${productImage[1]}/${productImage[2]}`);
    // Brand logos (portal → Your brand look), served from our own address like product photos.
    const brandLogo = /^\/bl\/([A-Za-z0-9_]{1,40})\/([a-z0-9]{26}\.(?:jpg|png|webp))$/.exec(p);
    if (brandLogo && (req.method === "GET" || req.method === "HEAD")) return forward(req, env, `/v1/brand-logo/${brandLogo[1]}/${brandLogo[2]}`);
    const payApi = /^\/pay-api\/([A-Za-z0-9]{32})(\/claim)?$/.exec(p);
    if (payApi) return forward(req, env, `/v1/pay/${payApi[1]}${payApi[2] ?? ""}`);
    const payPdf = /^\/pay\/([A-Za-z0-9]{32})\/invoice\.pdf$/.exec(p);
    if (payPdf) return forward(req, env, `/v1/pay/${payPdf[1]}/pdf`);
    if (p === "/api/start" && req.method === "POST") return forward(req, env, "/v1/start");
    if (p === "/api/contact" && req.method === "POST") return forward(req, env, "/v1/contact");
    if (p === "/api/offer" && req.method === "GET") return forward(req, env, "/v1/offer");
    const partnerApi = partnersApiPath(p); // local and staging: the landing page lives on this host
    if (partnerApi) return forward(req, env, partnerApi);
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });

    const cfg = { api: env.API_ORIGIN, turnstileSiteKey: env.TURNSTILE_SITE_KEY };
    if (FRAME_RE.test(p)) return template(req, env, "/frame.html", frameCsp(env, true), cfg);
    if (HOSTED_RE.test(p)) return template(req, env, "/frame.html", frameCsp(env, false), cfg);
    if (p === "/start") return template(req, env, "/start.html", pageCsp(env, "", true), cfg);
    if (/^\/pay\/[A-Za-z0-9]{32}\/?$/.test(p)) {
      const res = await env.ASSETS.fetch(new Request(new URL("/pay.html", req.url)));
      return new Response(res.body, {
        headers: { ...BASE_HEADERS, "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": pageCsp(env), "x-robots-tag": "noindex" },
      });
    }
    if (p === "/privacy" || p === "/terms") {
      const res = await env.ASSETS.fetch(new Request(new URL(`${p}.html`, req.url)));
      return new Response(res.body, { headers: { ...BASE_HEADERS, "content-type": "text/html; charset=utf-8", "content-security-policy": pageCsp(env) } });
    }
    if (p === "/portal" || (p.startsWith("/portal/") && !p.startsWith("/portal/assets/"))) {
      const res = await env.ASSETS.fetch(new Request(new URL("/portal/index.html", req.url)));
      return new Response(res.body, {
        headers: { ...BASE_HEADERS, "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": pageCsp(env) },
      });
    }
    if (p === "/frame.html" || p === "/start.html" || p === "/pay.html") return new Response("Not found", { status: 404 });

    const res = await env.ASSETS.fetch(req);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(BASE_HEADERS)) out.headers.set(k, v);
    if (p === "/w.js") {
      // Short cache: a widget fix reaches every shop within 5 minutes.
      out.headers.set("cache-control", "public, max-age=300");
      out.headers.set("access-control-allow-origin", "*");
    }
    return out;
  },
} satisfies ExportedHandler<Env>;
