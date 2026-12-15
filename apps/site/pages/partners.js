/**
 * Garrab Partners area on the landing page (#partners): apply, sign in with an emailed code, and the partner's
 * dashboard (code, link, QR, brands, earnings, payouts, send a brand lead). One link for everything.
 * Talks to /api/partners/* on this same site (forwarded to the API). Nothing personal is in the cached HTML:
 * the dashboard is drawn here after sign-in.
 */
(() => {
  const root = document.getElementById("partner-area");
  if (!root) return;
  const ar = root.dataset.lang === "ar";
  const T = ar
    ? {
        sent: "وصل طلبك. هنرد عليك خلال ٣ أيام عمل على الإيميل.",
        fix: "راجع الخانات المعلّمة.",
        agree: "لازم توافق على الشروط.",
        busy: "استنى شوية وجرب تاني.",
        fail: "حصلت مشكلة. جرب تاني أو كلمنا على واتساب.",
        codeSent: "لو الإيميل ده لشريك معتمد، هيوصلك كود خلال دقيقة. اكتبه هنا.",
        wrong: "الكود مش صح أو خلص. اطلب كود جديد.",
        hi: "أهلاً",
        code: "الكود بتاعك",
        link: "اللينك بتاعك",
        copy: "انسخ",
        copied: "اتنسخ",
        clicks: "مرة اتفتح اللينك آخر ٣٠ يوم",
        rate: (p) => `عمولتك دلوقتي ${p}٪`,
        pending: "مستنية (٧ أيام)",
        payable: "جاهزة للتحويل",
        paid: "اتحولت",
        min: (m, d) => `التحويل يوم ${d} في الشهر من ${m} جنيه.`,
        brands: "البراندات بتاعتك",
        none: "لسه مفيش براندات. ابعت اللينك أو الكود لأي براند.",
        until: "بتكسب لحد",
        payouts: "التحويلات",
        noPayouts: "لسه مفيش تحويلات.",
        lead: "ابعتلنا براند",
        leadHelp: "تعرف براند محتاج تجربة افتراضية؟ ابعتلنا اسمه وإحنا نتابع. لو سجّل باسمك، بيتحسبلك.",
        brand: "اسم البراند",
        ig: "إنستجرام",
        contact: "رقم أو إيميل للتواصل (اختياري)",
        send: "ابعت",
        leadOk: "وصل. شكراً!",
        leadDup: "البراند ده عندنا أو حد بعته قبل كده.",
        leads: "البراندات اللي بعتها",
        kit: "مواد الدعاية (بوسترات وفيديوهات) جاية قريب. محتاج حاجة دلوقتي؟ ابعتلنا على",
        out: "خروج",
        stage: { "Signed up": "سجّل", "In its free pilot": "في التجربة المجانية", Paying: "بيدفع", "Left Garrab": "ساب جرّاب", "Not counted": "مش محسوب", "Being checked": "بنراجعه" },
        leadStatus: { new: "جديد", duplicate: "موجود قبل كده", contacted: "كلمناه", signed_up: "سجّل", closed: "مقفول" },
        egp: "جنيه",
      }
    : {
        sent: "Thanks, we got your application. We'll reply by email within 3 working days.",
        fix: "Please check the highlighted fields.",
        agree: "Please agree to the partner terms.",
        busy: "Please wait a moment and try again.",
        fail: "Something went wrong. Try again, or message us on WhatsApp.",
        codeSent: "If this email belongs to an approved partner, a code is on its way. Type it here.",
        wrong: "That code is wrong or has expired. Ask for a new one.",
        hi: "Hi",
        code: "Your code",
        link: "Your link",
        copy: "Copy",
        copied: "Copied",
        clicks: "link opens in the last 30 days",
        rate: (p) => `You earn ${p}% now`,
        pending: "Waiting (7 days)",
        payable: "Ready to pay",
        paid: "Paid to you",
        min: (m, d) => `Paid on the ${d}th of each month, from ${m} EGP.`,
        brands: "Your brands",
        none: "No brands yet. Send your link or code to a brand.",
        until: "earning until",
        payouts: "Payouts",
        noPayouts: "No payouts yet.",
        lead: "Send us a brand",
        leadHelp: "Know a brand that would like virtual try-on? Send us its name and we'll follow up. If it signs up with your code or link, it's yours.",
        brand: "Brand name",
        ig: "Instagram",
        contact: "Phone or email to reach them (optional)",
        send: "Send",
        leadOk: "Got it, thank you!",
        leadDup: "We already have this brand, or another partner sent it first.",
        leads: "Brands you sent",
        kit: "Your kit (posters and videos) is coming soon. Need something now? Email",
        out: "Sign out",
        stage: {},
        leadStatus: { new: "New", duplicate: "Already known", contacted: "Contacted", signed_up: "Signed up", closed: "Closed" },
        egp: "EGP",
      };
  const num = (n) => Number(n).toLocaleString(ar ? "ar-EG" : "en-US", { maximumFractionDigits: 2 });
  const money = (piastres) => `${num(piastres / 100)} ${T.egp}`;
  const day = (iso) => (iso ? new Intl.DateTimeFormat(ar ? "ar-EG" : "en-GB", { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso)) : "");
  const el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "class") e.className = v;
      else if (k === "html") e.innerHTML = v; // only for our own QR SVG from the API
      else e.setAttribute(k, v);
    }
    for (const k of kids) if (k !== null && k !== undefined) e.append(k);
    return e;
  };
  const api = (path, body) =>
    fetch(`/api/partners/${path}`, body === undefined ? { credentials: "same-origin" } : { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  const tabs = root.querySelectorAll("[data-tab]");
  const panes = root.querySelectorAll("[data-pane]");
  const show = (name) => {
    panes.forEach((p) => (p.hidden = p.dataset.pane !== name));
    tabs.forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tab === name)));
    root.querySelector(".p-tabs").hidden = name === "dash";
  };
  tabs.forEach((t) => t.addEventListener("click", () => show(t.dataset.tab)));
  if (location.hash === "#partner-signin") show("signin");

  // ---------------------------------------------------------------- apply
  const apply = root.querySelector('[data-pane="apply"]');
  apply.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = apply.querySelector(".p-msg");
    const fd = new FormData(apply);
    const body = Object.fromEntries(fd.entries());
    body.agree = fd.get("agree") === "on";
    apply.querySelectorAll("[aria-invalid]").forEach((x) => x.removeAttribute("aria-invalid"));
    if (!body.agree) return void (msg.textContent = T.agree);
    const btn = apply.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const r = await api("apply", body);
      if (r.ok) {
        apply.reset();
        msg.textContent = T.sent;
        return;
      }
      const j = await r.json().catch(() => ({}));
      if (r.status === 400 && j.fields) {
        for (const f of j.fields) apply.querySelector(`[name="${CSS.escape(f.path)}"]`)?.setAttribute("aria-invalid", "true");
        msg.textContent = T.fix;
      } else msg.textContent = r.status === 429 ? T.busy : T.fail;
    } catch {
      msg.textContent = T.fail;
    } finally {
      btn.disabled = false;
    }
  });

  // ---------------------------------------------------------------- sign in
  const signin = root.querySelector('[data-pane="signin"]');
  const smsg = signin.querySelector(".p-msg");
  signin.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = signin.elements.email.value.trim();
    if (!email) return;
    const r = await api("signin", { email }).catch(() => null);
    if (!r || !r.ok) return void (smsg.textContent = r && r.status === 429 ? T.busy : T.fail);
    signin.querySelector('[data-step="code"]').hidden = false;
    smsg.textContent = T.codeSent;
    signin.elements.code.focus();
  });
  signin.querySelector('[data-act="verify"]').addEventListener("click", async () => {
    const r = await api("verify", { email: signin.elements.email.value.trim(), code: signin.elements.code.value.trim() }).catch(() => null);
    if (!r || !r.ok) return void (smsg.textContent = T.wrong);
    smsg.textContent = "";
    await loadDash();
  });

  // ---------------------------------------------------------------- dashboard
  const dash = root.querySelector('[data-pane="dash"]');
  async function loadDash() {
    const r = await api("me").catch(() => null);
    if (!r || !r.ok) return false;
    render(await r.json());
    show("dash");
    return true;
  }

  function copyBtn(text) {
    const b = el("button", { type: "button", class: "btn small ghost" }, T.copy);
    b.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(text);
        b.textContent = T.copied;
        setTimeout(() => (b.textContent = T.copy), 1500);
      } catch {
        /* copying blocked: the text is on screen */
      }
    });
    return b;
  }

  function render(d) {
    dash.replaceChildren();
    const head = el("div", { class: "p-dash-head" }, el("h3", {}, `${T.hi}${ar ? "، " : ", "}${d.name}`));
    const out = el("button", { type: "button", class: "btn small ghost" }, T.out);
    out.addEventListener("click", async () => {
      await api("signout", {}).catch(() => null);
      dash.replaceChildren();
      show("signin");
    });
    head.append(out);
    dash.append(head);

    if (d.code) {
      const share = el(
        "div",
        { class: "p-share" },
        el("div", {}, el("p", { class: "small muted" }, T.code), el("p", { class: "p-code" }, d.code, " ", copyBtn(d.code)), el("p", { class: "small muted" }, T.link), el("p", { class: "p-link" }, el("span", { dir: "ltr" }, d.link), " ", copyBtn(d.link)), el("p", { class: "small muted" }, `${num(d.clicks30d)} ${T.clicks}`)),
        d.qrSvg ? el("div", { class: "p-qr", html: d.qrSvg }) : null,
      );
      dash.append(share);
    }

    const e = d.earnings;
    dash.append(
      el(
        "div",
        { class: "p-stats" },
        el("div", {}, el("p", { class: "small muted" }, T.pending), el("p", { class: "p-num" }, money(e.pending))),
        el("div", {}, el("p", { class: "small muted" }, T.payable), el("p", { class: "p-num" }, money(e.payable))),
        el("div", {}, el("p", { class: "small muted" }, T.paid), el("p", { class: "p-num" }, money(e.paid))),
      ),
      el("p", { class: "small muted" }, `${T.rate(num(d.terms.currentPct))}. ${T.min(num(d.terms.payoutMin / 100), num(d.terms.payoutDay))}`),
    );

    dash.append(el("h4", {}, T.brands));
    if (!d.brands.length) dash.append(el("p", { class: "small muted" }, T.none));
    else
      dash.append(
        el(
          "ul",
          { class: "p-list" },
          ...d.brands.map((b) => el("li", {}, el("strong", {}, b.name), " · ", T.stage[b.stage] || b.stage, b.earningUntil ? ` · ${T.until} ${day(b.earningUntil)}` : "")),
        ),
      );

    dash.append(el("h4", {}, T.payouts));
    if (!d.payouts.length) dash.append(el("p", { class: "small muted" }, T.noPayouts));
    else dash.append(el("ul", { class: "p-list" }, ...d.payouts.map((p) => el("li", {}, `${day(p.paid_at)} · ${money(p.total)} · `, el("span", { dir: "ltr" }, p.reference)))));

    // Send us a brand
    const lf = el(
      "form",
      { class: "p-lead", novalidate: "" },
      el("h4", {}, T.lead),
      el("p", { class: "small muted" }, T.leadHelp),
      el(
        "div",
        { class: "p-grid" },
        el("label", {}, T.brand, el("input", { name: "brandName", required: "" })),
        el("label", {}, T.ig, el("input", { name: "instagram", placeholder: "@brand", dir: "ltr" })),
        el("label", { class: "wide" }, T.contact, el("input", { name: "contact" })),
      ),
      el("button", { class: "btn", type: "submit" }, T.send),
      el("p", { class: "p-msg", role: "status", "aria-live": "polite" }),
    );
    lf.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const m = lf.querySelector(".p-msg");
      const body = Object.fromEntries(new FormData(lf).entries());
      if (!String(body.brandName || "").trim()) return;
      const r = await api("leads", body).catch(() => null);
      if (!r || !r.ok) return void (m.textContent = T.fail);
      const j = await r.json();
      m.textContent = j.duplicate ? T.leadDup : T.leadOk;
      lf.reset();
      const again = await api("me").catch(() => null);
      if (again && again.ok) {
        const fresh = await again.json();
        const list = dash.querySelector(".p-leads");
        if (list) list.replaceWith(leadsList(fresh.leads));
      }
    });
    dash.append(lf);
    dash.append(leadsList(d.leads));

    dash.append(el("p", { class: "small muted" }, `${T.kit} `, el("a", { href: `mailto:${d.contact}`, dir: "ltr" }, d.contact)));
  }

  function leadsList(leads) {
    const box = el("div", { class: "p-leads" });
    if (!leads.length) return box;
    box.append(el("h4", {}, T.leads), el("ul", { class: "p-list" }, ...leads.map((l) => el("li", {}, `${l.brand_name} · ${T.leadStatus[l.status] || l.status}`))));
    return box;
  }

  // Signed in already? Show the dashboard straight away (only when someone opens the partner area).
  if (document.cookie.includes("garrab_pi=1") || location.hash === "#partners" || location.hash === "#partner-signin") {
    loadDash().then((ok) => {
      if (ok) document.cookie = "garrab_pi=1; Path=/; Max-Age=5184000; SameSite=Lax; Secure";
    });
  }
  window.addEventListener("hashchange", () => {
    if (location.hash === "#partners") loadDash();
  });
  // Remember (non-secret hint) that this browser has a partner session, so the dashboard opens on the next visit.
  signin.querySelector('[data-act="verify"]').addEventListener("click", () => {
    setTimeout(() => {
      if (!dash.hidden) document.cookie = "garrab_pi=1; Path=/; Max-Age=5184000; SameSite=Lax; Secure";
    }, 1500);
  });
})();
