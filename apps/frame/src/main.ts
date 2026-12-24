/**
 * The try-on flow. Runs on our own origin (app.<domain>), either:
 *  - inside the widget's iframe:   /frame#ctx=…&p=<productId>&k=<kind>&lang=en|ar
 *  - as the hosted link page:      /t/<brandSlug>/<productId>?lang=ar
 *
 * The shopper's photo only ever exists in this page's memory and in one request to our API.
 * The result is shown from a blob: URL that is revoked when the flow closes.
 */
import { dir, langFromPage, tryOnStrings, type Lang } from "@garrab/shared/strings";
import { PHOTO } from "@garrab/shared/plans";
import { removeCornerMarks } from "@garrab/shared/watermark";

declare global {
  interface Window {
    __GARRAB__: { api: string; turnstileSiteKey: string };
    turnstile?: {
      render(el: HTMLElement, opts: Record<string, unknown>): string;
      execute(id: string): void;
      reset(id: string): void;
    };
  }
}

type Kind = "clothing" | "accessory" | "decor";
type S = ReturnType<typeof tryOnStrings>;

interface State {
  mode: "widget" | "hosted";
  ctx: string;
  productId: string;
  kind: Kind;
  lang: Lang;
  t: S;
  privacyClaim: boolean;
  /** Starter or Growth and a clothing product with sizes: offer "Find my size". */
  sizeFinder: boolean;
  /** The product's sizes and the brand's size chart, for the size advisor. */
  size?: SizeInfo | null;
  /** The last size answer in this window (cleared when the shopper forgets their answers). */
  sizeAnswer?: SizeAnswer | null;
  hosted?: { slug: string; brand: string; title: string; image: string | null; buyUrl: string | null };
  /** The product's photo in the widget (website) flow, for the waiting screen. */
  productImage?: string | null;
  /** The brand's look (colour, logo). */
  look?: Look | null;
  resultUrl: string | null;
  hadPhoto: boolean;
  /** Home décor: the prepared room photo and the suggested spots, kept in memory only for "Try another spot". */
  room?: { photo: Blob; name: string; url: string; spots: Spot[] | null } | null;
}

interface Spot {
  x: number;
  y: number;
  label: string;
  labelAr: string;
}

const cfg = window.__GARRAB__;
const root = document.getElementById("app") as HTMLElement;
const live = document.getElementById("live") as HTMLElement;

// ---------------------------------------------------------------------------
// tiny DOM helper

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string | null)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const c of children) if (c !== null) el.append(c);
  return el;
}

// ---------------------------------------------------------------------------
// The brand's own look (portal → Your brand look): its colour on buttons and links, its logo on top.

interface Look {
  name: string;
  slug?: string;
  color?: string | null;
  /** Text and links (null = automatic from the button colour). */
  textColor?: string | null;
  logo?: string | null;
}

function lum(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number): number => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(n >> 16) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
}
const ratio = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Paint buttons and links in the brand's colour; text on it is dark or light, whichever reads (WCAG AA). */
function applyLook(look: Look | null | undefined): void {
  const hex = (v: string | null | undefined): string | null => (v && /^#[0-9a-f]{6}$/i.test(v) ? v : null);
  const c = hex(look?.color);
  const t = hex(look?.textColor);
  if (!c && !t) return;
  const s = document.documentElement.style;
  const paper = lum("#FCFBF8");
  const readable = (x: string | null): x is string => !!x && ratio(lum(x), paper) >= 4.5;
  if (c) {
    const L = lum(c);
    s.setProperty("--brand", c);
    s.setProperty("--on-brand", ratio(L, lum("#0F1A13")) > ratio(L, lum("#FFFFFF")) ? "#0F1A13" : "#FFFFFF");
  }
  // Links and small text: the brand's text colour if it chose one, else the button colour; each only when
  // readable on the page (4.5:1), otherwise near-black.
  s.setProperty("--brand-ink", readable(t) ? t : readable(c) ? c : "#0F1A13");
  // Headings take the text colour only when the brand chose one.
  if (readable(t)) s.setProperty("--brand-text", t);
}

/**
 * A product photo with any shop logo stamped in its corner removed before it's shown (our own uploaded
 * photos: same address as this page, so the browser lets us read the pixels). Hidden until ready so the
 * logo never flashes; photos from elsewhere show as they are.
 */
function productImg(src: string, attrs: Record<string, string> = {}): HTMLElement {
  const img = h("img", { src, alt: "", class: "pimg", ...attrs }) as HTMLImageElement;
  let ours = false;
  try {
    ours = new URL(src, location.href).origin === location.origin;
  } catch {
    /* odd address: show as is */
  }
  if (!ours) {
    img.classList.add("ready");
    return img;
  }
  const done = (): void => img.classList.add("ready");
  img.addEventListener(
    "load",
    () => {
      try {
        const scale = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight, 1));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.naturalWidth * scale));
        c.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = c.getContext("2d", { willReadFrequently: true });
        if (!ctx) return done();
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const data = ctx.getImageData(0, 0, c.width, c.height);
        if (!removeCornerMarks(data.data, c.width, c.height)) return done();
        ctx.putImageData(data, 0, 0);
        c.toBlob((b) => {
          if (b) img.src = URL.createObjectURL(b);
          done();
        }, "image/jpeg", 0.92);
      } catch {
        done();
      }
    },
    { once: true },
  );
  img.addEventListener("error", done, { once: true });
  return img;
}

/** The brand's logo (or its name), for the top of the page. */
function brandMark(look: Look | null | undefined, cls = "brandmark"): HTMLElement | null {
  if (!look) return null;
  if (look.logo) return h("p", { class: cls }, h("img", { src: look.logo, alt: look.name }));
  return null;
}

/**
 * Footer on every try-on page: a quiet "get this for your shop" link that remembers which brand's page it
 * came from (/start?ref=<brand>), and the company line. Lives outside #app, so screens never wipe it.
 */
function footer(lang: Lang, slug: string | undefined): void {
  if (document.querySelector("footer.powered")) return;
  const t = tryOnStrings(lang);
  const start = `${location.origin}/start${slug ? `?ref=${encodeURIComponent(slug)}` : ""}`;
  document.body.append(
    h(
      "footer",
      { class: "powered" },
      h("a", { href: start, target: "_blank", rel: "noopener" }, t.getGarrab),
      h("a", { href: "https://www.theinfinisync.com", target: "_blank", rel: "noopener" }, t.poweredBy),
    ),
  );
}

function show(...nodes: (Node | null)[]): void {
  root.replaceChildren(...nodes.filter((n): n is Node => n !== null));
  // Focus the heading (announced by screen readers, no ring); Tab reaches the main button next.
  const focusable = root.querySelector<HTMLElement>("h1") ?? root.querySelector<HTMLElement>("[data-autofocus]");
  focusable?.focus();
}

function announce(text: string): void {
  live.textContent = text;
}

// ---------------------------------------------------------------------------
// API

function sendEvent(st: State, e: string): void {
  try {
    void fetch(`${cfg.api}/v1/events`, {
      method: "POST",
      body: JSON.stringify({ ctx: st.ctx, e, p: st.productId }),
      headers: { "content-type": "text/plain" },
      keepalive: true,
      credentials: "omit",
    }).catch(() => undefined);
  } catch {
    /* analytics never break the flow */
  }
}

const isHeic = (f: File): boolean => /^image\/hei[cf]/i.test(f.type) || /\.hei[cf]$/i.test(f.name);

/** Open a photo: the fast way first, then the way the page shows images (Safari reads iPhone HEIC there). */
async function decode(file: File): Promise<{ src: CanvasImageSource; w: number; h: number; done: () => void }> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { src: bmp, w: bmp.width, h: bmp.height, done: () => bmp.close() };
  } catch {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
    return { src: img, w: img.naturalWidth, h: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
  }
}

/**
 * Decode, downscale and re-encode as JPEG. Drops EXIF (location, device) and converts HEIC.
 * A HEIC photo the browser can't open at all (Chrome on a Mac) is sent as it is: the server removes its
 * location and device details before it goes anywhere (stripHeicMetadata).
 */
export async function prepare(file: File): Promise<Blob> {
  if (file.size > PHOTO.maxBytes * 3) throw new Error("too_large");
  let pic: Awaited<ReturnType<typeof decode>>;
  try {
    pic = await decode(file);
  } catch (e) {
    if (isHeic(file) && file.size <= PHOTO.maxBytes) return file;
    throw e;
  }
  const scale = Math.min(1, PHOTO.maxSidePx / Math.max(pic.w, pic.h));
  const w = Math.round(pic.w * scale);
  const hgt = Math.round(pic.h * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = hgt;
  const c2d = canvas.getContext("2d");
  if (!c2d) throw new Error("canvas");
  c2d.drawImage(pic.src, 0, 0, w, hgt);
  pic.done();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.9));
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) throw new Error("encode");
  return blob;
}

let turnstileId: string | null = null;
let pending: { ok: (t: string) => void; fail: () => void } | null = null;

/** One fresh Turnstile token per try-on. Invisible unless Cloudflare needs an interaction. */
async function turnstileToken(): Promise<string> {
  if (cfg.turnstileSiteKey === "mock") return "mock";
  const ts = window.turnstile;
  if (!ts) throw new Error("bot_check");
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("bot_check")), 20_000);
    pending = {
      ok: (t) => {
        clearTimeout(timer);
        resolve(t);
      },
      fail: () => {
        clearTimeout(timer);
        reject(new Error("bot_check"));
      },
    };
    if (turnstileId === null) {
      turnstileId = ts.render(document.getElementById("ts") as HTMLElement, {
        sitekey: cfg.turnstileSiteKey,
        size: "flexible",
        appearance: "interaction-only",
        callback: (t: string) => pending?.ok(t),
        "error-callback": () => pending?.fail(),
      });
    } else {
      ts.reset(turnstileId);
      ts.execute(turnstileId);
    }
  });
}

// ---------------------------------------------------------------------------
// Screens

function chip(t: S): HTMLElement {
  return h("span", { class: "chip" }, t.aiPreview);
}

function startScreen(st: State, error?: string): void {
  const t = st.t;
  const uploadLabel = st.kind === "decor" ? t.uploadRoom : t.upload;
  // The visible button opens this input; it stays out of the tab order but keeps a name for screen readers.
  const input = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp,image/heic,image/heif", class: "sr-only", id: "photo", tabindex: "-1", "aria-label": uploadLabel });
  const pick = h("button", { type: "button", class: "btn primary", "data-autofocus": "" }, uploadLabel);
  pick.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const f = input.files?.[0];
    input.value = "";
    if (f) void run(st, f);
  });

  const hosted = st.hosted;
  show(
    hosted
      ? h(
          "header",
          { class: "product hosted-hero" },
          hosted.image ? h("figure", { class: "look" }, productImg(hosted.image)) : null,
          h(
            "div",
            { class: "product-text" },
            brandMark(st.look) ?? h("p", { class: "brand" }, hosted.brand),
            h("h1", { tabindex: "-1" }, hosted.title),
          ),
        )
      : h("div", {}, brandMark(st.look), h("h1", { tabindex: "-1", class: "title" }, st.kind === "decor" ? t.buttonRoom : t.buttonTryOn)),
    error ? h("p", { class: "error", role: "alert" }, error) : null,
    tipsBox(st),
    pick,
    input,
    st.sizeFinder ? sizeButton(st) : null,
    h("p", { class: "small" }, t.consent),
    h("p", { class: "small muted" }, t.expectation),
    st.privacyClaim ? h("p", { class: "small muted" }, t.privacy) : null,
    closeButton(st),
  );
}

/** Three quick tips for a good photo (people or rooms), shown above the upload button. */
function tipsBox(st: State): HTMLElement {
  const t = st.t;
  const tips = st.kind === "decor" ? [t.tipRoom1, t.tipRoom2, t.tipRoom3] : [t.tipPerson1, t.tipPerson2, t.tipPerson3];
  return h("div", { class: "tips" }, h("p", { class: "tips-title" }, t.tipsTitle), h("ul", {}, ...tips.map((x) => h("li", {}, x))));
}

/** Waiting for the preview: the product, and three steps that tick along (the real call has no progress). */
function progressScreen(st: State): void {
  const t = st.t;
  const steps = [t.progressStep1, t.progressStep2, t.progressStep3].map((x, i) => h("li", { class: i === 0 ? "now" : "" }, x));
  const image = st.hosted?.image ?? st.productImage ?? null;
  const box = h(
    "div",
    { class: "progress", "aria-busy": "true" },
    image ? h("figure", { class: "progress-look" }, productImg(image), h("div", { class: "spinner", "aria-hidden": "true" })) : h("div", { class: "spinner", "aria-hidden": "true" }),
    h("h1", { tabindex: "-1" }, t.progress),
    h("ol", { class: "progress-steps", "aria-hidden": "true" }, ...steps),
    h("p", { class: "muted progress-hint" }, t.progressHint),
  );
  show(box);
  announce(t.progress);
  const advance = (i: number): void => {
    if (!box.isConnected) return; // the preview arrived (or failed): stop
    steps.forEach((el, j) => el.setAttribute("class", j < i ? "done" : j === i ? "now" : ""));
  };
  setTimeout(() => advance(1), 4000);
  setTimeout(() => advance(2), 13000);
}

function resultScreen(st: State, url: string): void {
  const t = st.t;
  const img = h("img", { src: url, alt: t.aiPreview, class: "result" });
  const dl = h("a", { href: url, download: "preview.jpg", class: "btn primary", "data-autofocus": "" }, t.download);
  const buy =
    st.mode === "hosted" && st.hosted?.buyUrl && /^https?:\/\//i.test(st.hosted.buyUrl) // only real web addresses become links
      ? h("a", { href: st.hosted.buyUrl, target: "_blank", rel: "noopener", class: "btn accent" }, t.buy)
      : null;
  buy?.addEventListener("click", () => sendEvent(st, "buy_click"));
  show(
    h("h1", { tabindex: "-1", class: "sr-only" }, t.aiPreview),
    h("figure", { class: "frame" }, chip(t), img),
    h("p", { class: "small" }, t.disclaimer),
    buy,
    dl,
    st.room ? anotherSpot(st) : null,
    closeButton(st),
  );
}

function anotherSpot(st: State): HTMLElement {
  const b = h("button", { type: "button", class: "btn ghost" }, st.t.spotAgain);
  b.addEventListener("click", () => {
    if (st.resultUrl) URL.revokeObjectURL(st.resultUrl);
    st.resultUrl = null;
    if (st.room) spotScreen(st);
  });
  return b;
}

function closeButton(st: State): HTMLElement {
  const b = h("button", { type: "button", class: "btn ghost" }, st.mode === "hosted" ? st.t.allProducts : st.t.close);
  b.addEventListener("click", () => close(st));
  return b;
}

/** Forget the photo and the result. */
function wipe(st: State): void {
  if (st.resultUrl) URL.revokeObjectURL(st.resultUrl);
  st.resultUrl = null;
  if (st.room) URL.revokeObjectURL(st.room.url);
  st.room = null;
}

function close(st: State): void {
  const had = st.hadPhoto;
  wipe(st);
  st.hadPhoto = false;
  if (st.mode === "widget") {
    root.replaceChildren();
    parent.postMessage({ type: "garrab:close", deleted: had }, "*");
  } else if (st.hosted) {
    // Hosted link: back to the brand page with every product (the photo is already forgotten).
    location.assign(`/t/${st.hosted.slug}${new URLSearchParams(location.search).get("lang") ? `?lang=${st.lang}` : ""}`);
  } else {
    startScreen(st);
    if (had) root.prepend(h("p", { class: "note", role: "status" }, st.t.closed));
  }
}

// ---------------------------------------------------------------------------
// Size advisor (Starter and Growth). With the brand's size chart the answer is plain maths on our server
// (no AI); without one, an estimate from the shopper's usual size. Answers are sent once and kept nowhere
// on our side; on this device only if the shopper ticks "Remember".

type Gender = "women" | "men";
type Prefer = "close" | "designed" | "relaxed";
type Area = "bust" | "waist" | "hips";
interface SizeAnswers {
  gender: Gender;
  heightCm: number;
  weightKg: number;
  shape: { bust: number; stomach: number; hips: number };
  prefer: Prefer;
  usualSize?: string | undefined;
  remember: boolean;
}
type Range = [number, number];
interface ChartRow {
  size: string;
  bust?: Range;
  waist?: Range;
  hips?: Range;
  length?: Range;
}
interface SizeInfo {
  sizes: string[];
  chart: { measure: "body" | "garment"; rows: ChartRow[] } | null;
  gender: Gender | null;
}
interface SizeFitRow {
  size: string;
  match: number;
  areas: { area: Area; status: "snug" | "ideal" | "roomy"; pos: number }[];
}
type SizeAnswer =
  | { source: "chart"; size: string; alternative: string | null; match: number; sizes: SizeFitRow[]; you: number; limit: "small" | "large" | null }
  | { source: "ai" | "rules"; size: string; alternative: string | null; confidence: "medium" | "low"; reasons: string[] };

const SIZE_KEY = "garrab-size-v2";
const fill = (tpl: string, v: Record<string, string | number>): string => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));
const clampN = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

function savedAnswers(): SizeAnswers | null {
  try {
    const j = JSON.parse(localStorage.getItem(SIZE_KEY) ?? "null") as SizeAnswers | null;
    if (!j || (j.gender !== "women" && j.gender !== "men") || !(j.heightCm >= 120 && j.heightCm <= 220) || !(j.weightKg >= 30 && j.weightKg <= 250)) return null;
    const sh = (n: unknown): number => (n === -1 || n === 1 ? n : 0);
    const prefer: Prefer = j.prefer === "close" || j.prefer === "relaxed" ? j.prefer : "designed";
    return { gender: j.gender, heightCm: Math.round(j.heightCm), weightKg: Math.round(j.weightKg), shape: { bust: sh(j.shape?.bust), stomach: sh(j.shape?.stomach), hips: sh(j.shape?.hips) }, prefer, usualSize: typeof j.usualSize === "string" ? j.usualSize.slice(0, 10) : undefined, remember: true };
  } catch {
    return null;
  }
}

function keepAnswers(a: SizeAnswers): void {
  try {
    if (a.remember) localStorage.setItem(SIZE_KEY, JSON.stringify(a));
    else localStorage.removeItem(SIZE_KEY);
  } catch {
    /* storage blocked: nothing kept */
  }
}

function forgetAnswers(): void {
  try {
    localStorage.removeItem(SIZE_KEY);
  } catch {
    /* nothing to forget */
  }
}

function defaultAnswers(st: State): SizeAnswers {
  const g = st.size?.gender ?? "women";
  return { gender: g, heightCm: g === "men" ? 175 : 162, weightKg: g === "men" ? 75 : 62, shape: { bust: 0, stomach: 0, hips: 0 }, prefer: "designed", remember: true };
}

function sizeButton(st: State): HTMLElement {
  const b = h("button", { type: "button", class: "btn ghost" }, st.t.buttonSize);
  const a = savedAnswers();
  b.addEventListener("click", () => {
    if (st.sizeAnswer && a) sizeResult(st, st.sizeAnswer, a);
    else sizeStep(st, 1, a ?? defaultAnswers(st));
  });
  // Answers saved on this device and a size chart: show their size straight away (maths only, no AI call).
  if (a && st.size?.chart) {
    const label = (r: SizeAnswer): void => {
      if (r.source === "chart") b.textContent = fill(st.t.sizeQuick, { size: r.size, n: r.match });
    };
    if (st.sizeAnswer) label(st.sizeAnswer);
    else
      void askSize(st, a).then((r) => {
        if (!r) return;
        st.sizeAnswer = r;
        label(r);
      });
  }
  return b;
}

/** "Find my size | Size chart" switch, when the brand has a chart. */
function sizeTabs(st: State, on: "find" | "chart", a: SizeAnswers): HTMLElement | null {
  if (!st.size?.chart) return null;
  const tab = (id: "find" | "chart", label: string): HTMLElement => {
    const b = h("button", { type: "button", class: `seg-btn${on === id ? " on" : ""}`, "aria-pressed": on === id ? "true" : "false" }, label);
    b.addEventListener("click", () => {
      if (id === on) return;
      if (id === "chart") sizeChartScreen(st, a);
      else if (st.sizeAnswer) sizeResult(st, st.sizeAnswer, a);
      else sizeStep(st, 1, a);
    });
    return b;
  };
  return h("div", { class: "seg" }, tab("find", st.t.buttonSize), tab("chart", st.t.sizeTabChart));
}

const SVG = "http://www.w3.org/2000/svg";
function svg(tag: string, attrs: Record<string, string>): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

/** A simple outline that grows with height and weight. Decorative. */
function figure(a: SizeAnswers): SVGElement {
  const bmi = a.weightKg / (a.heightCm / 100) ** 2;
  const w = clampN((bmi - 16) / 22, 0, 1);
  const tall = clampN((a.heightCm - 140) / 70, 0, 1);
  const top = 200 - (150 + 46 * tall);
  const y = (f: number): number => top + (200 - top) * f;
  const sh = 15 + 10 * w + (a.gender === "men" ? 4 : 0);
  const wa = 9 + 12 * w + 3 * a.shape.stomach;
  const hi = 13 + 11 * w + (a.gender === "men" ? -1 : 3) + 3 * a.shape.hips;
  const bu = sh - 2 + 3 * a.shape.bust;
  const d = [
    `M ${50 - sh} ${y(0.19)}`,
    `L ${50 - bu} ${y(0.3)}`,
    `L ${50 - wa} ${y(0.44)}`,
    `L ${50 - hi} ${y(0.55)}`,
    `L ${50 - hi + 3} ${y(1)}`,
    `L 49 ${y(1)}`,
    `L 50 ${y(0.6)}`,
    `L 51 ${y(1)}`,
    `L ${50 + hi - 3} ${y(1)}`,
    `L ${50 + hi} ${y(0.55)}`,
    `L ${50 + wa} ${y(0.44)}`,
    `L ${50 + bu} ${y(0.3)}`,
    `L ${50 + sh} ${y(0.19)}`,
    "Z",
  ].join(" ");
  const g = svg("svg", { viewBox: "0 0 100 200", class: "figure", "aria-hidden": "true", focusable: "false" });
  g.append(svg("circle", { cx: "50", cy: String(y(0.08)), r: String(7 + 2 * tall) }), svg("path", { d }));
  return g;
}

/** A small torso for the shape choices: one area narrower, average or wider. */
function shapeIcon(area: "bust" | "stomach" | "hips", v: number): SVGElement {
  const sh = 12 + (area === "bust" ? 3 * v : 0);
  const wa = 8 + (area === "stomach" ? 4 * v : 0);
  const hi = 11 + (area === "hips" ? 3 * v : 0);
  const d = `M ${20 - sh} 6 L ${20 - wa} 20 L ${20 - hi} 32 L ${20 + hi} 32 L ${20 + wa} 20 L ${20 + sh} 6 Z`;
  const g = svg("svg", { viewBox: "0 0 40 38", class: "shape-icon", "aria-hidden": "true", focusable: "false" });
  g.append(svg("path", { d }));
  return g;
}

/** Real radio buttons, drawn as cards (keyboard arrows and screen readers work as usual). */
function choice<T extends string | number>(name: string, legend: string, options: { value: T; label: string; hint?: string; icon?: SVGElement }[], value: T, onPick: (v: T) => void, cls = "opts"): HTMLElement {
  const fs = h("fieldset", { class: cls }, h("legend", {}, legend));
  for (const o of options) {
    const input = h("input", { type: "radio", name, value: String(o.value), class: "sr-only" });
    input.checked = o.value === value;
    input.addEventListener("change", () => input.checked && onPick(o.value));
    const body = h("span", { class: "opt-body" });
    if (o.icon) body.append(o.icon);
    body.append(h("span", { class: "opt-label" }, o.label));
    if (o.hint) body.append(h("span", { class: "opt-hint" }, o.hint));
    fs.append(h("label", { class: "opt" }, input, body));
  }
  return fs;
}

function slider(id: string, label: string, unit: string, min: number, max: number, value: number, t: S, onChange: (v: number) => void): HTMLElement {
  const out = h("output", { for: id, class: "slider-value" }, `${value} ${unit}`);
  const input = h("input", { type: "range", id, min: String(min), max: String(max), step: "1", value: String(value) });
  const set = (v: number): void => {
    const n = clampN(Math.round(v), min, max);
    input.value = String(n);
    input.setAttribute("aria-valuetext", `${n} ${unit}`);
    out.textContent = `${n} ${unit}`;
    onChange(n);
  };
  input.setAttribute("aria-valuetext", `${value} ${unit}`);
  input.addEventListener("input", () => set(Number(input.value)));
  const step = (d: number, word: string, sign: string): HTMLElement => {
    const b = h("button", { type: "button", class: "step-btn", "aria-label": `${label}: ${word}` }, sign);
    b.addEventListener("click", () => set(Number(input.value) + d));
    return b;
  };
  return h(
    "div",
    { class: "slider" },
    h("div", { class: "slider-head" }, h("label", { for: id }, label), out),
    h("div", { class: "slider-row" }, step(-1, t.sizeLess, "−"), input, step(1, t.sizeMore, "+")),
  );
}

function sizeStep(st: State, step: 1 | 2 | 3, a: SizeAnswers, error?: string): void {
  const t = st.t;
  const back = h("button", { type: "button", class: "btn ghost" }, t.sizeBack);
  back.addEventListener("click", () => (step === 1 ? startScreen(st) : sizeStep(st, (step - 1) as 1 | 2, a)));
  const next = h("button", { type: "button", class: "btn primary" }, step === 3 ? t.sizeSee : t.sizeContinue);
  const head = [
    sizeTabs(st, "find", a),
    h("p", { class: "brand" }, fill(t.sizeStep, { n: step, total: 3 })),
  ];
  if (step === 1) {
    let fig = figure(a);
    const redraw = (): void => {
      const f = figure(a);
      fig.replaceWith(f);
      fig = f;
    };
    const gender = choice<Gender>("sz-gender", t.sizeStep1Title, [{ value: "women", label: t.sizeWomen }, { value: "men", label: t.sizeMen }], a.gender, (v) => {
      a.gender = v;
      redraw();
    }, "opts seg-opts");
    next.addEventListener("click", () => sizeStep(st, 2, a));
    show(
      ...head,
      h("h1", { tabindex: "-1", class: "title" }, t.sizeStep1Title),
      h("p", { class: "small muted" }, t.sizeStep1Intro),
      gender,
      h(
        "div",
        { class: "measure" },
        fig,
        h(
          "div",
          { class: "measure-controls" },
          slider("sz-h", t.sizeHeightLabel, t.sizeCm, 140, 210, a.heightCm, t, (v) => {
            a.heightCm = v;
            redraw();
          }),
          slider("sz-w", t.sizeWeightLabel, t.sizeKg, 35, 180, a.weightKg, t, (v) => {
            a.weightKg = v;
            redraw();
          }),
        ),
      ),
      next,
      back,
    );
    gender.querySelector("legend")?.classList.add("sr-only");
    return;
  }
  if (step === 2) {
    const row = (area: "bust" | "stomach" | "hips", legend: string, words: [string, string, string]): HTMLElement =>
      choice<number>(`sz-${area}`, legend, [-1, 0, 1].map((v, i) => ({ value: v, label: words[i]!, icon: shapeIcon(area, v) })), a.shape[area], (v) => (a.shape[area] = v), "opts shape-opts");
    next.addEventListener("click", () => sizeStep(st, 3, a));
    show(
      ...head,
      h("h1", { tabindex: "-1", class: "title" }, t.sizeStep2Title),
      h("p", { class: "small muted" }, t.sizeStep2Intro),
      row("bust", a.gender === "men" ? t.sizeChest : t.sizeBust, [t.shapeSlimmer, t.shapeAverage, t.shapeBroader]),
      row("stomach", t.sizeStomach, [t.shapeFlatter, t.shapeAverage, t.shapeRounder]),
      row("hips", t.sizeHips, [t.shapeSlimmer, t.shapeAverage, t.shapeFuller]),
      next,
      back,
    );
    return;
  }
  // Step 3: how they like it to fit (+ their usual size when the brand has no chart).
  const noChart = !st.size?.chart;
  const sizes = st.size?.sizes ?? [];
  if (noChart && a.usualSize && !sizes.some((x) => x.toUpperCase() === a.usualSize!.toUpperCase())) a.usualSize = undefined;
  const remember = h("input", { type: "checkbox", id: "sz-remember" });
  remember.checked = a.remember;
  next.addEventListener("click", () => {
    a.remember = remember.checked;
    if (noChart && !a.usualSize) return sizeStep(st, 3, a, t.sizeUsualPick);
    keepAnswers(a);
    void (async () => {
      show(h("div", { class: "progress", "aria-busy": "true" }, h("div", { class: "spinner", "aria-hidden": "true" }), h("h1", { tabindex: "-1" }, t.sizeSee)));
      const r = await askSize(st, a);
      if (!r) return sizeStep(st, 3, a, t.sizeError);
      st.sizeAnswer = r;
      sizeResult(st, r, a);
    })();
  });
  show(
    ...head,
    h("h1", { tabindex: "-1", class: "title" }, t.sizeStep3Title),
    h("p", { class: "small muted" }, t.sizeStep3Intro),
    error ? h("p", { class: "error", role: "alert" }, error) : null,
    choice<Prefer>(
      "sz-prefer",
      t.sizeStep3Title,
      [
        { value: "close", label: t.fitClose, hint: t.fitCloseHint },
        { value: "designed", label: t.fitDesigned, hint: t.fitDesignedHint },
        { value: "relaxed", label: t.fitRelaxed, hint: t.fitRelaxedHint },
      ],
      a.prefer,
      (v) => (a.prefer = v),
      "opts fit-opts",
    ),
    noChart
      ? choice<string>("sz-usual", t.sizeUsualPick, sizes.map((x) => ({ value: x, label: x })), a.usualSize ?? "", (v) => (a.usualSize = v), "opts chip-opts")
      : null,
    h("label", { class: "check", for: "sz-remember" }, remember, h("span", {}, t.sizeRemember)),
    h("p", { class: "small muted" }, t.sizeConsent),
    next,
    back,
  );
  root.querySelector(".fit-opts legend")?.classList.add("sr-only");
}

async function askSize(st: State, a: SizeAnswers): Promise<SizeAnswer | null> {
  try {
    const r = await fetch(`${cfg.api}/v1/size`, {
      method: "POST",
      credentials: "omit",
      headers: { "content-type": "text/plain" }, // JSON body as text: a "simple" request, no CORS pre-check
      body: JSON.stringify({
        ctx: st.ctx,
        product: st.productId,
        lang: st.lang,
        input: { v: 2, gender: a.gender, heightCm: a.heightCm, weightKg: a.weightKg, shape: a.shape, prefer: a.prefer, ...(a.usualSize ? { usualSize: a.usualSize } : {}) },
      }),
    });
    if (!r.ok) return null;
    return (await r.json()) as SizeAnswer;
  } catch {
    return null;
  }
}

function sizeResult(st: State, r: SizeAnswer, a: SizeAnswers): void {
  const t = st.t;
  const tryOn = h("button", { type: "button", class: "btn primary" }, st.kind === "decor" ? t.buttonRoom : t.buttonTryOn);
  tryOn.addEventListener("click", () => startScreen(st));
  const edit = h("button", { type: "button", class: "btn ghost" }, t.sizeEdit);
  edit.addEventListener("click", () => sizeStep(st, 1, a));
  const saved = savedAnswers() !== null;
  const forget = saved ? h("button", { type: "button", class: "linkish small" }, t.sizeForget) : null;
  forget?.addEventListener("click", () => {
    forgetAnswers();
    a.remember = false;
    st.sizeAnswer = null;
    forget.replaceWith(h("p", { class: "small muted", role: "status" }, t.sizeForgotten));
  });

  if (r.source !== "chart") {
    show(
      sizeTabs(st, "find", a),
      h("p", { class: "brand" }, t.sizeLabel),
      h("h1", { tabindex: "-1", class: "size-big" }, r.size),
      r.alternative ? h("p", {}, `${t.sizeAlt} `, h("strong", {}, r.alternative)) : null,
      h("ul", { class: "reasons" }, ...r.reasons.map((x) => h("li", {}, x))),
      h("p", { class: "small muted" }, r.confidence === "low" ? `${t.sizeLow} ${t.sizeNote}` : t.sizeNote),
      tryOn,
      edit,
      forget,
      closeButton(st),
    );
    return;
  }

  const order = r.sizes.map((x) => x.size);
  const areaName: Record<Area, string> = { bust: a.gender === "men" ? t.sizeChest : t.sizeBust, waist: t.sizeWaist, hips: t.sizeHips };
  const statusName = { snug: t.fitSnug, ideal: t.fitIdeal, roomy: t.fitRoomy };
  const ringSize = h("h1", { tabindex: "-1", class: "ring-size" }, r.size);
  const ringMatch = h("p", { class: "ring-match" }, fill(t.sizeMatch, { n: r.match }));
  const bars = h("div", { class: "fit-bars" });
  const drawBars = (row: SizeFitRow): void => {
    ringSize.textContent = row.size;
    ringMatch.textContent = fill(t.sizeMatch, { n: row.match });
    bars.replaceChildren(
      ...row.areas.map((x) => {
        const dot = h("span", { class: `fit-dot ${x.status}`, "aria-hidden": "true" });
        dot.style.insetInlineStart = `${((x.pos + 1) / 2) * 100}%`;
        return h(
          "div",
          { class: "fit-bar" },
          h("span", { class: "fit-area" }, areaName[x.area]),
          h("span", { class: "sr-only" }, `: ${statusName[x.status]}`),
          h("span", { class: "fit-track", "aria-hidden": "true" }, h("span", {}, t.fitSnug), h("span", {}, t.fitIdeal), h("span", {}, t.fitRoomy), dot),
        );
      }),
    );
  };
  const scale = choice<string>(
    "sz-pick",
    t.sizeTapToSee,
    r.sizes.map((x) => ({ value: x.size, label: x.size })),
    r.size,
    (v) => drawBars(r.sizes.find((x) => x.size === v)!),
    "opts chip-opts size-scale",
  );
  const you = h("span", { class: "you", "aria-hidden": "true" }, t.sizeYou);
  you.style.insetInlineStart = `${order.length > 1 ? ((r.you + 0.5) / order.length) * 100 : 50}%`;
  drawBars(r.sizes.find((x) => x.size === r.size)!);

  const [lo, hi] = r.alternative ? (order.indexOf(r.alternative) < order.indexOf(r.size) ? [r.alternative, r.size] : [r.size, r.alternative]) : ["", ""];
  const line = r.limit === "small" ? fill(t.sizeLimitSmall, { a: r.size }) : r.limit === "large" ? fill(t.sizeLimitLarge, { a: r.size }) : r.alternative ? fill(t.sizeBetween, { a: lo, b: hi }) : fill(t.sizeSolid, { a: r.size });
  show(
    sizeTabs(st, "find", a),
    h("p", { class: "brand" }, t.sizeYourSize),
    h("div", { class: "ring" }, ringSize, ringMatch),
    h("p", { class: "fit-line" }, line),
    h("div", { class: "scale-wrap" }, scale, h("div", { class: "you-track" }, you)),
    bars,
    h("p", { class: "small muted" }, t.sizeFromChart),
    tryOn,
    edit,
    forget,
    closeButton(st),
  );
  announce(`${t.sizeYourSize}: ${r.size}. ${fill(t.sizeMatch, { n: r.match })}. ${line}`);
}

function sizeChartScreen(st: State, a: SizeAnswers): void {
  const t = st.t;
  const chart = st.size?.chart;
  if (!chart) return sizeStep(st, 1, a);
  const cols: (Area | "length")[] = (["bust", "waist", "hips", "length"] as const).filter((k) => chart.rows.some((r) => r[k]));
  const name = { bust: a.gender === "men" ? t.sizeChest : t.sizeBust, waist: t.sizeWaist, hips: t.sizeHips, length: t.sizeLength };
  const cell = (r?: Range): string => (!r ? "–" : r[0] === r[1] ? `${r[0]}` : `${r[0]}–${r[1]}`);
  const table = h(
    "table",
    { class: "chart" },
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, t.sizeColSize), ...cols.map((c) => h("th", { scope: "col" }, name[c])))),
    h("tbody", {}, ...chart.rows.map((r) => h("tr", {}, h("th", { scope: "row" }, r.size), ...cols.map((c) => h("td", {}, cell(r[c])))))),
  );
  const back = h("button", { type: "button", class: "btn ghost" }, t.sizeBack);
  back.addEventListener("click", () => (st.sizeAnswer ? sizeResult(st, st.sizeAnswer, a) : sizeStep(st, 1, a)));
  show(
    sizeTabs(st, "chart", a),
    h("h1", { tabindex: "-1", class: "title" }, t.sizeTabChart),
    h("p", { class: "small muted" }, chart.measure === "garment" ? t.sizeChartGarment : t.sizeChartBody),
    h("div", { class: "chart-wrap" }, table),
    back,
    closeButton(st),
  );
}

// ---------------------------------------------------------------------------
// Flow

async function run(st: State, file: File): Promise<void> {
  const t = st.t;
  wipe(st);
  st.hadPhoto = true;
  let photo: Blob;
  if (st.kind === "decor") {
    show(h("div", { class: "progress", "aria-busy": "true" }, h("div", { class: "spinner", "aria-hidden": "true" }), h("h1", { tabindex: "-1" }, t.spotFinding)));
    announce(t.spotFinding);
  } else progressScreen(st);
  try {
    photo = await prepare(file);
  } catch {
    startScreen(st, t.error);
    return;
  }
  const name = photo === file ? file.name || "photo.heic" : "photo.jpg";
  if (st.kind === "decor") {
    st.room = { photo, name, url: URL.createObjectURL(photo), spots: null };
    st.room.spots = await findSpots(st, photo, name);
    if (!st.room) return; // closed meanwhile
    spotScreen(st);
    return;
  }
  await preview(st, photo, name, null);
}

/** Ask for 2–3 good places in the room. Any failure: no suggestions (the shopper taps, or we choose). */
async function findSpots(st: State, photo: Blob, name: string): Promise<Spot[]> {
  try {
    const form = new FormData();
    form.set("ctx", st.ctx);
    form.set("product", st.productId);
    form.set("photo", photo, name);
    const r = await fetch(`${cfg.api}/v1/tryon/spots`, { method: "POST", body: form, credentials: "omit", signal: AbortSignal.timeout(25_000) });
    if (!r.ok) return [];
    const j = (await r.json()) as { spots?: Spot[] };
    return (j.spots ?? []).filter((p) => p.x >= 0 && p.x <= 100 && p.y >= 0 && p.y <= 100).slice(0, 3);
  } catch {
    return [];
  }
}

/** The room photo with numbered pins (the first is recommended); tap anywhere to place your own. */
function spotScreen(st: State): void {
  const t = st.t;
  const room = st.room;
  if (!room) return startScreen(st);
  const spots = room.spots ?? [];
  const ar = st.lang === "ar";
  const label = (p: Spot): string => (ar ? p.labelAr || p.label : p.label);
  // chosen: index into spots, "custom", or "auto" (no spot: the AI chooses)
  let chosen: number | "custom" | "auto" = spots.length ? 0 : "auto";
  let custom: { x: number; y: number } | null = null;

  const img = h("img", { src: room.url, alt: "", class: "spot-img" });
  const pins = spots.map((p, i) => {
    const b = h("button", { type: "button", class: "spot-pin", "aria-label": `${i + 1}. ${label(p)}` }, String(i + 1));
    // Set through the style object: the page's security rules block inline style attributes.
    b.style.left = `${p.x}%`;
    b.style.top = `${p.y}%`;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      chosen = i;
      paint();
    });
    return b;
  });
  const mine = h("span", { class: "spot-pin mine", "aria-hidden": "true", hidden: "" }, "★");
  const stage = h("div", { class: "spot-stage", role: "button", tabindex: "0", "aria-label": t.spotPhoto }, img, ...pins, mine);
  const place = (clientX: number, clientY: number): void => {
    const r = img.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const x = Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100));
    const y = Math.min(100, Math.max(0, ((clientY - r.top) / r.height) * 100));
    custom = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
    chosen = "custom";
    paint();
  };
  stage.addEventListener("click", (e) => place(e.clientX, e.clientY));
  stage.addEventListener("keydown", (e) => {
    // Keyboard: Enter/Space puts your own spot in the middle; arrow keys move it.
    const step: Record<string, [number, number]> = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] };
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      custom = custom ?? { x: 50, y: 50 };
      chosen = "custom";
      paint();
    } else if (step[e.key]) {
      e.preventDefault();
      const [dx, dy] = step[e.key]!;
      const c0 = custom ?? { x: 50, y: 50 };
      custom = { x: Math.min(100, Math.max(0, c0.x + dx)), y: Math.min(100, Math.max(0, c0.y + dy)) };
      chosen = "custom";
      paint();
    }
  });

  const options = h("div", { class: "spot-list", role: "radiogroup", "aria-label": t.spotTitle });
  const opt = (key: number | "custom" | "auto", text: string, tag?: string): HTMLButtonElement => {
    const b = h("button", { type: "button", class: "spot-opt", role: "radio", "aria-checked": "false" }, text, tag ? h("span", { class: "spot-tag" }, tag) : null);
    b.addEventListener("click", () => {
      chosen = key;
      if (key === "custom" && !custom) custom = { x: 50, y: 50 };
      paint();
    });
    return b;
  };
  const optButtons: [number | "custom" | "auto", HTMLButtonElement][] = spots.map((p, i) => [i, opt(i, `${i + 1}. ${label(p)}`, i === 0 ? t.spotRecommended : undefined)]);
  const customOpt = opt("custom", `★ ${t.spotYours}`);
  customOpt.hidden = true;
  optButtons.push(["custom", customOpt], ["auto", opt("auto", t.spotAuto)]);
  for (const [, b] of optButtons) options.append(b);

  function paint(): void {
    pins.forEach((b, i) => b.classList.toggle("on", chosen === i));
    mine.hidden = chosen !== "custom" || !custom;
    if (custom) {
      mine.style.left = `${custom.x}%`;
      mine.style.top = `${custom.y}%`;
    }
    customOpt.hidden = !custom;
    for (const [k, b] of optButtons) b.setAttribute("aria-checked", String(k === chosen));
  }
  paint();

  const go = h("button", { type: "button", class: "btn primary" }, t.spotGo);
  go.addEventListener("click", () => {
    const sp =
      chosen === "auto"
        ? null
        : chosen === "custom"
          ? custom && { x: custom.x, y: custom.y, label: null }
          : { x: spots[chosen]!.x, y: spots[chosen]!.y, label: spots[chosen]!.label };
    void preview(st, room.photo, room.name, sp);
  });
  show(
    h("h1", { tabindex: "-1", class: "title" }, t.spotTitle),
    h("p", { class: "small" }, spots.length ? t.spotIntro : t.spotIntroNone),
    stage,
    options,
    go,
    closeButton(st),
  );
}

/** The room photo, smaller, with a red ring on the chosen spot: shows the AI exactly where the shopper means. */
async function markedRoom(photo: Blob, x: number, y: number): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(photo);
    const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale);
    const hh = Math.round(bmp.height * scale);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = hh;
    const g = c.getContext("2d");
    if (!g) return null;
    g.drawImage(bmp, 0, 0, w, hh);
    bmp.close();
    const r = Math.max(14, Math.round(Math.min(w, hh) * 0.06));
    g.lineWidth = Math.max(4, Math.round(r / 3));
    g.strokeStyle = "#FF1E1E";
    g.beginPath();
    g.arc((x / 100) * w, (y / 100) * hh, r, 0, Math.PI * 2);
    g.stroke();
    // A dot at the exact centre: where the item goes.
    g.fillStyle = "#FF1E1E";
    g.beginPath();
    g.arc((x / 100) * w, (y / 100) * hh, Math.max(3, Math.round(r / 4)), 0, Math.PI * 2);
    g.fill();
    const out = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.8));
    c.width = 0;
    c.height = 0;
    return out;
  } catch {
    return null; // e.g. a HEIC the browser can't draw: the position in words is still sent
  }
}

async function preview(st: State, photo: Blob, name: string, spot: { x: number; y: number; label: string | null } | null): Promise<void> {
  const t = st.t;
  // A failed room preview goes back to the spot picker (same photo); otherwise to the start.
  const back = (msg: string): void => {
    if (!st.room) return startScreen(st, msg);
    spotScreen(st);
    root.prepend(h("p", { class: "error", role: "alert" }, msg));
  };
  progressScreen(st);
  sendEvent(st, "try_on_started");
  try {
    const form = new FormData();
    form.set("ctx", st.ctx);
    form.set("product", st.productId);
    form.set("turnstile", await turnstileToken());
    // Shoppers count: once a day per device. Only today's date is kept on the device; no ID is sent.
    const seenKey = `garrab:shopper:${st.look?.slug ?? st.hosted?.slug ?? "brand"}`;
    const today = new Date().toLocaleDateString("en-CA");
    let counted = false;
    try {
      counted = localStorage.getItem(seenKey) === today;
    } catch {
      /* storage blocked: count this preview */
    }
    if (!counted) form.set("newShopper", "1");
    form.set("photo", photo, name);
    if (spot) {
      form.set("spotX", String(spot.x));
      form.set("spotY", String(spot.y));
      if (spot.label) form.set("spotLabel", spot.label);
      const marked = await markedRoom(photo, spot.x, spot.y);
      if (marked) form.set("spotPhoto", marked, "spot.jpg");
    }
    const r = await fetch(`${cfg.api}/v1/tryon`, { method: "POST", body: form, credentials: "omit" });
    if (!r.ok) {
      const code = ((await r.json().catch(() => ({}))) as { error?: string }).error ?? "";
      // Only blame the photo when the photo was the problem.
      // (A refusal is usually the AI's whim on an ordinary photo: "try again", not "use a clearer photo".)
      const photoProblem = code === "bad_photo" || code.startsWith("photo");
      const msg = code === "unavailable" || code === "quota" || code === "session_expired" ? t.unavailable : photoProblem ? t.error : t.errorRetry;
      if (photoProblem || msg === t.unavailable) {
        wipe(st);
        startScreen(st, msg);
      } else back(msg);
      return;
    }
    try {
      localStorage.setItem(seenKey, today);
    } catch {
      /* storage blocked */
    }
    const blob = await r.blob();
    st.resultUrl = URL.createObjectURL(blob);
    sendEvent(st, "try_on_completed");
    resultScreen(st, st.resultUrl);
  } catch {
    back(t.errorRetry); // bot check or network: not the photo
  }
}

function unavailable(lang: Lang): void {
  const t = tryOnStrings(lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = dir(lang);
  show(h("h1", { tabindex: "-1", class: "title" }, t.unavailable));
}

/** /t/<slug>: the brand page (one link for an Instagram bio). Lists every live product. */
async function brandPage(slug: string, lang: Lang): Promise<void> {
  const t = tryOnStrings(lang);
  let j: { enabled: boolean; brand?: Look; products?: { id: string; title: string; image: string | null; kind?: Kind }[] };
  try {
    j = (await (await fetch(`${cfg.api}/v1/hosted/${slug}`, { credentials: "omit" })).json()) as typeof j;
  } catch {
    return unavailable(lang);
  }
  if (!j.enabled || !j.brand || !j.products?.length) return unavailable(lang);
  applyLook(j.brand);
  footer(lang, j.brand.slug ?? slug);
  const home = j.products.every((p) => p.kind === "decor");
  document.title = `${j.brand.name} · ${home ? t.buttonRoom : t.buttonTryOn}`;
  const q = new URLSearchParams(location.search).get("lang") ? `?lang=${lang}` : "";
  root.classList.add("wide"); // the lookbook uses a wider page
  show(
    h("header", {}, brandMark(j.brand) ?? h("p", { class: "brand" }, j.brand.name), h("h1", { tabindex: "-1" }, home ? t.pickRoomProduct : t.pickProduct)),
    h(
      "ul",
      { class: "picks" },
      ...j.products.map((p) =>
        h(
          "li",
          {},
          h(
            "a",
            { href: `/t/${slug}/${p.id}${q}`, class: "pick" },
            h("span", { class: "look" }, p.image ? productImg(p.image, { loading: "lazy" }) : null),
            h("span", { class: "pick-title" }, p.title),
            h("span", { class: "pick-go", "aria-hidden": "true" }, p.kind === "decor" ? t.buttonRoom : t.buttonTryOn),
          ),
        ),
      ),
    ),
    h("p", { class: "small muted" }, t.expectation),
  );
}

async function boot(): Promise<void> {
  const hash = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  const hostedMatch = /^\/t\/([a-z0-9-]{1,60})\/([A-Za-z0-9]{1,40})\/?$/.exec(location.pathname);
  const brandMatch = /^\/t\/([a-z0-9-]{1,60})\/?$/.exec(location.pathname);
  const lang: Lang = langFromPage(hash.get("lang") ?? query.get("lang") ?? (hostedMatch || brandMatch ? navigator.language : "en"));
  document.documentElement.lang = lang;
  document.documentElement.dir = dir(lang);
  if (brandMatch) return brandPage(brandMatch[1]!, lang);
  // The ctx token is in the fragment; remove it from the address bar and history.
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);

  let st: State;
  try {
    if (hostedMatch) {
      const r = await fetch(`${cfg.api}/v1/hosted/${hostedMatch[1]}/${hostedMatch[2]}`, { credentials: "omit" });
      const j = (await r.json()) as {
        enabled: boolean;
        ctx?: string;
        brand?: Look;
        product?: { id: string; title: string; image: string | null; kind: Kind };
        buyUrl?: string | null;
        privacyClaim?: boolean;
        sizeFinder?: boolean;
        size?: SizeInfo | null;
      };
      if (!j.enabled || !j.ctx || !j.product || !j.brand) return unavailable(lang);
      document.title = `${j.product.title} · ${j.brand.name}`;
      st = {
        mode: "hosted",
        ctx: j.ctx,
        productId: j.product.id,
        kind: j.product.kind,
        lang,
        t: tryOnStrings(lang),
        privacyClaim: j.privacyClaim === true,
        sizeFinder: j.sizeFinder === true,
        size: j.size ?? null,
        look: j.brand,
        hosted: { slug: hostedMatch[1]!, brand: j.brand.name, title: j.product.title, image: j.product.image, buyUrl: j.buyUrl ?? null },
        resultUrl: null,
        hadPhoto: false,
      };
    } else {
      const ctx = hash.get("ctx");
      const productId = hash.get("p");
      if (!ctx || !productId) return unavailable(lang);
      const info = (await (await fetch(`${cfg.api}/v1/frame-info?ctx=${encodeURIComponent(ctx)}&p=${encodeURIComponent(productId)}`, { credentials: "omit" })).json()) as {
        enabled: boolean;
        privacyClaim?: boolean;
        sizeFinder?: boolean;
        size?: SizeInfo | null;
        brand?: Look | null;
      };
      if (!info.enabled) return unavailable(lang);
      const k = hash.get("k");
      st = {
        mode: "widget",
        ctx,
        productId,
        kind: k === "accessory" || k === "decor" ? k : "clothing",
        lang,
        t: tryOnStrings(lang),
        privacyClaim: info.privacyClaim === true,
        sizeFinder: info.sizeFinder === true,
        size: info.size ?? null,
        look: info.brand ?? null,
        resultUrl: null,
        hadPhoto: false,
      };
    }
  } catch {
    return unavailable(lang);
  }

  applyLook(st.look);
  footer(st.lang, st.look?.slug ?? st.hosted?.slug);
  if (st.mode === "hosted") sendEvent(st, "link_view");

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && st.mode === "widget") close(st);
  });
  window.addEventListener("pagehide", () => wipe(st));
  startScreen(st);
}

void boot();
