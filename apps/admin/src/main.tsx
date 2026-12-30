import "@garrab/shared/ui.css";
import "./admin.css";
import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { BillByHand, OwnPrice } from "./BillByHand.js";
import { InstallGuide } from "./InstallGuide.js";
import { Outreach } from "./Outreach.js";
import { Offers } from "./Offers.js";
import { Partners } from "./Partners.js";
import { Support, useSupportWaiting } from "./Support.js";
import { Usage } from "./Usage.js";
import { BulkAdd } from "@garrab/ui/BulkAdd";
import { stackTables } from "@garrab/ui/stackTables";
import { createRoot } from "react-dom/client";

async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(
    `/admin-api${path}`,
    body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
  );
  const j = (await r.json().catch(() => ({}))) as T & { error?: string; reason?: string };
  if (!r.ok) throw new Error([j.error ?? `HTTP ${r.status}`, j.reason].filter(Boolean).join(": "));
  return j;
}

const STEPS = ["invited", "account_created", "products_imported", "products_tested", "products_approved", "installed", "pilot_live", "converted", "expired"] as const;

interface Row {
  id: string;
  name: string;
  status: string;
  stepLabel: string;
  onboarding_step: string;
  hoursInStep: number | null;
  target_plan_id: string | null;
  email: string | null;
}
interface Stage {
  stage: string;
  count: number;
  conversion: number | null;
}

function Invite({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ brandName: "", email: "", plan: "starter", category: "fashion", website: "", setupFee: "default" });
  const [link, setLink] = useState<string | null>(null);
  const [again, setAgain] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [offer, setOffer] = useState<{ foundingOfferOn: boolean; setupFee: number } | null>(null);
  const loadOffer = useCallback(async () => setOffer(await api<{ foundingOfferOn: boolean; setupFee: number }>("/offer")), []);
  useEffect(() => void loadOffer().catch(() => undefined), [loadOffer]);
  const fee = offer ? egp(offer.setupFee) : "the setup fee";
  return (
    <div className="card">
      <h2>Invite a brand</h2>
      <p className="sub">Creates the brand's account, emails them a welcome with a sign-in link, and starts their free 14-day pilot.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setErr(null);
          try {
            type Existing = { name: string | null; status: string | null; welcome: string; reason: string | null };
            const r = await api<{ link: string; created: boolean; existing?: Existing }>("/invite", {
              brandName: f.brandName,
              email: f.email,
              plan: f.plan,
              category: f.category,
              website: f.website || undefined,
              setupFee: f.setupFee === "default" ? undefined : f.setupFee === "yes",
            });
            setLink(r.link);
            const x = r.existing;
            setAgain(
              r.created || !x
                ? null
                : x.welcome === "sent_now"
                  ? `This email was already invited (${x.name}). The welcome email hadn't gone out, so it was sent now. No duplicate was created.`
                  : x.welcome === "already_sent"
                    ? `This email was already invited (${x.name}) and the welcome email was delivered to Resend before. Nothing was sent twice: send the fresh link below, or use "Resend sign-in link" on the brand.`
                    : x.welcome === "failed"
                      ? `This email was already invited (${x.name}). The welcome email failed again: ${x.reason ?? "unknown reason"}. Send the link below on WhatsApp for now.`
                      : `This email already belongs to ${x.name} (${nice(STATUS_NAME, x.status)}). No duplicate was created; here is a fresh sign-in link.`,
            );
            onDone();
          } catch (x) {
            setErr(x instanceof Error ? x.message : "error");
          }
        }}
      >
        <div className="grid">
          <div>
            <label htmlFor="bn">Brand name</label>
            <input id="bn" name="brandName" autoComplete="off" required value={f.brandName} onChange={(e) => setF({ ...f, brandName: e.target.value })} />
          </div>
          <div>
            <label htmlFor="em">Email</label>
            <input id="em" name="email" type="email" autoComplete="off" spellCheck={false} autoCapitalize="none" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          </div>
          <div>
            <label htmlFor="cat">Type of brand</label>
            <select id="cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              <option value="fashion">Fashion: try-on on a person</option>
              <option value="home">Home décor: preview in the shopper's room</option>
            </select>
          </div>
          <div>
            <label htmlFor="pl">Plan after pilot</label>
            <select id="pl" value={f.plan} onChange={(e) => setF({ ...f, plan: e.target.value })}>
              <option value="starter">Starter</option>
              <option value="growth">Growth</option>
            </select>
          </div>
          <div>
            <label htmlFor="sf">Setup fee</label>
            <select id="sf" value={f.setupFee} onChange={(e) => setF({ ...f, setupFee: e.target.value })}>
              <option value="default">
                {offer === null ? "Current offer" : offer.foundingOfferOn ? "Current offer: no fee" : `Current offer: ${fee}`}
              </option>
              <option value="no">No fee for this brand</option>
              <option value="yes">Charge {fee} for this brand</option>
            </select>
            <p className="small muted" style={{ margin: "4px 0 0" }}>
              A one-off {fee} for setting the brand up. Never charged during the free pilot: it's added to their first invoice only if they continue on a paid plan.
            </p>
          </div>
          <div>
            <label htmlFor="ws">Website (optional)</label>
            <input id="ws" name="website" type="url" inputMode="url" autoComplete="off" spellCheck={false} autoCapitalize="none" placeholder="https://yourshop.com" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} />
          </div>
        </div>
        <p>
          <button className="btn" type="submit">
            Create and get sign-in link
          </button>
        </p>
        {offer && (
          <p className="small muted" style={{ marginTop: -4 }}>
            <strong>Founding-brands offer: {offer.foundingOfferOn ? "on" : "off"}.</strong>{" "}
            {offer.foundingOfferOn ? `New brands pay no setup fee unless you choose to charge it.` : `New brands pay the ${fee} setup fee unless you waive it.`}{" "}
            <a
              href="#"
              onClick={async (e) => {
                e.preventDefault();
                const next = !offer.foundingOfferOn;
                if (!confirm(next ? "Turn the founding-brands offer on? New invites will have no setup fee by default." : `Turn the founding-brands offer off? New invites will pay the ${fee} setup fee by default. Brands already invited keep what they were offered.`)) return;
                await api("/founding-pilots", { open: next });
                await loadOffer();
              }}
            >
              {offer.foundingOfferOn ? "Turn it off" : "Turn it on"}
            </a>
          </p>
        )}
      </form>
      {err && <p className="warn">{err}</p>}
      {link && (
        <div className="note" role="status">
          <p className="small">
            {again ?? (
              <>
                <strong>Invite created.</strong> The welcome email is on its way. You can also send this sign-in link yourself (single use, valid for 15 minutes):
              </>
            )}
          </p>
          <p className="small" style={{ wordBreak: "break-all" }}>
            {link}
          </p>
          <div className="row">
            <button className="btn small ghost" onClick={() => navigator.clipboard.writeText(link)}>
              Copy link
            </button>
            <a className="btn small ghost" href={`https://wa.me/?text=${encodeURIComponent(`Your Garrab sign-in link: ${link}`)}`} target="_blank" rel="noopener">
              Send on WhatsApp
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

/** "Woman A", "Man B", "Room A" from a stock photo key (older keys: "model A/B"). */
function modelName(fixture: string, i: number): string {
  const m = /fixtures\/(model|man|room)-([a-z])/i.exec(fixture);
  return m ? `${m[1] === "man" ? "Man" : m[1] === "room" ? "Room" : "Woman"} ${m[2]!.toUpperCase()}` : `model ${String.fromCharCode(65 + i)}`;
}

/** Full-size view of a picture (product photo or test preview). Esc, the close button or a click outside closes it. */
function Zoom({ src, caption, onClose }: { src: string; caption: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dlg = ref.current;
    if (dlg && !dlg.open) dlg.showModal();
    return () => dlg?.close();
  }, []);
  return (
    <dialog ref={ref} className="zoom-dialog" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-label={caption}>
      <div className="zoom-head">
        <p className="small">{caption}</p>
        <div className="row">
          <a className="btn small ghost" href={src} target="_blank" rel="noopener">
            Open in a new tab
          </a>
          <button type="button" className="btn small" onClick={onClose} autoFocus>
            Close
          </button>
        </div>
      </div>
      <img src={src} alt={caption} referrerPolicy="no-referrer" />
    </dialog>
  );
}

function Detail({ id, onClose, onChange }: { id: string; onClose: () => void; onChange: () => void }) {
  type D = {
    account: Record<string, unknown>;
    steps: { step: string; state: string; entered_at: string; actor: string; note: string | null }[];
    products: { id: string; title: string; kind: string; images_json: string; selected: number; test_score: number | null; enabled: number; needs_review: number; disabled_reason: string | null; brand_decision: string | null; size_text: string | null; size_source: string | null }[];
    tests: { id: string; product_id: string; fixture: string; score: number | null; reason: string | null }[];
    audit: { actor: string; action: string; reason: string | null; created_at: string }[];
  };
  const [d, setD] = useState<D | null>(null);
  const [zoom, setZoom] = useState<{ src: string; caption: string } | null>(null);
  const [to, setTo] = useState<string>("products_imported");
  const [reason, setReason] = useState("");
  const load = useCallback(async () => setD(await api<D>(`/accounts/${id}`)), [id]);
  useEffect(() => void load(), [load]);
  const removeProduct = async (p: { id: string; title: string }): Promise<void> => {
    if (!confirm(`Remove "${p.title}"?\n\nAdded by hand: deleted with its test results (and its photo, unless another product uses it).\nImported from the shop: hidden, so the nightly sync doesn't bring it back.`)) return;
    try {
      const r = await api<{ hidden: boolean }>(`/products/${p.id}/delete`, {});
      alert(r.hidden ? `"${p.title}" is hidden.` : `"${p.title}" was removed.`);
    } catch (e) {
      alert(`Couldn't remove it: ${e instanceof Error ? e.message : "error"}`);
    }
    await load();
    onChange();
  };
  if (!d) return <div className="card">Loading…</div>;
  const zoomView = zoom && <Zoom src={zoom.src} caption={zoom.caption} onClose={() => setZoom(null)} />;
  const site = (d.account.website ?? (d.account.instagram ? `https://instagram.com/${String(d.account.instagram)}` : null)) as string | null;
  return (
    <div className="card detail" aria-label="Account detail">
      {zoomView}
      <div className="detail-head">
        <div>
          <div className="row" style={{ alignItems: "baseline" }}>
            <h2 style={{ margin: 0 }}>{String(d.account.name)}</h2>
            <button
              type="button"
              className="linkish small"
              onClick={async () => {
                const v = prompt("Brand name (as the brand wants it shown):", String(d.account.name));
                if (v === null || v.trim() === "" || v.trim() === String(d.account.name)) return;
                try {
                  await api(`/accounts/${id}/name`, { name: v.trim() });
                  await load();
                  onChange();
                } catch (e) {
                  alert(e instanceof Error ? e.message : "Couldn't save the name.");
                }
              }}
            >
              Edit name
            </button>
          </div>
          <p className="small muted" style={{ margin: "6px 0 0" }}>
            <StatusChip status={String(d.account.status)} /> <span className="chip">{nice(STEP_NAME, String(d.account.onboarding_step))}</span>{" "}
            <span className="chip lavender">{String(d.account.category) === "home" ? "Home décor · room preview" : "Fashion · try-on"}</span>{" "}
            {d.account.referred_by ? <span className="chip peach">Referred by {String(d.account.referred_by)}</span> : null}{" "}
            {d.account.pricing_lock && !d.account.founding_lost_at ? (
              <span className="chip peach">{d.account.founding_seat_number ? `Founding brand #${String(d.account.founding_seat_number)}` : "Founding (reserved)"}</span>
            ) : d.account.founding_lost_at ? (
              <span className="chip">Founding lost {String(d.account.founding_lost_at).slice(0, 10)}</span>
            ) : null}{" "}
            <button
              type="button"
              className="linkish small"
              onClick={async () => {
                const on = !(d.account.pricing_lock && !d.account.founding_lost_at);
                const reason = prompt(on ? "Give this brand the founding offer. Reason (required):" : "Remove the founding offer from this brand. Reason (required):");
                if (!reason || reason.trim().length < 3) return;
                try {
                  await api(`/accounts/${id}/founding`, { on, reason: reason.trim() });
                  await load();
                  onChange();
                } catch (e) {
                  alert(e instanceof Error ? e.message : "Couldn't save.");
                }
              }}
            >
              {d.account.pricing_lock && !d.account.founding_lost_at ? "Remove founding" : "Give founding"}
            </button>{" "}
            {String(d.account.email ?? "")}
            {site && (
              <>
                {" · "}
                <a href={site} target="_blank" rel="noopener">{site.replace(/^https?:\/\//, "")}</a>
              </>
            )}
          </p>
          <p className="small" style={{ margin: "8px 0 0" }}>
            <strong>Contact:</strong> {String(d.account.contact_name ?? "not given")}
            {d.account.whatsapp ? (
              <>
                {" · "}
                <a href={`https://wa.me/${String(d.account.whatsapp).replace(/\D/g, "").replace(/^0/, "20")}`} target="_blank" rel="noopener">
                  WhatsApp {String(d.account.whatsapp)}
                </a>
              </>
            ) : null}
            {d.account.email ? (
              <>
                {" · "}
                <a href={`mailto:${String(d.account.email)}`}>{String(d.account.email)}</a>
              </>
            ) : null}
            {d.account.instagram ? (
              <>
                {" · "}
                <a href={`https://instagram.com/${String(d.account.instagram).replace(/^@/, "")}`} target="_blank" rel="noopener">
                  {String(d.account.instagram)}
                </a>
              </>
            ) : null}
            <br />
            <span className="muted">Found us: {d.account.found_via ? String(d.account.found_via) : "not recorded (invited by you, or signed up before source tracking)"}</span>
          </p>
        </div>
        <div className="row">
          <button
            className="btn small ghost danger"
            title="Removes the brand. If it ever paid, its invoices and payments are kept for your records."
            onClick={async () => {
              const name = String(d.account.name);
              const typed = prompt(
                `Delete "${name}"?\n\nThis switches try-on off for good and removes the brand's sign-in, products, photos and test results. If the brand ever paid you, its invoices and payments are kept for your records.\n\nThis can't be undone. Type the brand name to confirm:`,
              );
              if (typed === null) return;
              const reason = prompt("Reason (for the history):", String(d.account.status) === "onboarding" ? "Wrong email, inviting again" : "Test brand");
              if (!reason || reason.trim().length < 3) return;
              try {
                const r = await api<{ message: string }>(`/accounts/${id}/delete`, { confirmName: typed, reason });
                alert(r.message);
                onChange();
                onClose();
              } catch (e) {
                alert(e instanceof Error ? e.message.replace(/^[a-z_]+: /, "") : "Couldn't delete.");
              }
            }}
          >
            Delete brand
          </button>
          <button className="btn small ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      <div className="section">
      <h3>Onboarding steps</h3>
      <ul className="list">
        {d.steps.map((s) => (
          <li key={s.step}>
            <span>
              {nice(STEP_NAME, s.step)} {s.note ? <span className="muted">· {s.note}</span> : null}
            </span>
            <span className="small muted">
              {cap(s.state)} · {s.actor}
            </span>
          </li>
        ))}
      </ul>
      <form
        className="row"
        onSubmit={async (e) => {
          e.preventDefault();
          await api(`/accounts/${id}/step`, { to, reason });
          setReason("");
          await load();
          onChange();
        }}
      >
        <select aria-label="Move to step" value={to} onChange={(e) => setTo(e.target.value)} style={{ width: "auto" }}>
          {STEPS.map((s) => (
            <option key={s} value={s}>{nice(STEP_NAME, s)}</option>
          ))}
        </select>
        <input aria-label="Reason" name="reason" autoComplete="off" placeholder="Reason (required)…" required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: 260 }} />
        <button className="btn small ghost" type="submit">
          Move to this step
        </button>
      </form>
      </div>
      <details className="section">
        <summary>
          <h3 style={{ display: "inline" }}>Add product photos for this brand</h3>
        </summary>
        <p className="small muted">For photos the brand sent you (WhatsApp, email). Same as the brand's own "Add many products".</p>
        <BulkAdd
          sizes={d.account.category !== "home"}
          upload={async (fd) => {
            const r = await fetch(`/admin-api/accounts/${id}/products/upload`, { method: "POST", body: fd });
            if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`);
          }}
          onDone={async () => {
            await load();
            onChange();
          }}
        />
      </details>
      <div className="section">
      <h3>Selected products</h3>
        {String(d.account.category) !== "home" && (
          <div className="row models-row">
            <label className="small" htmlFor="test-models">
              Test models
            </label>
            <select
              id="test-models"
              value={String(d.account.test_models ?? "women")}
              onChange={async (e) => {
                await api(`/accounts/${id}/test-models`, { models: e.target.value });
                await load();
              }}
            >
              <option value="women">Women (A is veiled; never used for products that show skin)</option>
              <option value="men">Men</option>
              <option value="both">One woman, one man</option>
            </select>
            <button
              className="btn small ghost"
              onClick={async () => {
                if (!confirm("Make new test previews for all of this brand's chosen products (on the test models chosen here)? Old previews are replaced; approved products go live again as soon as their new test passes.")) return;
                const r = await api<{ count: number }>(`/accounts/${id}/retest-all`, {});
                alert(`${r.count} products are being re-tested. New previews appear here and in the brand's Approve page within a few minutes.`);
                await load();
              }}
            >
              Re-test all products
            </button>
          </div>
        )}
      {d.products.filter((p) => p.selected).length === 0 && <p className="small muted">No products selected yet.</p>}
      <div className="grid">
        {d.products
          .filter((p) => p.selected)
          .map((p) => (
            <div key={p.id} className="card" style={{ margin: 0 }}>
              <strong>{p.title}</strong>
              <p className="small">
                Score {p.test_score ?? "–"} · {p.enabled ? "Enabled" : p.needs_review ? "Needs your review" : p.test_score === null ? "Testing…" : "Disabled"} · Brand: {p.brand_decision ? cap(p.brand_decision) : "not decided"}
              </p>
              {(() => {
                // Only the latest result per stock model (older runs may still be stored).
                const latest = new Map<string, (typeof d.tests)[number]>();
                for (const t of d.tests.filter((x) => x.product_id === p.id)) latest.set(t.fixture, t);
                const runs = [...latest.values()];
                const photo = (JSON.parse(p.images_json || "[]") as string[])[0];
                return (
                  <div className="thumbs">
                    {photo && (
                      <figure style={{ margin: 0 }}>
                        <button type="button" className="preview zoom" aria-label={`Enlarge the product photo of ${p.title}`} onClick={() => setZoom({ src: photo, caption: `${p.title} · product photo` })}>
                          <img src={photo} alt="" referrerPolicy="no-referrer" />
                        </button>
                        <figcaption className="small muted">Product photo</figcaption>
                      </figure>
                    )}
                    {runs.map((t, i) => (
                      <figure style={{ margin: 0 }} key={t.id} title={t.reason ?? ""}>
                        <button
                          type="button"
                          className="preview zoom"
                          aria-label={`Enlarge the preview on ${modelName(t.fixture, i)}, score ${t.score}`}
                          onClick={() => setZoom({ src: `/admin-api/test-image/${t.id}`, caption: `${p.title} · on ${modelName(t.fixture, i)} · score ${t.score ?? "?"}${t.reason ? ` · ${t.reason}` : ""}` })}
                        >
                          <span className="chip">{t.score ?? "?"}</span>
                          <img src={`/admin-api/test-image/${t.id}`} alt="" />
                        </button>
                        <figcaption className="small muted">On {modelName(t.fixture, i)}</figcaption>
                      </figure>
                    ))}
                  </div>
                );
              })()}
              {p.kind === "decor" && (
                <p className="small" style={{ margin: "6px 0 0" }}>
                  Size: {p.size_text ?? <span className="warn-text">not found</span>}
                  {p.size_text && <span className="muted"> ({p.size_source === "brand" ? "set by hand" : "read from the shop"})</span>}{" "}
                  <button
                    type="button"
                    className="linkish small"
                    onClick={async () => {
                      const v = prompt('Real size (e.g. "height 35 cm, diameter 15 cm" or "160 × 230 cm"). Empty = read it from the shop again:', p.size_text ?? "");
                      if (v === null) return;
                      await api(`/products/${p.id}/size`, { size: v });
                      await load();
                    }}
                  >
                    {p.size_text ? "Change" : "Add size"}
                  </button>
                </p>
              )}
              {p.disabled_reason && <p className="small muted" style={{ margin: "6px 0 0" }}>Why: {p.disabled_reason}</p>}
              <div className="row" style={{ marginTop: 8 }}>
                {!p.enabled && (
                  <button className="btn small" onClick={async () => (await api(`/products/${p.id}/review`, { enable: true, reason: "Checked by hand: good enough" }), load())}>
                    {p.needs_review ? "Enable" : "Enable anyway"}
                  </button>
                )}
                {(p.enabled === 1 || p.needs_review === 1) && (
                  <button className="btn small ghost" onClick={async () => (await api(`/products/${p.id}/review`, { enable: false, reason: "Checked by hand: not good enough" }), load())}>
                    Disable
                  </button>
                )}
                <button
                  className="btn small ghost"
                  title="Delete this product, e.g. a duplicate"
                  onClick={() => void removeProduct(p)}
                >
                  Remove
                </button>
                {p.test_score !== null && (
                  <button
                    className="btn small ghost"
                    title="Run the automatic test again on the stock photos (about 0.09 USD)"
                    onClick={async () => {
                      await api(`/products/${p.id}/retest`, {});
                      await load();
                    }}
                  >
                    Test again
                  </button>
                )}
              </div>
            </div>
          ))}
      </div>
      {d.products.filter((p) => !p.selected && p.brand_decision !== "hidden").length > 0 && (
        <details style={{ marginTop: 12 }}>
          <summary className="small">Other products, not selected ({d.products.filter((p) => !p.selected && p.brand_decision !== "hidden").length})</summary>
          <ul className="list">
            {d.products
              .filter((p) => !p.selected && p.brand_decision !== "hidden")
              .map((p) => (
                <li key={p.id}>
                  <span>{p.title}</span>
                  <button className="btn small ghost" onClick={() => void removeProduct(p)}>
                    Remove
                  </button>
                </li>
              ))}
          </ul>
        </details>
      )}
      </div>
      <Money
        id={id}
        status={String(d.account.status)}
        hold={Number(d.account.manual_hold) === 1}
        noCutoff={Number(d.account.no_cutoff) === 1}
        notes={String(d.account.notes ?? "")}
        pilot={{
          inPilot: d.account.status === "pilot" && !d.account.paid_through,
          endsAt: (d.account.pilot_ends_at as string | null) ?? null,
          target: d.account.target_plan_id === "growth" || d.account.plan_id === "growth" ? "growth" : "starter",
          setupFeeDue: Number(d.account.setup_fee_due) === 1 && !d.account.paid_through,
          ownPrice: d.account.monthly_price === null || d.account.monthly_price === undefined ? null : Number(d.account.monthly_price),
        }}
        onChange={async () => (await load(), onChange())}
      />
      <details className="section history">
      <summary>
        <h3>History</h3> <span className="muted small">({d.audit.length} events)</span>
      </summary>
      <ul className="timeline">
        {d.audit.map((a, i) => (
          <li key={i}>
            <time>{cairo(a.created_at)}</time>
            <span>
              {cap(a.action.replace(/_/g, " "))} <span className="muted">by {a.actor.replace(/^admin:/, "")}</span>
              {a.reason ? <span className="muted"> · {a.reason}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      </details>
    </div>
  );
}


const egp = (p: number): string => `${(p / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })} EGP`;

const cap = (t: string): string => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
const nice = (map: Record<string, string>, k: string | null | undefined): string => (k ? (map[k] ?? cap(k.replace(/_/g, " "))) : "–");
const STATUS_NAME: Record<string, string> = {
  onboarding: "Onboarding",
  pilot: "Pilot",
  active: "Active",
  past_due: "Payment due",
  suspended: "Switched off",
  paused: "Paused",
  killed: "Killed",
  cancelled: "Cancelled",
  archived: "Archived",
  expired: "Pilot ended",
};
const PLAN_NAME: Record<string, string> = { pilot: "Pilot", starter: "Starter", growth: "Growth" };
const STEP_NAME: Record<string, string> = {
  invited: "Invited",
  account_created: "Account created",
  products_imported: "Products added",
  products_tested: "Products tested",
  products_approved: "Products approved",
  installed: "Installed",
  pilot_live: "Pilot live",
  converted: "Converted to paid",
  expired: "Pilot ended",
};
const JOB_NAME: Record<string, string> = {
  billing_run: "Billing (invoices and reminders)",
  digest: "Daily summary email",
  install_crawler: "Website button check",
  onboarding_sweep: "Keep onboarding moving",
  payment_claims: "Payment claim reminders",
  product_resync: "Nightly product sync",
  stuck_detector: "Stuck brands check",
  pilot_clock: "Pilot emails (day 7, 10, 12, 14)",
  retry_busy_tests: "Re-test products when Google was busy",
  retry_pending_deletes: "Finish photo deletions",
  restore_cap_paused: "Restore brands paused by the old daily cap",
  google_balance: "Google balance check",
};
/** Times are shown in Cairo time, like everything else in Garrab. */
const cairo = (ts: string | null | undefined): string => {
  if (!ts) return "–";
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? ts : `${ts.replace(" ", "T")}Z`);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleString("en-GB", { timeZone: "Africa/Cairo", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};
const statusClass = (st: string): string => (st === "suspended" || st === "killed" ? "bad" : st === "past_due" ? "peach" : st === "active" ? "mint" : st === "pilot" ? "lavender" : "");
/** Selling through customers: call-back requests from /start and leads per referring brand. */
function Leads({ openBrand }: { openBrand: (id: string) => void }) {
  const [d, setD] = useState<{
    requests: { id: string; name: string; whatsapp: string; brand: string | null; created_at: string; via: string | null }[];
    referrals: { via: string; leads: number }[];
    signups: {
      account_id: string | null;
      brand_name: string;
      contact_name: string;
      email: string;
      whatsapp: string;
      website: string | null;
      instagram: string | null;
      niche: string;
      created_at: string;
      found_via: string;
      status: string | null;
    }[];
  } | null>(null);
  const load = useCallback(async () => setD(await api("/leads")), []);
  useEffect(() => void load(), [load]);
  if (!d) return null;
  const wa = (n: string) => `https://wa.me/${n.replace(/\D/g, "").replace(/^0/, "20")}`;
  return (
    <>
    <div className="card">
      <h2>New sign-ups (30 days)</h2>
      <p className="sub">Brands that signed up on their own on the sign-up page: how to reach them, and where they found Garrab.</p>
      {d.signups.length === 0 ? (
        <p className="small muted">No sign-ups in the last 30 days.</p>
      ) : (
        <ul className="list signups">
          {d.signups.map((r) => (
            <li key={`${r.account_id}-${r.created_at}`}>
              <span>
                {r.account_id ? (
                  <a href={`#account=${r.account_id}`} onClick={(e) => (e.preventDefault(), openBrand(r.account_id!))}>
                    <strong>{r.brand_name}</strong>
                  </a>
                ) : (
                  <strong>{r.brand_name}</strong>
                )}{" "}
                · {r.contact_name} · <a href={wa(r.whatsapp)} target="_blank" rel="noopener">WhatsApp {r.whatsapp}</a> ·{" "}
                <a href={`mailto:${r.email}`}>{r.email}</a>
                {r.website && (
                  <>
                    {" "}
                    · <a href={r.website} target="_blank" rel="noopener">{r.website.replace(/^https?:\/\//, "")}</a>
                  </>
                )}
                {r.instagram && (
                  <>
                    {" "}
                    · <a href={`https://instagram.com/${r.instagram.replace(/^@/, "")}`} target="_blank" rel="noopener">{r.instagram}</a>
                  </>
                )}
                <br />
                <span className="small muted">
                  {cairo(r.created_at)} · Found us: {r.found_via}
                </span>
              </span>
              {r.status && <StatusChip status={r.status} />}
            </li>
          ))}
        </ul>
      )}
    </div>
    <div className="card">
      <h2>Call-back requests</h2>
      <p className="sub">People who left their number on the sign-up page. Message them on WhatsApp, then mark them done.</p>
      {d.requests.length === 0 ? (
        <p className="small muted">No open requests.</p>
      ) : (
        <ul className="list">
          {d.requests.map((r) => (
            <li key={r.id}>
              <span>
                <strong>{r.name}</strong>
                {r.brand ? ` · ${r.brand}` : ""} · <a href={wa(r.whatsapp)} target="_blank" rel="noopener">{r.whatsapp}</a>
                {r.via ? <span className="muted"> · via {r.via}</span> : null}
                <span className="muted"> · {cairo(r.created_at)}</span>
              </span>
              <button className="btn small ghost" onClick={async () => (await api(`/contact-requests/${r.id}/done`, {}), load())}>
                Mark done
              </button>
            </li>
          ))}
        </ul>
      )}
      <h3 style={{ marginTop: 20 }}>New brands from your brands' try-on pages (90 days)</h3>
      {d.referrals.length === 0 ? (
        <p className="small muted">None yet. Each try-on page has a small "Want try-on for your shop? Get Garrab" link; sign-ups through it show here.</p>
      ) : (
        <ul className="list">
          {d.referrals.map((r) => (
            <li key={r.via}>
              <span>{r.via}</span>
              <strong>{r.leads}</strong>
            </li>
          ))}
        </ul>
      )}
    </div>
    </>
  );
}

function StatusChip({ status }: { status: string }) {
  return <span className={`chip ${statusClass(status)}`}>{nice(STATUS_NAME, status)}</span>;
}

function Access({ id }: { id: string }) {
  const [domains, setDomains] = useState<{ id: string; host: string; install_status: string }[]>([]);
  const [host, setHost] = useState("");
  const [snippet, setSnippet] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [line, setLine] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const load = useCallback(async () => {
    const r = await api<{ domains: typeof domains; snippet: string | null }>(`/accounts/${id}/domains`);
    setDomains(r.domains);
    setLine(r.snippet);
  }, [id]);
  useEffect(() => void load(), [load]);
  return (
    <>
      <div className="section">
      <h3>Portal, widget key and domains</h3>
      {line && (
        <div style={{ marginBottom: 12 }}>
          <p className="small muted" style={{ margin: "0 0 4px" }}>
            The line to paste on the brand's website, just before <code>&lt;/body&gt;</code>.{" "}
            <a href="#" onClick={(e) => (e.preventDefault(), dispatchEvent(new Event("garrab:install-guide")))}>
              How to install, platform by platform
            </a>
          </p>
          <pre className="code" aria-label="Install line">{line}</pre>
          <button
            className="btn small"
            onClick={async () => {
              await navigator.clipboard.writeText(line).catch(() => undefined);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? "Copied ✓" : "Copy the line"}
          </button>
        </div>
      )}
      <div className="row">
        <button
          className="btn small ghost"
          onClick={async () => {
            const r = await api<{ link: string }>(`/accounts/${id}/view-portal`, {});
            window.open(r.link, "_blank", "noopener");
          }}
        >
          Open their portal (read-only)
        </button>
        <button
          className="btn small ghost"
          onClick={async () => {
            const reason = prompt("Why rotate the widget key? The old key stops working immediately.");
            if (!reason || reason.trim().length < 3) return;
            setSnippet((await api<{ snippet: string }>(`/accounts/${id}/rotate-key`, { reason })).snippet);
          }}
        >
          Rotate widget key
        </button>
      </div>
      {snippet && <pre className="code">{snippet}</pre>}
      <div className="row" style={{ marginTop: 8 }}>
        <button
          className="btn small ghost"
          onClick={async () => {
            const v = prompt('Product limit for this brand. A number, "none" for no limit, or empty for the plan default (pilot 10, paid plans no limit):');
            if (v === null) return;
            const t = v.trim().toLowerCase();
            const limit = t === "" ? null : /^(none|no|unlimited|no limit|0)$/.test(t) ? 10000 : Number(t);
            if (limit !== null && !(limit >= 1)) return;
            await api(`/accounts/${id}/product-limit`, { limit });
            alert(limit === null ? "Using the plan default." : limit >= 10000 ? "No limit for this brand." : `Limit set to ${limit}.`);
          }}
        >
          Set product limit
        </button>
      </div>
      <ul className="list">
        {domains.map((d) => (
          <li key={d.id}>
            <span>
              {d.host} <span className="chip">{cap(d.install_status.replace(/_/g, " "))}</span>
            </span>
            <a href="#" onClick={async (e) => (e.preventDefault(), await api(`/accounts/${id}/domains/${d.id}/remove`, {}), load())}>Remove</a>
          </li>
        ))}
      </ul>
      <form
        className="row"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api(`/accounts/${id}/domains`, { host });
            setHost("");
            setMsg(null);
            await load();
          } catch (x) {
            setMsg(x instanceof Error && x.message === "domain_taken" ? "That domain belongs to another brand." : "Not a valid domain.");
          }
        }}
      >
        <input aria-label="Add domain" name="domain" inputMode="url" autoComplete="off" spellCheck={false} autoCapitalize="none" placeholder="shop.example.com" value={host} onChange={(e) => setHost(e.target.value)} style={{ width: 240 }} />
        <button className="btn small ghost" type="submit">Add domain</button>
      </form>
      {msg && <p className="warn small">{msg}</p>}
      </div>
    </>
  );
}

function Costs({ id }: { id: string }) {
  const [d, setD] = useState<{ egpPerUsd: number | null; days: { day: string; calls: number; usd: number; egp: number | null }[] } | null>(null);
  useEffect(() => void api<NonNullable<typeof d>>(`/accounts/${id}/costs`).then(setD), [id]);
  if (!d || d.days.length === 0) return null;
  return (
    <>
      <div className="section">
      <h3>AI cost per day</h3>
      <table>
        <thead>
          <tr><th>Day</th><th>Calls</th><th>USD</th><th>EGP</th></tr>
        </thead>
        <tbody>
          {d.days.slice(0, 14).map((x) => (
            <tr key={x.day}><td>{x.day}</td><td>{x.calls}</td><td>{x.usd.toFixed(2)}</td><td>{x.egp === null ? "–" : x.egp.toFixed(2)}</td></tr>
          ))}
        </tbody>
      </table>
      </div>
    </>
  );
}

function Money({
  id,
  status,
  hold,
  noCutoff,
  notes,
  pilot,
  onChange,
}: {
  id: string;
  status: string;
  hold: boolean;
  noCutoff: boolean;
  notes: string;
  pilot: { inPilot: boolean; endsAt: string | null; target: "starter" | "growth"; setupFeeDue: boolean; ownPrice: number | null };
  onChange: () => Promise<void>;
}) {
  type B = {
    invoices: { id: string; number: string; kind: string; total: number; status: string; due_date: string; payUrl: string; pdfUrl: string; whatsapp: string | null }[];
    payments: { provider: string; amount: number; method: string; reference: string | null; actor: string; created_at: string }[];
    claims: { id: string; reference: string; status: string; created_at: string }[];
  };
  const [b, setB] = useState<B | null>(null);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [note, setNote] = useState(notes);
  const load = useCallback(async () => setB(await api<B>(`/accounts/${id}/billing`)), [id]);
  useEffect(() => void load(), [load]);
  const act = async (path: string, body: unknown, done: string) => {
    try {
      await api(path, body);
      setMsg(done);
      await load();
      await onChange();
    } catch (e) {
      setMsg(e instanceof Error ? `Failed: ${e.message}` : "Failed");
    }
  };
  if (!b) return null;
  return (
    <>
      <div className="section">
      <h3>On / off</h3>
      <p className="small muted">
        Now: <StatusChip status={status} />
        {hold ? " · held by you (billing won't change it)" : ""}. Kill switches the try-on off at once; Restore puts it back to what billing says.
      </p>
      <div className="row">
        <input aria-label="Reason for kill, pause or restore" name="reason" autoComplete="off" placeholder="Reason (required)…" value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: 260 }} />
        <button className="btn small" disabled={reason.trim().length < 3} onClick={() => act(`/accounts/${id}/kill`, { reason }, "Killed: switched off now.")}>
          Kill now
        </button>
        <button className="btn small ghost" disabled={reason.trim().length < 3} onClick={() => act(`/accounts/${id}/pause`, { reason }, "Paused.")}>
          Pause
        </button>
        <button className="btn small ghost" disabled={reason.trim().length < 3} onClick={() => act(`/accounts/${id}/restore`, { reason }, "Restored to what the ledger says.")}>
          Restore
        </button>
      </div>
      <label className="check-row small" style={{ marginTop: 12 }}>
        <input
          type="checkbox"
          checked={noCutoff}
          disabled={reason.trim().length < 3}
          onChange={(e) =>
            act(
              `/accounts/${id}/no-cutoff`,
              { on: e.target.checked, reason },
              e.target.checked ? "Never switched off for non-payment. Turned back on if it was off." : "Back to normal: switched off when unpaid.",
            )
          }
        />{" "}
        <strong>Never switch off for non-payment</strong> (special deal). Invoices still go out and show as late; the try-on stays on. Type a reason first.
      </label>
      {msg && <p className="note small" role="status">{msg}</p>}
      </div>

      <Access id={id} />
      <Costs id={id} />
      <div className="section">
      <h3>Invoices</h3>
      <div className="row">
        <button className="btn small ghost" onClick={() => act(`/accounts/${id}/invoice`, {}, "Invoice ready.")}>
          Create / get open invoice
        </button>
        <button className="btn small ghost" onClick={() => act(`/accounts/${id}/resend`, { template: "invoice" }, "Invoice email sent.")}>
          Resend invoice email
        </button>
        <button className="btn small ghost" onClick={() => act(`/accounts/${id}/resend`, { template: "login" }, "Sign-in link sent.")}>
          Resend sign-in link
        </button>
      </div>
      {status !== "onboarding" && (
        <>
          <OwnPrice id={id} plan={pilot.target} ownPrice={pilot.ownPrice} send={act} />
          <BillByHand id={id} inPilot={pilot.inPilot} pilotEndsAt={pilot.endsAt} targetPlan={pilot.target} setupFeeDue={pilot.setupFeeDue} ownPrice={pilot.ownPrice} send={act} />
        </>
      )}
      <table>
        <tbody>
          {b.invoices.length === 0 && (
            <tr>
              <td className="muted">No invoices yet.</td>
            </tr>
          )}
          {b.invoices.map((i) => (
            <tr key={i.id}>
              <td>{i.number}</td>
              <td>{cap(i.kind.replace(/_/g, " "))}</td>
              <td>{egp(i.total)}</td>
              <td>{i.status === "open" ? `Due ${i.due_date}` : cap(i.status)}</td>
              <td className="row">
                <a className="small" href={i.payUrl} target="_blank" rel="noopener">Pay page</a>
                <a className="small" href={i.pdfUrl} target="_blank" rel="noopener">PDF</a>
                {i.whatsapp && <a className="small" href={i.whatsapp} target="_blank" rel="noopener">WhatsApp</a>}
                {i.status === "open" && (
                  <button
                    className="btn small ghost"
                    onClick={() => {
                      const ref = prompt(`Mark ${i.number} paid. Reference (InstaPay / bank):`);
                      if (ref === null) return;
                      void act(`/invoices/${i.id}/mark-paid`, { method: "instapay", reference: ref || undefined, key: crypto.randomUUID() }, `${i.number} marked paid.`);
                    }}
                  >
                    Mark paid
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {b.claims.filter((c) => c.status === "pending").map((c) => (
        <p key={c.id} className="note row">
          Brand says "I've paid" · reference {c.reference}
          <button className="btn small" onClick={() => act(`/claims/${c.id}/decide`, { confirm: true }, "Confirmed.")}>Confirm</button>
          <button className="btn small ghost" onClick={() => act(`/claims/${c.id}/decide`, { confirm: false }, "Marked not received.")}>Not received</button>
        </p>
      ))}
      </div>
      <div className="section">
      <h3>Payments</h3>
      {b.payments.length === 0 && <p className="small muted">No payments yet.</p>}
      <ul className="list">
        {b.payments.map((p, i) => (
          <li key={i}>
            <span>
              <strong>{egp(p.amount)}</strong> · {p.method === "instapay" ? "InstaPay" : cap(p.method)} {p.reference ? <span className="muted">· ref {p.reference}</span> : null}
            </span>
            <span className="small muted">
              {cairo(p.created_at)} · {p.actor.replace(/^admin:/, "")}
            </span>
          </li>
        ))}
      </ul>
      </div>
      <div className="section">
      <h3>Private notes</h3>
      <textarea aria-label="Notes" value={note} onChange={(e) => setNote(e.target.value)} />
      <p>
        <button className="btn small ghost" onClick={() => act(`/accounts/${id}/notes`, { notes: note }, "Notes saved.")}>Save notes</button>
      </p>
      </div>
    </>
  );
}

interface Dash {
  statusCounts: Record<string, number>;
  mrr: number;
  month: { label: string; revenue: number; aiCostUsd: number; aiCostEgp: number | null; margin: number | null };
  egpPerUsd: number | null;
  dailyCapUsd: number;
  googleBalance: { setUsd: number; at: string; spentUsd: number; leftUsd: number; perDayUsd: number; daysLeft: number | null } | null;
  globalKill: boolean;
  privacyClaim: boolean;
  clients: { id: string; name: string; status: string; plan: string; paidThrough: string | null; previews: string; revenue30: number; costUsd30: number; margin30: number | null; manualHold: boolean; founding: number | null }[];
  alerts: { id: string; kind: string; message: string; created_at: string }[];
  pendingClaims: { id: string; name: string; number: string; total: number; reference: string }[];
  dueSoon: number;
  crons: { job: string; last_run: string; ok: number }[];
}

function Dashboard({ open }: { open: (id: string) => void }) {
  const [d, setD] = useState<Dash | null>(null);
  const [foundingOnly, setFoundingOnly] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ id: string; name: string; status: string }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setD(await api<Dash>("/dashboard"));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => void load(), [load]);
  if (err && !d)
    return (
      <div className="card" role="alert">
        <h2>Couldn't load the dashboard</h2>
        <p className="small">{err}</p>
        <button className="btn small ghost" onClick={() => void load()}>Try again</button>
      </div>
    );
  if (!d) return <p className="muted">Loading…</p>;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>
            Today <span className="soft">at a glance</span>
          </h1>
          <p className="small muted">{new Date().toLocaleDateString("en-GB", { timeZone: "Africa/Cairo", weekday: "long", day: "numeric", month: "long" })} · Cairo time</p>
        </div>
        <form
          className="search"
          role="search"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!q.trim()) return setHits(null);
            setHits((await api<{ results: NonNullable<typeof hits> }>(`/search?q=${encodeURIComponent(q)}`)).results);
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--grey)" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input aria-label="Search brands" type="search" name="q" autoComplete="off" spellCheck={false} placeholder="Search by brand, email or website…" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
      </div>
      {hits && (
        <div className="card">
          <h2>Search results</h2>
          {hits.length === 0 ? (
            <p className="small muted">No brand matches "{q}".</p>
          ) : (
            <ul className="list">
              {hits.map((h) => (
                <li key={h.id}>
                  <a href="#" onClick={(e) => (e.preventDefault(), open(h.id))}>{h.name}</a> <StatusChip status={h.status} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="stats" aria-label="Key numbers">
        <div className="card">
          <p className="label">Monthly revenue</p>
          <p className="stat">{egp(d.mrr)}</p>
          <p className="hint">MRR from paying brands</p>
        </div>
        <div className="card">
          <p className="label">Monthly Margin Total</p>
          {d.month.margin === null ? (
            <>
              <p className="stat">–</p>
              <p className="hint">Set the EGP/USD rate</p>
            </>
          ) : (
            <p className={`stat${d.month.margin < 0 ? " neg" : ""}`}>{egp(d.month.margin)}</p>
          )}
        </div>
        {(
          [
            ["pilot", "In free pilot"],
            ["active", "Paying"],
            ["past_due", "Payment due"],
          ] as const
        ).map(([k, l]) => (
          <div className="card" key={k}>
            <p className="label">{l}</p>
            <p className="stat">{d.statusCounts[k] ?? 0}</p>
          </div>
        ))}
        <div className="card">
          <p className="label">Invoices due soon</p>
          <p className="stat">{d.dueSoon}</p>
          <p className="hint">In the next 3 days</p>
        </div>
      </div>
      <div className="card google-balance">
        <h2>Google balance</h2>
        {d.googleBalance ? (
          <>
            <p className={`stat${d.googleBalance.leftUsd < 10 ? " neg" : ""}`}>
              {d.googleBalance.leftUsd.toFixed(2)} USD left
              {d.egpPerUsd !== null && <span className="soft small"> · about {Math.round(d.googleBalance.leftUsd * d.egpPerUsd).toLocaleString("en-US")} EGP</span>}
            </p>
            <p className="sub">
              You entered {d.googleBalance.setUsd.toFixed(2)} USD on {cairo(d.googleBalance.at)}; Garrab has spent about {d.googleBalance.spentUsd.toFixed(2)} USD on Google AI since.
              {d.googleBalance.daysLeft !== null
                ? ` At the last 7 days' pace (${d.googleBalance.perDayUsd.toFixed(2)} USD a day), that's about ${d.googleBalance.daysLeft} days.`
                : " No Google AI spending in the last 7 days."}{" "}
              You get an alert when it's under 10 USD or 3 days.
            </p>
          </>
        ) : (
          <p className="sub">Not set yet. Enter the balance Google shows you, and Garrab will count down from it with every AI preview, test and answer.</p>
        )}
        <div className="row">
          <button
            className="btn small ghost"
            onClick={async () => {
              const v = prompt("Your Google balance right now, in USD (from Google AI Studio → Billing, or Google Cloud → Billing):", "");
              if (v === null || v.trim() === "") return;
              const n = Number(v.replace(/[^0-9.]/g, ""));
              if (!Number.isFinite(n)) return;
              await api("/settings", { googleBalanceUsd: n });
              await load();
            }}
          >
            {d.googleBalance ? "Update balance (after a top-up)" : "Enter balance"}
          </button>
          <span className="small muted">An estimate from our own records of each AI call (Google's list prices). Google's billing page is the exact figure.</span>
        </div>
      </div>
      <div className="card">
        <h2>AI spending</h2>
        <p className="sub">
          If AI spend reaches the daily cap, all previews pause on their own and you get an alert. Keep it below your Google balance.
        </p>
        <div className="row">
          <span>
            Daily cap: <strong>{d.dailyCapUsd} USD</strong>
          </span>
          <button
            className="btn small ghost"
            onClick={async () => {
              const v = Number(prompt("Daily AI spending cap, in USD (for example 2):", String(d.dailyCapUsd)) ?? "");
              if (v > 0) {
                await api("/settings", { globalDailyCapUsd: v });
                await load();
              }
            }}
          >
            Change daily cap
          </button>
          <span style={{ marginInlineEnd: 8 }} aria-hidden="true" />
          <span>
            Rate: <strong>{d.egpPerUsd === null ? "not set" : `${d.egpPerUsd} EGP per USD`}</strong>
          </span>
          <button
            className="btn small ghost"
            onClick={async () => {
              const v = Number(prompt("EGP per 1 USD (today's rate):", d.egpPerUsd === null ? "" : String(d.egpPerUsd)) ?? "");
              if (v > 0) {
                await api("/settings", { egpPerUsd: v });
                await load();
              }
            }}
          >
            {d.egpPerUsd === null ? "Set rate" : "Change rate"}
          </button>
        </div>
      </div>
      {d.pendingClaims.length > 0 && (
        <div className="card dark">
          <h2>Payments to confirm</h2>
          {d.pendingClaims.map((c) => (
            <p key={c.id} className="row">
              {c.name}: {egp(c.total)} ({c.number}), ref {c.reference}
              <button className="btn small accent" onClick={async () => (await api(`/claims/${c.id}/decide`, { confirm: true }), load())}>Confirm</button>
              <button className="btn small ghost" onClick={async () => (await api(`/claims/${c.id}/decide`, { confirm: false }), load())}>Not received</button>
            </p>
          ))}
        </div>
      )}
      <div className="card">
        <h2>Brands</h2>
        <p className="sub">Brands in a pilot or on a paid plan. Click a name for details, billing and the on/off switch.</p>
        {d.egpPerUsd === null && (
          <p className="small warn">
            Set the EGP/USD rate to see margins.{" "}
            <button
              className="btn small ghost"
              onClick={async () => {
                const v = Number(prompt("EGP per 1 USD (today's rate):") ?? "");
                if (v > 0) {
                  await api("/settings", { egpPerUsd: v });
                  await load();
                }
              }}
            >
              Set rate
            </button>
          </p>
        )}
        {d.clients.length === 0 ? (
          <div className="empty">
            <strong>No brands yet</strong>
            Invite your first brand from the Onboarding tab. It shows up here once its pilot starts.
          </div>
        ) : (
        <div className="table-wrap">
        <label className="small filter-check">
          <input type="checkbox" checked={foundingOnly} onChange={(e) => setFoundingOnly(e.target.checked)} /> Founding brands only
        </label>
        <table>
          <thead>
            <tr>
              <th>Brand</th>
              <th>Status</th>
              <th>Plan</th>
              <th>Paid until</th>
              <th>Previews</th>
              <th>Revenue (30 days)</th>
              <th>AI cost (30 days)</th>
              <th>Margin (30 days)</th>
            </tr>
          </thead>
          <tbody>
            {d.clients.filter((c) => !foundingOnly || c.founding !== null).map((c) => (
              <tr key={c.id}>
                <td>
                  <a href="#" onClick={(e) => (e.preventDefault(), open(c.id))}>{c.name}</a>
                </td>
                <td>
                  <StatusChip status={c.status} />
                  {c.manualHold ? <span title="Held by you"> ⛔</span> : ""}
                </td>
                <td>
                  {nice(PLAN_NAME, c.plan)}
                  {c.founding !== null && <span className="chip peach" style={{ marginInlineStart: 6 }}>{c.founding ? `Founding #${c.founding}` : "Founding"}</span>}
                </td>
                <td>{c.paidThrough ?? "–"}</td>
                <td>{c.previews}</td>
                <td>{egp(c.revenue30)}</td>
                <td>{c.costUsd30.toFixed(2)} USD</td>
                <td>{c.margin30 === null ? "–" : egp(c.margin30)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        )}
      </div>
      <div className="cols">
        <div className="card">
          <h2>Alerts</h2>
          {d.alerts.length === 0 ? (
            <p className="small muted">All clear. Anything that needs you shows up here and in Telegram.</p>
          ) : (
            <ul className="list">
              {d.alerts.map((a) => (
                <li key={a.id} style={{ display: "block" }}>
                  <span className="chip peach">{cap(a.kind.replace(/_/g, " "))}</span> <span className="small muted">{cairo(a.created_at)}</span>
                  <div className="small" style={{ margin: "4px 0" }}>{a.message}</div>
                  <a href="#" className="small" onClick={async (e) => (e.preventDefault(), await api(`/alerts/${a.id}/resolve`, {}), load())}>Dismiss</a>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="card">
          <h2>Background jobs</h2>
          <p className="sub">Last run, Cairo time.</p>
          <ul className="list">
            {d.crons.map((c) => (
              <li key={c.job}>
                <span>
                  <span className={c.ok ? "ok" : "bad-text"}>{c.ok ? "✓" : "✗"}</span> {nice(JOB_NAME, c.job)}
                </span>
                <span className="small muted">{cairo(c.last_run)}</span>
              </li>
            ))}
          </ul>
          <p style={{ marginBottom: 0 }}>
            <button className="btn small ghost" onClick={async () => (await api("/jobs/billing_run/run", {}), load())}>Run billing now</button>
          </p>
        </div>
        <div className={`card ${d.globalKill ? "dark" : ""}`}>
          <h2>Emergency switch</h2>
          <p className="small">{d.globalKill ? "ON: try-on is switched off for every brand." : "Off. Turning it on switches try-on off for every brand within a minute."}</p>
          <button
            className={`btn small ${d.globalKill ? "accent" : ""}`}
            onClick={async () => {
              const reason = prompt(d.globalKill ? "Reason for turning previews back on:" : "Reason for disabling ALL previews:");
              if (!reason || reason.trim().length < 3) return;
              await api("/global-kill", { on: !d.globalKill, reason });
              await load();
            }}
          >
            {d.globalKill ? "Turn previews back on" : "Disable all previews"}
          </button>
        </div>
        <div className="card">
          <h2>Privacy line</h2>
          <p className="small">
            {d.privacyClaim
              ? "On. Shoppers see: \"We don't save it on our systems.\""
              : "Off. Needs a PASS report from the Genlook delete check (docs/privacy/), less than 90 days old."}
          </p>
          <button
            className="btn small ghost"
            onClick={async () => {
              if (d.privacyClaim) {
                if (!confirm("Turn the privacy line off?")) return;
                await api("/privacy-claim", { on: false });
              } else {
                const raw = prompt("Paste the PASS report (JSON from docs/privacy/):");
                if (!raw) return;
                try {
                  await api("/privacy-claim", { on: true, report: JSON.parse(raw) });
                } catch {
                  alert("That report wasn't accepted. It must be a PASS less than 90 days old.");
                }
              }
              await load();
            }}
          >
            {d.privacyClaim ? "Turn off" : "Turn on with report"}
          </button>
        </div>
      </div>
    </>
  );
}

const ENV = /^admin\.garrabb\.com$/.test(location.hostname) ? "Live" : /staging/.test(location.hostname) ? "Staging" : "Local";

function App() {
  const [rows, setRows] = useState<Row[]>([]);
  const [funnel, setFunnel] = useState<Stage[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const supportFor = /support=([A-Z0-9]+)/.exec(location.hash)?.[1] ?? null;
  const [tab, setTab] = useState<"dashboard" | "usage" | "onboarding" | "support" | "install" | "outreach" | "offers" | "partners">(supportFor ? "support" : "dashboard");
  const waiting = useSupportWaiting();
  // The brand card's "How to install" link opens the guide.
  useEffect(() => {
    const go = () => (setTab("install"), setOpen(null), scrollTo(0, 0));
    addEventListener("garrab:install-guide", go);
    return () => removeEventListener("garrab:install-guide", go);
  }, []);
  const load = useCallback(async () => {
    const [a, f] = await Promise.all([api<{ accounts: Row[] }>("/accounts"), api<{ stages: Stage[] }>("/funnel")]);
    setRows(a.accounts);
    setFunnel(f.stages);
  }, []);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    const m = /account=([A-Z0-9]+)/.exec(location.hash);
    if (m) setOpen(m[1]!);
  }, []);

  return (
    <>
    <header className="bar">
      <div className="bar-inner">
        <a className="brand" href="/" onClick={(e) => (e.preventDefault(), setTab("dashboard"), setOpen(null))}>
          <img src="/mark-dark.svg" alt="" width="34" height="34" />
          Garrab <small>Admin</small>
        </a>
        <span className={`env ${ENV === "Live" ? "live" : ""}`}>{ENV}</span>
        <nav aria-label="Admin">
          <a href="#" aria-current={tab === "dashboard" ? "page" : undefined} onClick={(e) => (e.preventDefault(), setTab("dashboard"), setOpen(null))}>Dashboard</a>
          <a href="#" aria-current={tab === "usage" ? "page" : undefined} onClick={(e) => (e.preventDefault(), setTab("usage"), setOpen(null))}>Usage</a>
          <a href="#" aria-current={tab === "onboarding" ? "page" : undefined} onClick={(e) => (e.preventDefault(), setTab("onboarding"))}>Onboarding</a>
          <a href="#" aria-current={tab === "support" ? "page" : undefined} onClick={(e) => (e.preventDefault(), setTab("support"), setOpen(null))}>
            Support{waiting > 0 && <span className="nav-badge" aria-label={`${waiting} waiting`}>{waiting}</span>}
          </a>
          <a href="#" aria-current={tab === "outreach" ? "page" : undefined} onClick={(e) => (e.preventDefault(), setTab("outreach"), setOpen(null))}>Outreach</a>
          <a href="#" aria-current={tab === "offers" ? "page" : undefined} onClick={(e) => (e.preventDefault(), setTab("offers"), setOpen(null))}>Offers</a>
          <a href="#" aria-current={tab === "partners" ? "page" : undefined} onClick={(e) => (e.preventDefault(), setTab("partners"), setOpen(null))}>Partners</a>
          <a href="#" aria-current={tab === "install" ? "page" : undefined} onClick={(e) => (e.preventDefault(), setTab("install"), setOpen(null))}>Install guide</a>
        </nav>
      </div>
    </header>
    <main className="page">
      {open && <Detail id={open} onClose={() => setOpen(null)} onChange={load} />}
      {tab === "dashboard" && <Dashboard open={setOpen} />}
      {tab === "usage" && <Usage openBrand={(id) => (setOpen(id), scrollTo(0, 0))} />}
      {tab === "support" && <Support initial={supportFor} openBrand={(id) => (setOpen(id), scrollTo(0, 0))} />}
      {tab === "install" && <InstallGuide onBrands={() => setTab("dashboard")} />}
      {tab === "outreach" && <Outreach />}
      {tab === "offers" && <Offers openBrand={(id) => (setOpen(id), scrollTo(0, 0))} />}
      {tab === "partners" && <Partners openBrand={(id) => (setOpen(id), scrollTo(0, 0))} />}
      {tab === "onboarding" && (
      <>
      <div className="page-head">
        <div>
          <h1>
            Onboarding <span className="soft">from invite to live</span>
          </h1>
          <p className="small muted">Every brand moves through these steps on its own; you only step in when something is stuck.</p>
        </div>
      </div>
      <Leads openBrand={(id) => (setOpen(id), scrollTo(0, 0))} />
      <div className="stats" aria-label="Funnel">
        {funnel.map((s) => (
          <div className="card" key={s.stage}>
            <p className="label">{nice(STEP_NAME, s.stage)}</p>
            <p className="stat">{s.count}</p>
            {s.conversion !== null && <p className="hint">{s.conversion}% of the step before</p>}
          </div>
        ))}
      </div>
      <Invite onDone={load} />
      {msg && <p className="note">{msg}</p>}
      <div className="card">
        <h2>Brands being onboarded</h2>
        {rows.length === 0 ? (
          <div className="empty">
            <strong>No brands yet</strong>
            Use the form above to invite your first brand.
          </div>
        ) : (
        <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Brand</th>
              <th>Status</th>
              <th>Current step</th>
              <th>Time in step</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <a href="#" onClick={(e) => (e.preventDefault(), setOpen(r.id))}>
                    {r.name}
                  </a>
                </td>
                <td>
                  <StatusChip status={r.status} />
                </td>
                <td>{r.stepLabel}</td>
                <td>
                  {r.hoursInStep === null ? (
                    "–"
                  ) : r.hoursInStep > 48 && r.status === "onboarding" ? (
                    <span className="chip bad">Stuck {Math.round(r.hoursInStep / 24)} days</span>
                  ) : r.hoursInStep >= 48 ? (
                    `${Math.round(r.hoursInStep / 24)} days`
                  ) : (
                    `${r.hoursInStep} h`
                  )}
                </td>
                <td>
                  <div className="row">
                    <button className="btn small ghost" onClick={async () => setMsg((await api<{ sent: boolean }>(`/accounts/${r.id}/remind`, {})).sent ? `Reminder sent to ${r.name}.` : "Already reminded today.")}>
                      Send reminder
                    </button>
                    <button className="btn small ghost" title="Check this brand's step again now" onClick={async () => (await api(`/accounts/${r.id}/advance`, {}), load())}>
                      Check again
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        )}
      </div>
      </>
      )}
    </main>
    <footer className="foot">
      <span>Garrab Admin · {ENV} · Signed in through Cloudflare Access</span>
      <a href="https://www.theinfinisync.com" target="_blank" rel="noopener">
        Powered by Infinisync by Arotech
      </a>
    </footer>
    </>
  );
}

stackTables();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
