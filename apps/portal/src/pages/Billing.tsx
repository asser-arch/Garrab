import { useEffect, useState } from "react";
import { api } from "../api.js";

interface Billing {
  status: string;
  plan: { name: string; price: number; listPrice: number; priceLabel: string | null; previews: number };
  founding: { seat: number | null; now: number; after: number; list: number; introMonths: number; month: number; changesOn: string | null; pct: number; note: string } | null;
  paidThrough: string | null;
  pilotEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  usage: { used: number; included: number; extra: number };
  canBuyPack: boolean;
  pack: { previews: number; price: number };
  pendingClaim: { number: string } | null;
  invoices: { number: string; kind: string; total: number; status: string; dueDate: string; period: string | null; payUrl: string; pdfUrl: string }[];
}

const egp = (p: number): string => `${(p / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })} EGP`;

const STATUS_TEXT: Record<string, string> = {
  pilot: "Pilot",
  active: "Active",
  past_due: "Payment late: try-on still on",
  suspended: "Switched off: payment needed",
  expired: "Pilot ended",
  archived: "Switched off",
  paused: "Paused by Garrab",
  cancelled: "Cancelled",
  onboarding: "Setting up",
};

export function Billing() {
  const [b, setB] = useState<Billing | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = async () => setB(await api<Billing>("/billing"));
  useEffect(() => void load(), []);
  if (!b) return <p className="muted">Loading…</p>;

  const total = b.usage.included + b.usage.extra;
  const off = ["suspended", "expired", "archived", "cancelled"].includes(b.status);
  const open = b.invoices.find((i) => i.status === "open" && i.kind === "plan");

  return (
    <>
      <h1>
        Billing <span className="soft">and plan</span>
      </h1>
      {msg && (
        <p className="note" role="status">
          {msg}
        </p>
      )}
      <div className={`card ${off ? "dark" : ""}`}>
        <p className="small" style={{ opacity: 0.8 }}>
          {STATUS_TEXT[b.status] ?? b.status}
        </p>
        {b.founding && (
          <p className="badge founding">{b.founding.seat ? `Founding brand #${b.founding.seat}` : "Founding brand"}</p>
        )}
        <h2>
          {b.plan.name}: {b.plan.price < b.plan.listPrice && <s className="soft">{egp(b.plan.listPrice)}</s>} {egp(b.plan.price)} a month,{" "}
          {b.plan.previews} previews
        </h2>
        {b.founding && (
          <p>
            {b.founding.month <= b.founding.introMonths
              ? `Founding price for your first ${b.founding.introMonths} paid months, then ${egp(b.founding.after)} a month${
                  b.founding.changesOn ? ` from ${b.founding.changesOn}` : ""
                }: ${b.founding.pct}% off for as long as you stay.`
              : `Your founding discount: ${b.founding.pct}% off the list price for as long as you stay.`}
          </p>
        )}
        <p>
          {b.paidThrough
            ? b.cancelAtPeriodEnd
              ? `Ends on ${b.paidThrough}. No more invoices.`
              : `Paid until ${b.paidThrough}. Payment is due before each month starts.`
            : b.pilotEndsAt
              ? `Your free pilot ends on ${b.pilotEndsAt.slice(0, 10)}.`
              : "Your pilot starts when your first product goes live."}
        </p>
        {b.pendingClaim ? (
          <p className="note">We're confirming your InstaPay transfer for {b.pendingClaim.number}. Try-on stays on while we check.</p>
        ) : (
          b.status !== "onboarding" &&
          (open || off || b.status === "pilot" || b.status === "past_due") && (
            <button
              className={`btn ${off ? "accent" : ""}`}
              onClick={async () => {
                const r = await api<{ payUrl: string }>("/billing/pay-now", { body: {} });
                location.href = r.payUrl;
              }}
            >
              {off ? "Pay and switch back on" : "Pay now"}
            </button>
          )
        )}
      </div>

      <div className="grid">
        <div className="card">
          <h2>Previews this month</h2>
          <p className="stat">
            {b.usage.used} <span className="muted small">of {total}</span>
          </p>
          {b.canBuyPack && (
            <>
              <p className="small muted">
                At 100% previews pause until next month. Add {b.pack.previews} more for {egp(b.pack.price)}; they unlock when paid.
              </p>
              <button
                className="btn small ghost"
                onClick={async () => {
                  const r = await api<{ payUrl: string }>("/billing/pack", { body: {} });
                  location.href = r.payUrl;
                }}
              >
                Add {b.pack.previews} previews
              </button>
            </>
          )}
        </div>
        <div className="card">
          <h2>Plan</h2>
          <p className="small muted">Month to month. Cancel any time; it ends at the end of the paid month.</p>
          {b.cancelAtPeriodEnd ? (
            <button
              className="btn small"
              onClick={async () => {
                await api("/billing/resume", { body: {} });
                setMsg("Your plan will continue.");
                await load();
              }}
            >
              Keep my plan
            </button>
          ) : (
            (b.status === "active" || b.status === "past_due" || b.status === "pilot") && (
              <button
                className="btn small ghost"
                onClick={async () => {
                  if (!confirm("Cancel at the end of your paid period? Try-on switches off then.")) return;
                  const r = await api<{ until: string | null }>("/billing/cancel", { body: {} });
                  setMsg(r.until ? `Cancelled. Try-on stays on until ${r.until.slice(0, 10)}.` : "Cancelled.");
                  await load();
                }}
              >
                Cancel plan
              </button>
            )
          )}
        </div>
      </div>

      <ReferCard />

      <div className="card">
        <h2>Invoices</h2>
        {b.invoices.length === 0 ? (
          <p className="muted">No invoices yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>For</th>
                <th>Amount</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {b.invoices.map((i) => (
                <tr key={i.number}>
                  <td>{i.number}</td>
                  <td className="small">{i.kind === "pack" ? "Extra previews" : (i.period ?? "First month")}</td>
                  <td>{egp(i.total)}</td>
                  <td>{i.status === "paid" ? <span className="chip mint">Paid</span> : <span className="chip peach">Due {i.dueDate}</span>}</td>
                  <td className="row">
                    {i.status === "open" && (
                      <a className="btn small" href={i.payUrl}>
                        Pay
                      </a>
                    )}
                    <a className="small" href={i.pdfUrl}>
                      PDF
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

interface Referral {
  eligible: boolean;
  code: string | null;
  link: string | null;
  referred: number;
  earned: number;
  waiting: number;
}

/** "Refer a brand, get a month free": paying brands share their code; a free month for each referred brand that pays. */
function ReferCard() {
  const [r, setR] = useState<Referral | null>(null);
  const [copied, setCopied] = useState(false);
  const load = async () => setR(await api<Referral>("/referral"));
  useEffect(() => void load().catch(() => setR(null)), []);
  if (!r || (!r.eligible && !r.code)) return null;
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* the link is on screen */
    }
  };
  return (
    <div className="card">
      <h2>Refer a brand, get a month free</h2>
      <p>
        Know another brand that would like try-on? Share your link or code. When they pay their first invoice, your next month is free: it comes off your next invoice. Free
        months add up, and they're credit, not cash.
      </p>
      {r.code && r.link ? (
        <>
          <p>
            Your code: <strong style={{ fontSize: 20, letterSpacing: ".04em" }}>{r.code}</strong>
          </p>
          <p className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span dir="ltr" style={{ wordBreak: "break-all" }}>
              {r.link}
            </span>
            <button className="btn small ghost" onClick={() => void copy(r.link!)}>
              {copied ? "Copied" : "Copy link"}
            </button>
          </p>
          <p className="small muted">
            {r.referred} brand{r.referred === 1 ? "" : "s"} signed up with your code · {r.earned} free month{r.earned === 1 ? "" : "s"} earned
            {r.waiting ? ` · ${r.waiting} waiting for your next invoice` : ""}
          </p>
        </>
      ) : (
        <button
          className="btn"
          onClick={() =>
            void api<{ code: string }>("/referral", { body: {} })
              .then(load)
              .catch(() => undefined)
          }
        >
          Get my referral link
        </button>
      )}
    </div>
  );
}
