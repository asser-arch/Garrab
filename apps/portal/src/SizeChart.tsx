/**
 * Size charts for the size advisor (Starter and Growth). The brand's main chart is used for every clothing
 * product that has no chart of its own; a product can have its own (read from the website, or set here).
 * Garrab stores centimetres, all the way round. The brand can type, correct, or read a chart from a picture.
 */
import { useEffect, useState } from "react";
import { parseRange, rangeText, SizeChart, type SizeChartRow } from "@garrab/shared/fit";
import { api } from "./api.js";

type Col = "bust" | "waist" | "hips" | "length";
const COLS: [Col, string][] = [
  ["bust", "Bust / chest"],
  ["waist", "Waist"],
  ["hips", "Hips"],
  ["length", "Length"],
];
type Draft = { size: string } & Record<Col, string>;

const toDraft = (c: SizeChart | null): Draft[] =>
  c ? c.rows.map((r) => ({ size: r.size, bust: rangeText(r.bust), waist: rangeText(r.waist), hips: rangeText(r.hips), length: rangeText(r.length) })) : ["S", "M", "L", "XL"].map((size) => ({ size, bust: "", waist: "", hips: "", length: "" }));

/** The typed table → a chart in cm, or a plain-words problem. */
function readDraft(rows: Draft[], measure: "body" | "garment", unit: "cm" | "in"): { chart: SizeChart } | { error: string } {
  const out: SizeChartRow[] = [];
  for (const r of rows) {
    if (!r.size.trim() && COLS.every(([k]) => !r[k].trim())) continue;
    if (!r.size.trim()) return { error: "Every row needs a size name (S, M, 38…)." };
    const row: SizeChartRow = { size: r.size.trim() };
    for (const [k, label] of COLS) {
      if (!r[k].trim()) continue;
      const v = parseRange(r[k], unit);
      if (!v) return { error: `${label} for ${r.size}: type one number (85) or a range (83-87).` };
      if (v[0] < 15 || v[1] > 260) return { error: `${label} for ${r.size} looks wrong for ${unit === "cm" ? "centimetres" : "inches"}.` };
      row[k] = v;
    }
    out.push(row);
  }
  const parsed = SizeChart.safeParse({ measure, rows: out });
  if (parsed.success) return { chart: parsed.data };
  if (out.length < 2) return { error: "Add at least two sizes." };
  if (out.some((r) => !r.bust && !r.waist && !r.hips)) return { error: "Each size needs bust, waist or hips (length alone isn't enough)." };
  return { error: "Two rows have the same size name." };
}

export function ChartEditor({ initial, onSave, onCancel, saveLabel = "Save size chart" }: { initial: SizeChart | null; onSave: (c: SizeChart) => Promise<void>; onCancel: () => void; saveLabel?: string }) {
  const [rows, setRows] = useState<Draft[]>(toDraft(initial));
  const [measure, setMeasure] = useState<"body" | "garment">(initial?.measure ?? "body");
  const [unit, setUnit] = useState<"cm" | "in">("cm");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (i: number, k: keyof Draft, v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));

  return (
    <form
      className="chart-editor"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = readDraft(rows, measure, unit);
        if ("error" in r) return setError(r.error);
        setBusy(true);
        setError(null);
        try {
          await onSave(r.chart);
        } catch {
          setError("We couldn't save it. Please try again.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="row chart-read">
        <label className="btn small ghost file-btn">
          {busy ? "Reading…" : "Read it from a picture"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            disabled={busy}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              setBusy(true);
              setError(null);
              setNote(null);
              try {
                const fd = new FormData();
                fd.set("image", f);
                const r = await api<{ chart: SizeChart }>("/size-chart/read", { form: fd });
                setRows(toDraft(r.chart));
                setMeasure(r.chart.measure);
                setUnit("cm");
                setNote("Read from your picture. Please check every number, then save.");
              } catch (err) {
                const code = err instanceof Error ? err.message : "";
                setError(
                  code === "not_a_chart"
                    ? "We couldn't find a size chart in that picture. Try a clearer screenshot, or type it below."
                    : code === "rate_limited"
                      ? "That's a lot of pictures today. Please type the chart, or try again tomorrow."
                      : "We couldn't read that picture. Please try another one.",
                );
              } finally {
                setBusy(false);
              }
            }}
          />
        </label>
        <span className="small muted">A screenshot or photo of your size chart works.</span>
      </div>
      {note && (
        <p className="small" role="status">
          {note}
        </p>
      )}
      <div className="row chart-settings">
        <label className="small">
          These numbers are{" "}
          <select value={measure} onChange={(e) => setMeasure(e.target.value as "body" | "garment")}>
            <option value="body">the wearer's body</option>
            <option value="garment">the piece itself</option>
          </select>
        </label>
        <label className="small">
          in{" "}
          <select value={unit} onChange={(e) => setUnit(e.target.value as "cm" | "in")}>
            <option value="cm">cm</option>
            <option value="in">inches</option>
          </select>
        </label>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        All the way round (if your chart measures flat across, double it). Type one number (85) or a range (83-87). Leave a box empty if your chart doesn't have it.
      </p>
      <div className="chart-table-wrap">
        <table className="chart-table">
          <thead>
            <tr>
              <th scope="col">Size</th>
              {COLS.map(([k, label]) => (
                <th scope="col" key={k}>
                  {label}
                </th>
              ))}
              <th scope="col">
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>
                  <input aria-label={`Size name, row ${i + 1}`} value={r.size} maxLength={12} onChange={(e) => set(i, "size", e.target.value)} />
                </td>
                {COLS.map(([k, label]) => (
                  <td key={k}>
                    <input aria-label={`${label}, ${r.size || `row ${i + 1}`}`} inputMode="decimal" value={r[k]} maxLength={12} onChange={(e) => set(i, k, e.target.value)} />
                  </td>
                ))}
                <td>
                  <button type="button" className="linkish small" aria-label={`Remove ${r.size || `row ${i + 1}`}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        <button type="button" className="linkish small" disabled={rows.length >= 15} onClick={() => setRows([...rows, { size: "", bust: "", waist: "", hips: "", length: "" }])}>
          Add a size
        </button>
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button className="btn small" type="submit" disabled={busy}>
          {busy ? "Saving…" : saveLabel}
        </button>
        <button className="btn small ghost" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ChartTable({ chart }: { chart: SizeChart }) {
  const cols = COLS.filter(([k]) => chart.rows.some((r) => r[k]));
  return (
    <div className="chart-table-wrap">
      <table className="chart-table view">
        <thead>
          <tr>
            <th scope="col">Size</th>
            {cols.map(([k, l]) => (
              <th scope="col" key={k}>
                {l}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {chart.rows.map((r) => (
            <tr key={r.size}>
              <th scope="row">{r.size}</th>
              {cols.map(([k]) => (
                <td key={k}>{rangeText(r[k]) || "–"}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The brand's main size chart (Products page, fashion brands). */
export function MainSizeChart() {
  const [chart, setChart] = useState<SizeChart | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = async () => setChart((await api<{ chart: SizeChart | null }>("/size-chart")).chart);
  useEffect(() => {
    void load();
  }, []);
  if (chart === undefined) return null;
  return (
    <div className="card" id="size-chart">
      <h2>Your size chart</h2>
      <p className="small muted">
        Shoppers tap “Find my size”, answer three quick steps, and get their size from your chart, with how it fits at the bust, waist and hips. Without a chart, they get an estimate from your photos instead.
        It's used for every product unless a product has its own chart.
      </p>
      {msg && (
        <p className="small" role="status">
          {msg}
        </p>
      )}
      {editing ? (
        <ChartEditor
          initial={chart}
          onCancel={() => setEditing(false)}
          onSave={async (c) => {
            await api("/size-chart", { body: { chart: c } });
            setEditing(false);
            setMsg("Saved. Shoppers see it straight away.");
            await load();
          }}
        />
      ) : chart ? (
        <>
          <ChartTable chart={chart} />
          <p className="small muted">{chart.measure === "garment" ? "Measurements of the piece itself, in cm." : "Body measurements, in cm."}</p>
          <div className="row">
            <button className="btn small" type="button" onClick={() => (setMsg(null), setEditing(true))}>
              Edit
            </button>
            <button
              className="btn small ghost"
              type="button"
              onClick={async () => {
                if (!confirm("Remove your size chart? Shoppers will get an estimate from your photos instead.")) return;
                await api("/size-chart", { body: { chart: null } });
                setMsg("Removed.");
                await load();
              }}
            >
              Remove
            </button>
          </div>
        </>
      ) : (
        <p>
          <button className="btn small" type="button" onClick={() => (setMsg(null), setEditing(true))}>
            Add your size chart
          </button>
        </p>
      )}
    </div>
  );
}

/** One clothing product's chart line: its own chart, or the main chart. */
export function ProductChart({ id, chart, from, onSaved }: { id: string; chart: SizeChart | null; from: "shop" | "brand" | null; onSaved: () => void | Promise<void> }) {
  const [editing, setEditing] = useState(false);
  if (editing)
    return (
      <ChartEditor
        initial={chart}
        saveLabel="Save for this product"
        onCancel={() => setEditing(false)}
        onSave={async (c) => {
          await api(`/products/${id}/size-chart`, { body: { chart: c } });
          setEditing(false);
          await onSaved();
        }}
      />
    );
  return (
    <p className="small size-line">
      Size chart: {chart ? (from === "shop" ? "its own, read from your website" : "its own") : "your main chart"}{" "}
      <button type="button" className="linkish small" onClick={() => setEditing(true)}>
        {chart ? "Edit" : "Give it its own"}
      </button>
      {chart && (
        <>
          {" · "}
          <button
            type="button"
            className="linkish small"
            onClick={async () => {
              await api(`/products/${id}/size-chart`, { body: { chart: null } });
              await onSaved();
            }}
          >
            Use the main chart
          </button>
        </>
      )}
    </p>
  );
}
