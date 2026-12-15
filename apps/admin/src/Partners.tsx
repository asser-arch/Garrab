/**
 * Partners (Garrab Partners, offer brief §2): applications, partners and their codes, referrals to check,
 * leads partners sent, the monthly payout run (pay by hand, then "Mark paid" with the reference), refunds,
 * adjustments and the commission terms. Every money or status change asks for a reason and is logged.
 */
import { useCallback, useEffect, useState } from "react";

async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/admin-api${path}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

interface Partner {
  id: string;
  type: "partner" | "client";
  name: string;
  email: string;
  phone: string | null;
  instagram: string | null;
  website: string | null;
  what_you_do: string | null;
  brands_worked_with: string | null;
  payout_method: string | null;
  payout_handle: string | null;
  status: string;
  created_at: string;
  account_id: string | null;
  code: string | null;
  brands: number;
  paying: number;
  pending: number;
  payable: number;
  paid: number;
  credits: number;
}
interface Data {
  partners: Partner[];
  flagged: { id: string; code: string; source: string; flag: string; locked_at: string; brand: string; account_id: string; partner: string }[];
  leads: { id: string; brand_name: string; instagram: string | null; contact: string | null; status: string; created_at: string; partner: string }[];
  payments: { id: string; amount: number; method: string; created_at: string; refunded_at: string | null; refund_reason: string | null; brand: string; number: string; partner: string; commission: string | null }[];
  payouts: { partner_id: string; name: string; payout_method: string | null; payout_handle: string | null; balance: number; due: boolean }[];
  terms: { rateBp: number; boostedRateBp: number; boostAtPaying: number; payoutMin: number; holdDays: number; windowMonths: number };
}

const egp = (p: number): string => `${(p / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })} EGP`;
const day = (iso: string): string => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Cairo" }).format(new Date(iso));
const WHAT: Record<string, string> = { agency: "Agency", creator: "Photographer / creator", influencer: "Influencer", consultant: "Consultant", other: "Other" };
const METHOD: Record<string, string> = { instapay: "InstaPay", vodafone_cash: "Vodafone Cash" };
const ask = (q: string): string | null => {
  const r = prompt(q);
  return r && r.trim().length >= 3 ? r.trim() : null;
};

export function Partners({ openBrand }: { openBrand: (id: string) => void }) {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [terms, setTerms] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    const r = await api<Data>("/partners");
    setD(r);
    setTerms({ rate: String(r.terms.rateBp / 100), boosted: String(r.terms.boostedRateBp / 100), at: String(r.terms.boostAtPaying), min: String(r.terms.payoutMin / 100) });
  }, []);
  useEffect(() => void load(), [load]);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setMsg(ok);
      await load();
    } catch (e) {
      setMsg(e instanceof Error ? `Couldn't do that: ${e.message.replace(/_/g, " ")}` : "Couldn't do that.");
    }
  };
  if (!d) return <p className="muted">Loading…</p>;

  const applied = d.partners.filter((p) => p.type === "partner" && p.status === "applied");
  const partners = d.partners.filter((p) => p.type === "partner" && p.status !== "applied" && p.status !== "rejected");
  const clients = d.partners.filter((p) => p.type === "client");
  const decide = (p: Partner, decision: string, needReason: boolean) => {
    const reason = needReason ? ask(`Reason to ${decision} ${p.name} (kept in the log):`) : undefined;
    if (needReason && !reason) return;
    void run(() => api(`/partners/${p.id}/decide`, { decision, reason }), decision === "approve" ? `${p.name} approved. Their code and link are on the way by email.` : `${p.name}: ${decision} done.`);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Partners</h1>
          <p className="muted">
            {d.terms.rateBp / 100}% for {d.terms.windowMonths} months ({d.terms.boostedRateBp / 100}% from {d.terms.boostAtPaying} paying brands) · {d.terms.holdDays}-day hold · payouts from{" "}
            {egp(d.terms.payoutMin)} on the 5th. Partners apply and sign in at garrabb.com/#partners.
          </p>
        </div>
      </div>
      {msg && (
        <p className="note" role="status">
          {msg}
        </p>
      )}

      <div className="card">
        <h2>Applications ({applied.length})</h2>
        {!applied.length && <p className="muted">No new applications.</p>}
        {applied.map((p) => (
          <div key={p.id} className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 12, borderTop: "1px solid var(--line)", padding: "12px 0" }}>
            <div>
              <strong>{p.name}</strong> · {WHAT[p.what_you_do ?? ""] ?? p.what_you_do} · applied {day(p.created_at)}
              <p className="small" style={{ margin: "4px 0" }}>
                <a href={`https://wa.me/${(p.phone ?? "").replace(/\D/g, "").replace(/^0/, "20")}`} target="_blank" rel="noreferrer">
                  WhatsApp {p.phone}
                </a>{" "}
                · {p.email}
                {p.instagram && (
                  <>
                    {" "}
                    ·{" "}
                    <a href={`https://instagram.com/${p.instagram}`} target="_blank" rel="noreferrer">
                      @{p.instagram}
                    </a>
                  </>
                )}
                {p.website && <> · {p.website}</>}
              </p>
              {p.brands_worked_with && <p className="small muted" style={{ margin: 0 }}>Worked with: {p.brands_worked_with}</p>}
              <p className="small muted" style={{ margin: 0 }}>
                Paid by {METHOD[p.payout_method ?? ""] ?? "-"}: {p.payout_handle}
              </p>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn" onClick={() => decide(p, "approve", false)}>
                Approve
              </button>
              <button className="btn ghost" onClick={() => decide(p, "reject", true)}>
                Reject
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <h2>Payouts due</h2>
        <p className="small muted">Pay each partner by hand (InstaPay or Vodafone Cash), then press Mark paid and type the transfer reference. Under {egp(d.terms.payoutMin)} rolls over to next month.</p>
        {!d.payouts.length && <p className="muted">Nothing ready to pay.</p>}
        {d.payouts.map((p) => (
          <div key={p.partner_id} className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 12, borderTop: "1px solid var(--line)", padding: "10px 0" }}>
            <span>
              <strong>{p.name}</strong> · {egp(p.balance)} · {METHOD[p.payout_method ?? ""] ?? "-"}: {p.payout_handle}
              {!p.due && <span className="small muted"> (under the minimum, rolls over)</span>}
            </span>
            {p.due && (
              <button
                className="btn"
                onClick={() => {
                  const reference = ask(`Transfer reference for ${egp(p.balance)} to ${p.name}:`);
                  if (reference) void run(() => api(`/partners/${p.partner_id}/paid`, { reference }), `Marked ${egp(p.balance)} to ${p.name} as paid.`);
                }}
              >
                Mark paid
              </button>
            )}
          </div>
        ))}
      </div>

      {d.flagged.length > 0 && (
        <div className="card">
          <h2>Referrals to check ({d.flagged.length})</h2>
          <p className="small muted">These look like a partner referring itself (same email, phone, Instagram or website). No reward until you clear them.</p>
          {d.flagged.map((r) => (
            <div key={r.id} className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 12, borderTop: "1px solid var(--line)", padding: "10px 0" }}>
              <span>
                <a href="#" onClick={(e) => (e.preventDefault(), openBrand(r.account_id))}>
                  {r.brand}
                </a>{" "}
                via {r.partner} ({r.code}, {r.source === "link" ? "link" : "typed code"}) · {day(r.locked_at)}
              </span>
              <span className="row" style={{ gap: 8 }}>
                <button
                  className="btn"
                  onClick={() => {
                    const reason = ask("Why is this fine? (kept in the log)");
                    if (reason) void run(() => api(`/referrals/${r.id}/clear`, { reason }), "Cleared. Rewards from past payments were added.");
                  }}
                >
                  Clear
                </button>
                <button
                  className="btn ghost"
                  onClick={() => {
                    const reason = ask("Reason to reject this referral:");
                    if (reason) void run(() => api(`/referrals/${r.id}/reject`, { reason }), "Rejected: it won't earn anything.");
                  }}
                >
                  Reject
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <h2>Partners ({partners.length})</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Partner</th>
                <th>Code</th>
                <th>Brands</th>
                <th>Waiting</th>
                <th>Ready</th>
                <th>Paid</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {partners.map((p) => (
                <tr key={p.id}>
                  <td data-label="Partner">
                    <strong>{p.name}</strong>
                    <br />
                    <span className="small muted">
                      {p.email} · {p.status}
                    </span>
                  </td>
                  <td data-label="Code">{p.code ?? "-"}</td>
                  <td data-label="Brands">
                    {p.brands} ({p.paying} paying)
                  </td>
                  <td data-label="Waiting">{egp(p.pending)}</td>
                  <td data-label="Ready">{egp(p.payable)}</td>
                  <td data-label="Paid">{egp(p.paid)}</td>
                  <td>
                    <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                      <button
                        className="btn small ghost"
                        onClick={() => {
                          const amt = Number(prompt("Adjustment in EGP (use a minus for a deduction, e.g. -200):"));
                          if (!amt) return;
                          const reason = ask("Reason (kept in the log):");
                          if (reason) void run(() => api(`/partners/${p.id}/adjust`, { amountEgp: amt, reason }), "Adjustment added.");
                        }}
                      >
                        Adjust
                      </button>
                      {p.status === "approved" && (
                        <button className="btn small ghost" onClick={() => decide(p, "pause", true)}>
                          Pause
                        </button>
                      )}
                      {p.status === "paused" && (
                        <button className="btn small ghost" onClick={() => decide(p, "resume", false)}>
                          Resume
                        </button>
                      )}
                      {p.status !== "ended" && (
                        <button className="btn small ghost" onClick={() => decide(p, "end", true)}>
                          End
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h2>Brands referring brands ({clients.length})</h2>
        <p className="small muted">Paying brands get a free month (a credit on their next invoice) when a brand they referred pays its first invoice.</p>
        {!clients.length && <p className="muted">No brand has shared its code yet.</p>}
        {clients.map((p) => (
          <p key={p.id} className="small">
            {p.account_id ? (
              <a href="#" onClick={(e) => (e.preventDefault(), openBrand(p.account_id!))}>
                {p.name}
              </a>
            ) : (
              p.name
            )}{" "}
            · code {p.code} · {p.brands} referred ({p.paying} paying) · {p.credits} free month{p.credits === 1 ? "" : "s"} earned
          </p>
        ))}
      </div>

      <div className="card">
        <h2>Leads from partners</h2>
        {!d.leads.length && <p className="muted">No leads yet.</p>}
        {d.leads.map((l) => (
          <div key={l.id} className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8, borderTop: "1px solid var(--line)", padding: "8px 0" }}>
            <span>
              <strong>{l.brand_name}</strong>
              {l.instagram && (
                <>
                  {" "}
                  ·{" "}
                  <a href={`https://instagram.com/${l.instagram}`} target="_blank" rel="noreferrer">
                    @{l.instagram}
                  </a>
                </>
              )}
              {l.contact && <> · {l.contact}</>} · from {l.partner} · {day(l.created_at)}
            </span>
            <select aria-label={`Status of ${l.brand_name}`} value={l.status} onChange={(e) => void run(() => api(`/partner-leads/${l.id}`, { status: e.target.value }), "Lead updated.")}>
              {["new", "contacted", "signed_up", "closed", "duplicate"].map((s) => (
                <option key={s} value={s}>
                  {s.replace("_", " ")}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>

      <div className="card">
        <h2>Payments from referred brands</h2>
        <p className="small muted">Refunding a payment cancels its commission, or takes it back from the partner's next payout if it was already paid. Return the money to the brand yourself.</p>
        {!d.payments.length && <p className="muted">None yet.</p>}
        {d.payments.map((y) => (
          <div key={y.id} className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8, borderTop: "1px solid var(--line)", padding: "8px 0" }}>
            <span>
              {y.brand} · {y.number} · {egp(y.amount)} · {day(y.created_at)} · via {y.partner} · commission {y.commission?.replace("_", " ") ?? "none"}
              {y.refunded_at && <span className="small muted"> · refunded: {y.refund_reason}</span>}
            </span>
            {!y.refunded_at && (
              <button
                className="btn small ghost"
                onClick={() => {
                  const reason = ask(`Refund ${egp(y.amount)} from ${y.brand}? Reason:`);
                  if (reason) void run(() => api(`/payments/${y.id}/refund`, { reason }), "Marked refunded.");
                }}
              >
                Refund
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="card">
        <h2>Commission terms</h2>
        <div className="form-grid">
          {(
            [
              ["rate", "Commission (%)"],
              ["boosted", "Higher commission (%)"],
              ["at", "Higher from this many paying brands"],
              ["min", "Minimum payout (EGP)"],
            ] as const
          ).map(([k, label]) => (
            <label key={k}>
              {label}
              <input type="number" value={terms[k] ?? ""} onChange={(e) => setTerms({ ...terms, [k]: e.target.value })} />
            </label>
          ))}
        </div>
        <p className="small muted">Changes apply to new invoices only.</p>
        <button
          className="btn"
          onClick={() => {
            const reason = ask("Reason for changing the terms (kept in the log):");
            if (reason)
              void run(
                () => api("/partner-terms", { ratePct: Number(terms.rate), boostedPct: Number(terms.boosted), boostAtPaying: Number(terms.at), payoutMinEgp: Number(terms.min), reason }),
                "Terms saved.",
              );
          }}
        >
          Save terms
        </button>
      </div>
    </>
  );
}
