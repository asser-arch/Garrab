import { useEffect, useState } from "react";
import { BulkAdd, prepareProductPhoto } from "@garrab/ui/BulkAdd";
import { api, atOrAfter, type Me, type Product } from "../api.js";
import { ProductName } from "../Rename.js";
import { ProductSize } from "../Size.js";
import { MainSizeChart, ProductChart } from "../SizeChart.js";

export function Products({
  me,
  refresh,
}: {
  me: Me;
  refresh: () => Promise<void>;
}) {
  const [list, setList] = useState<Product[] | null>(null);
  const [max, setMax] = useState<number | null>(10);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: "",
    imageUrl: "",
    productUrl: "",
    sizes: "",
  });
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [useLink, setUseLink] = useState(false);
  const [busy, setBusy] = useState(false);
  // Products can be added and changed at any time, during the pilot and after.
  const live = atOrAfter(me.step, "products_approved");

  const load = async () => {
    const r = await api<{ products: Product[]; maxProducts: number | null }>(
      "/products",
    );
    setList(r.products);
    setMax(r.maxProducts);
    setChosen(new Set(r.products.filter((p) => p.selected).map((p) => p.id)));
  };
  useEffect(() => void load(), []);

  if (!list) return <p className="muted">Loading…</p>;
  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else if (max === null || next.size < max) next.add(id);
    else {
      setMsg(`You've chosen ${max}, the most your pilot includes. Untick one to choose this one instead.`);
      return;
    }
    setChosen(next);
  };

  return (
    <>
      <h1>
        Your products <span className="soft">for try-on</span>
      </h1>
      {msg && (
        <p className="note" role="status">
          {msg}
        </p>
      )}
      {!me.readonly && (
        <BulkAdd
          upload={(fd) => api("/products/upload", { form: fd })}
          sizes={me.account.category !== "home"}
          onDone={async () => {
            await load();
            await refresh();
          }}
        />
      )}
      <div className="card">
        <h2>Add one product</h2>
        <p className="small muted">
          For Instagram and WhatsApp shops, or products we couldn't read. Upload
          a clear photo of the product on a plain background, straight from your
          phone or computer.
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!useLink && !photo) {
              setMsg("Choose a photo of the product first.");
              return;
            }
            setBusy(true);
            try {
              if (useLink) {
                await api("/products", {
                  body: {
                    title: form.title,
                    imageUrl: form.imageUrl,
                    productUrl: form.productUrl || undefined,
                  },
                });
              } else {
                const fd = new FormData();
                fd.set("title", form.title);
                if (form.productUrl) fd.set("productUrl", form.productUrl);
                const blob = await prepareProductPhoto(photo!);
                fd.set("photo", blob, blob === photo ? photo!.name : photo!.name.replace(/\.[a-z0-9]+$/i, "") + ".jpg");
                await api("/products/upload", { form: fd });
              }
              setForm({ title: "", imageUrl: "", productUrl: "", sizes: "" });
              setPhoto(null);
              setPreview(null);
              setMsg(
                live
                  ? "Added. It's being tested now; approve it under Approve in about a minute to put it live."
                  : me.account.category === "home"
                    ? "Added. We'll test it in our test rooms now."
                    : "Added. We'll test it on our models now.",
              );
              await load();
              await refresh();
            } catch (err) {
              const m = err instanceof Error ? err.message : "";
              setMsg(
                m === "limit_reached"
                  ? `You can have up to ${max ?? "unlimited"} products right now.`
                  : m === "too_large"
                    ? "That photo is too big. Please use one under 10 MB."
                    : m === "not_an_image"
                      ? "That file isn't a photo we can read. Please use a JPG, PNG or WEBP."
                      : "Please check the fields and try again.",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <label htmlFor="t">Product name</label>
          <input
            id="t"
            name="title"
            autoComplete="off"
            placeholder="e.g. Linen abaya, olive…"
            required
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
          {useLink ? (
            <>
              <label htmlFor="i">Photo link (https://…)</label>
              <input
                id="i"
                name="imageUrl"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                placeholder="https://…"
                required
                value={form.imageUrl}
                onChange={(e) => setForm({ ...form, imageUrl: e.target.value })}
              />
            </>
          ) : (
            <>
              <label htmlFor="ph">Product photo (JPG, PNG or WEBP)</label>
              <input
                id="ph"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setPhoto(f);
                  if (preview) URL.revokeObjectURL(preview);
                  setPreview(f ? URL.createObjectURL(f) : null);
                }}
              />
              {preview && (
                <img
                  src={preview}
                  alt="Selected product photo"
                  style={{
                    marginTop: 8,
                    width: 160,
                    aspectRatio: "4/5",
                    objectFit: "cover",
                    borderRadius: 12,
                    border: "1px solid var(--sand)",
                  }}
                />
              )}
            </>
          )}
          <p className="small" style={{ margin: "6px 0 0" }}>
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                setUseLink(!useLink);
              }}
            >
              {useLink
                ? "Upload a photo instead"
                : "My photo is already online: paste a link instead"}
            </a>
          </p>
          {me.account.category !== "home" && (
            <>
              <label htmlFor="sz">Sizes you sell (optional)</label>
              <input
                id="sz"
                name="sizes"
                autoComplete="off"
                placeholder="e.g. S, M, L, XL"
                value={form.sizes}
                onChange={(e) => setForm({ ...form, sizes: e.target.value })}
              />
              <p className="small muted" style={{ margin: "4px 0 0" }}>
                For clothing in two or more sizes, shoppers can tap "Find my
                size". Add your size chart below so the answer uses your
                measurements.
              </p>
            </>
          )}
          <label htmlFor="u">Where people buy it (optional)</label>
          <input
            id="u"
            name="productUrl"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            placeholder="Your product page or Instagram post…"
            value={form.productUrl}
            onChange={(e) => setForm({ ...form, productUrl: e.target.value })}
          />
          <p>
            <button className="btn" type="submit" disabled={busy}>
              {busy ? "Adding…" : "Add product"}
            </button>
          </p>
        </form>
        <h2>Or upload a CSV</h2>
        <p className="small muted">
          Columns: name, photo link, product link, description.
        </p>
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label="Upload CSV"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const r = await api<{ added: number; skipped: number }>(
              "/products/csv",
              { raw: await f.text() },
            );
            setMsg(
              `Added ${r.added} products${r.skipped ? `, skipped ${r.skipped} rows we couldn't read` : ""}.`,
            );
            await load();
            await refresh();
          }}
        />
      </div>
      {me.account.category !== "home" && <MainSizeChart />}
      {list.length > 0 && (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2>
              Chosen {chosen.size}
              {max !== null ? ` of ${max}` : ""}
            </h2>
            <button
              className="btn"
              onClick={async () => {
                try {
                  await api("/products/select", { body: { ids: [...chosen] } });
                } catch (e) {
                  if (e instanceof Error && e.message === "too_many") {
                    setMsg(`Your plan includes up to ${max} products, including ones already tested. Untick some, then save again. Nothing was changed.`);
                    return;
                  }
                  throw e;
                }
                setMsg(
                  live
                    ? "Saved. New products are being tested now; approve them under Approve in about a minute."
                    : me.account.category === "home"
                      ? "Saved. We'll test any new products in our test rooms now."
                      : "Saved. We'll test any new products on our models now.",
                );
                await load();
                await refresh();
              }}
            >
              Save my choice
            </button>
          </div>
          <p className="small muted">
            {max !== null
              ? `We have ${list.length} of your products. Your ${me.account.plan === "pilot" ? "pilot" : "plan"} includes up to ${max} for try-on: we picked the ones with the most photos first. Swap them any time; new ones are tested, then you approve them.`
              : "We picked the products with the most photos first. Swap or add products any time; new ones are tested, then you approve them."}
          </p>
          <div className="grid product-grid">
            {list.map((p) => (
              <div key={p.id} className="card product-card" style={{ margin: 0 }}>
                <label htmlFor={`pick-${p.id}`} style={{ margin: 0, cursor: "pointer", display: "block" }}>
                  {p.image && (
                    <img
                      src={p.image}
                      alt=""
                      style={{ width: "100%", aspectRatio: "4/5", objectFit: "cover", borderRadius: 12 }}
                      referrerPolicy="no-referrer"
                    />
                  )}
                </label>
                <div className="row pick-row" style={{ marginTop: 8 }}>
                  <input
                    id={`pick-${p.id}`}
                    type="checkbox"
                    aria-label={`Choose ${p.title}`}
                    style={{ width: 20, minHeight: 20 }}
                    checked={chosen.has(p.id)}
                    disabled={p.tested && p.selected}
                    onChange={() => toggle(p.id)}
                  />
                  <ProductName id={p.id} title={p.title} as="span" onSaved={load} />
                </div>
                {me.account.category === "home" && <ProductSize id={p.id} size={p.size} byBrand={p.sizeByBrand} onSaved={load} />}
                {me.account.category !== "home" && p.kind === "clothing" && p.sizes.length >= 2 && <ProductChart id={p.id} chart={p.chart} from={p.chartFrom} onSaved={load} />}
                <button
                  type="button"
                  className="linkish small"
                  style={{ marginTop: 8 }}
                  onClick={async () => {
                    const ok = confirm(
                      p.manual
                        ? `Delete "${p.title}"? It's removed from Garrab, with its photo and test pictures. You can add it again later.`
                        : `Remove "${p.title}" from Garrab? It stays on your website; it just won't have try-on.`,
                    );
                    if (!ok) return;
                    await api(`/products/${p.id}/delete`, { body: {} });
                    setMsg(p.manual ? `"${p.title}" was deleted.` : `"${p.title}" was removed from try-on.`);
                    await load();
                    await refresh();
                  }}
                >
                  {p.manual ? "Delete product" : "Remove from try-on"}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
