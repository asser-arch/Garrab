/**
 * Offers: the Ramadan-Ready Founding Offer. Edit its terms and words, open or close it, see the seats and the
 * founding brands. Every change needs a reason and is logged. Closing it removes it from the website, the
 * sign-up page and the support bot within a minute; brands that already have founding prices keep them.
 */
import { useCallback, useEffect, useState } from "react";

async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(
    `/admin-api${path}`,
    body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
  );
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

interface Offer {
  code: string;
  name: string;
  startsAt: string;
  endsAt: string;
  seatCap: number;
  seatsUsed: number;
  seatsLeft: number;
  open: boolean;
  active: boolean;
  terms: { introMonths: number; intro: { starter: number; growth: number }; lifetimeDiscountBp: number };
  copy: Record<string, string>;
}
interface Brand {
  id: string;
  name: string;
  status: string;
  founding_seat_number: number | null;
  founding_lost_at: string | null;
  created_at: string;
  pilot_started_at: string | null;
}

const egp = (p: number): string => `${(p / 100).toLocaleString("en-US")} EGP`;
const cairoDate = (iso: string): string =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Cairo" }).format(new Date(iso));

export function Offers({ openBrand }: { openBrand: (id: string) => void }) {
  const [d, setD] = useState<{ offer: Offer | null; brands: Brand[] } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    const r = await api<{ offer: Offer | null; brands: Brand[] }>("/offers");
    setD(r);
    if (r.offer)
      setForm({
        ends: r.offer.endsAt.slice(0, 10),
        seatCap: String(r.offer.seatCap),
        introMonths: String(r.offer.terms.introMonths),
        starter: String(r.offer.terms.intro.starter / 100),
        growth: String(r.offer.terms.intro.growth / 100),
        pct: String(r.offer.terms.lifetimeDiscountBp / 100),
        bannerEn: r.offer.copy.banner_en ?? "",
        bannerAr: r.offer.copy.banner_ar ?? "",
      });
  }, []);
  useEffect(() => void load(), [load]);
  if (!d) return <p className="muted">Loading…</p>;
  const o = d.offer;
  if (!o) return <p className="muted">No offer set up.</p>;

  const save = async (extra: Record<string, unknown> = {}) => {
    const reason = prompt("Reason for this change (required, kept in the log):");
    if (!reason || reason.trim().length < 3) return;
    try {
      // The deadline is the end of that day in Cairo (UTC+2 in winter).
      const endsAt = new Date(`${form.ends}T23:59:59.999+02:00`).toISOString();
      await api(`/offers/${o.code}`, {
        endsAt,
        seatCap: Number(form.seatCap),
        introMonths: Number(form.introMonths),
        starterIntroEgp: Number(form.starter),
        growthIntroEgp: Number(form.growth),
        lifetimeDiscountPct: Number(form.pct),
        copy: { banner_en: form.bannerEn ?? "", banner_ar: form.bannerAr ?? "" },
        reason: reason.trim(),
        ...extra,
      });
      setMsg("Saved. The website and sign-up page update within a minute.");
      await load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Couldn't save.");
    }
  };
  const field = (k: string, label: string, type = "text") => (
    <label>
      {label}
      <input type={type} value={form[k] ?? ""} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
    </label>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Offers</h1>
          <p className="muted">{o.name}</p>
        </div>
      </div>
      {msg && (
        <p className="note" role="status">
          {msg}
        </p>
      )}
      <div className="card">
        <p>
          <span className={`chip ${o.open ? "mint" : ""}`}>{o.open ? "Open" : o.active ? "Closed (deadline passed or all seats taken)" : "Closed by you"}</span>{" "}
          <strong>
            {o.seatsUsed} of {o.seatCap} seats taken
          </strong>{" "}
          · {o.seatsLeft} left · until {cairoDate(o.endsAt)} (Cairo)
        </p>
        <p className="small muted">
          Seats are given when a brand's pilot goes live. The website shows the count only when 25 or fewer are left. Founding brands pay{" "}
          {egp(o.terms.intro.starter)} (Starter) or {egp(o.terms.intro.growth)} (Growth) for their first {o.terms.introMonths} paid months, then{" "}
          {o.terms.lifetimeDiscountBp / 100}% off the list price for as long as they stay. No setup fee.
        </p>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {o.active ? (
            <button className="btn ghost" onClick={() => void save({ active: false })}>
              Close the offer now
            </button>
          ) : (
            <button className="btn" onClick={() => void save({ active: true })}>
              Reopen the offer
            </button>
          )}
        </div>
      </div>

      <div className="card">
        <h2>Terms and words</h2>
        <div className="form-grid">
          {field("ends", "Last day (Cairo)", "date")}
          {field("seatCap", "Seats", "number")}
          {field("introMonths", "Founding months", "number")}
          {field("starter", "Starter founding price (EGP)", "number")}
          {field("growth", "Growth founding price (EGP)", "number")}
          {field("pct", "Lifetime discount after that (%)", "number")}
        </div>
        <label>
          Website banner (English)
          <textarea rows={2} value={form.bannerEn ?? ""} onChange={(e) => setForm({ ...form, bannerEn: e.target.value })} />
        </label>
        <label>
          Website banner (Arabic)
          <textarea rows={2} dir="rtl" value={form.bannerAr ?? ""} onChange={(e) => setForm({ ...form, bannerAr: e.target.value })} />
        </label>
        <p className="small muted">Changes apply to new invoices. Invoices already sent keep their amounts.</p>
        <button className="btn" onClick={() => void save()}>
          Save changes
        </button>
      </div>

      <div className="card">
        <h2>Founding brands ({d.brands.length})</h2>
        {d.brands.length === 0 ? (
          <p className="muted">None yet. Brands that sign up while the offer is open appear here; they get a seat when their pilot goes live.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Seat</th>
                  <th>Brand</th>
                  <th>Status</th>
                  <th>Signed up</th>
                  <th>Pilot live</th>
                </tr>
              </thead>
              <tbody>
                {d.brands.map((b) => (
                  <tr key={b.id}>
                    <td>{b.founding_lost_at ? `Lost ${b.founding_lost_at.slice(0, 10)}` : b.founding_seat_number ? `#${b.founding_seat_number}` : "Reserved"}</td>
                    <td>
                      <a href="#" onClick={(e) => (e.preventDefault(), openBrand(b.id))}>
                        {b.name}
                      </a>
                    </td>
                    <td>{b.status}</td>
                    <td>{b.created_at.slice(0, 10)}</td>
                    <td>{b.pilot_started_at ? b.pilot_started_at.slice(0, 10) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
