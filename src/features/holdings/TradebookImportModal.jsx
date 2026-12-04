// TradebookImportModal.jsx — import a broker tradebook (CSV / XLSX) to give demat
// stocks their real purchase lots. Two steps, nothing is written until the second:
//   1. Preview  → POST /api/tradebook/preview : parsed + matched + reconciled vs CAS units
//   2. Import   → POST /api/tradebook/commit  : idempotent, safe to re-run on overlapping months

import { useRef, useState } from "react";
import { Overlay, MA } from "../../components/shared/Overlay.jsx";

const STATUS = {
  explained:  { label: "Fully explained", color: "#4caf9a", tip: "Tradebook units match the units on your depository statement." },
  gap:        { label: "Partly covered",  color: "#c9a84c", tip: "Some held units aren't in this tradebook — import an older tradebook, or use Set cost for the rest." },
  incomplete: { label: "Older buys missing", color: "#e07c5a", tip: "This file sells shares whose purchase isn't in the ledger — import the earlier tradebook first." },
  over:       { label: "More than held",  color: "#e07c5a", tip: "Tradebook shows more units than your statement — check the date range or a missing sale." },
  // holdings-statement (average cost) mode
  priced:       { label: "Average cost set",  color: "#4caf9a", tip: "One approximate lot was added at your broker's average price. Purchase date is unknown, so tax won't class it short/long term until you import a tradebook." },
  covered:      { label: "Already has cost",  color: "var(--text-muted)", tip: "Real trades or a cost you entered already explain every unit — left untouched." },
  unchanged:    { label: "No change",         color: "var(--text-muted)", tip: "This average cost was already imported." },
  qty_mismatch: { label: "Average cost set · quantity differs", color: "#c9a84c", tip: "The file's quantity differs from your depository statement (e.g. unsettled or pledged shares). The units on your depository statement were priced." },
};

const MODES = {
  tradebook: { api: "/api/tradebook", title: "Import broker tradebook", fileLabel: "Tradebook",
    blurb: <>Your depository statement shows <b>what you hold</b> but not <b>what you paid</b>. A tradebook has the date and price of every trade, so each stock gets exact purchase lots. Works with Zerodha, Groww, Upstox, Angel One, ICICI Direct and most other brokers — download the <b>Tradebook</b> (not Holdings) as CSV or Excel.</> },
  statement: { api: "/api/holdings-statement", title: "Import broker holdings (average cost)", fileLabel: "In file",
    blurb: <>Quickest way to get a cost: your broker's <b>Holdings</b> statement has the <b>average price</b> you paid. Each stock gets one <b>approximate</b> lot. It has no purchase dates, so tax treats the holding period as <b>unknown</b>. Import a tradebook later to replace it with exact lots.</> },
};

export default function TradebookImportModal({ members = [], api, onClose, onDone, initialKind = "tradebook" }) {
  const inputRef = useRef(null);
  const [file, setFile]       = useState(null);
  const [memberId, setMember] = useState("");
  const [kind, setKind]       = useState(initialKind);   // tradebook | statement
  const mode = MODES[kind];
  const [step, setStep]       = useState("upload");   // upload | map | review | done
  const [busy, setBusy]       = useState(false);
  const [error, setError]     = useState("");
  const [data, setData]       = useState(null);
  const [map, setMap]         = useState(null);         // { headers, mapping, fields, source, errors } when the layout isn't recognised
  const [remember, setRemember] = useState(true);
  const [resolutions, setResolutions] = useState({});   // { instrumentKey: holdingId } — stocks matched by hand

  const form = (f, extra = {}) => {
    const fd = new FormData();
    fd.append("file", f);
    if (memberId) fd.append("member_id", memberId);
    const m = extra.mapping !== undefined ? extra.mapping : map?.confirmed;
    if (m) { fd.append("mapping", JSON.stringify(m)); if (remember) fd.append("save_template", "1"); }
    const r = extra.resolutions ?? resolutions;
    if (r && Object.keys(r).length) fd.append("resolutions", JSON.stringify(r));
    return fd;
  };

  // The server answers 422 when it can't recognise the columns: ask it to suggest a mapping and let the user confirm.
  async function startMapping(f) {
    const fd = new FormData();
    fd.append("file", f); fd.append("kind", kind);
    const sug = await api("/api/import-mapping/suggest", { method: "POST", body: fd });
    setMap({ ...sug, confirmed: null, draft: { ...sug.mapping } });
    setStep("map");
  }

  async function runPreview(f = file, extra = {}) {
    if (!f) return;
    setBusy(true); setError("");
    try {
      setData(await api(`${mode.api}/preview`, { method: "POST", body: form(f, extra) }));
      setStep("review");
    } catch (e) {
      if (/HTTP 422/.test(e.message) && /recognise this file/i.test(e.message) && !map?.confirmed) {
        try { await startMapping(f); } catch (e2) { setError(e2.message); }
      } else setError(e.message);
    }
    finally { setBusy(false); }
  }

  async function confirmMapping() {
    const chosen = Object.fromEntries(Object.entries(map.draft).filter(([, v]) => v));
    setMap((m) => ({ ...m, confirmed: chosen }));
    await runPreview(file, { mapping: chosen });
  }

  async function resolveStock(key, holdingId) {
    const next = { ...resolutions };
    if (holdingId) next[key] = holdingId; else delete next[key];
    setResolutions(next);
    await runPreview(file, { resolutions: next });
  }

  async function runCommit() {
    setBusy(true); setError("");
    try {
      const res = await api(`${mode.api}/commit`, { method: "POST", body: form(file) });
      setData(res); setStep("done");
      await onDone?.();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  const pickFile = (f) => { if (!f) return; setFile(f); setError(""); };
  const s = data?.summary;
  const importable = (s?.new_orders ?? 0) > 0;

  return (
    <Overlay onClose={onClose} wide label="Import broker tradebook">
      <div className="modtitle">
        {step === "done" ? "✓ Import complete" : mode.title}
      </div>

      {step === "upload" && (
        <>
          <div style={{ display: "flex", gap: ".4rem", marginBottom: ".7rem" }}>
            {Object.entries(MODES).map(([k, m]) => (
              <button key={k} className={kind === k ? "btns" : "btnc"} onClick={() => { setKind(k); setFile(null); setError(""); setMap(null); setResolutions({}); }}>{k === "tradebook" ? "Tradebook (exact)" : "Holdings (average cost)"}</button>
            ))}
          </div>
          <div style={{ fontSize: ".75rem", color: "var(--text-muted)", lineHeight: 1.5, marginBottom: ".9rem" }}>
            {mode.blurb}
          </div>

          <div style={{ marginBottom: ".8rem" }}>
            <label className="flbl">Whose account is this?</label>
            <select className="fi fs" value={memberId} onChange={(e) => setMember(e.target.value)}>
              <option value="">All members (ask me if a stock is held by more than one)</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}{m.relation ? ` (${m.relation})` : ""}</option>)}
            </select>
          </div>

          <div
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); pickFile(e.dataTransfer.files?.[0]); }}
            style={{ border: "1px dashed var(--border)", borderRadius: 8, padding: "1.4rem", textAlign: "center", cursor: "pointer", background: "var(--bg-muted)" }}>
            <div style={{ fontSize: ".82rem", color: "var(--text)", fontWeight: 600 }}>{file ? file.name : "Drop your file here or click to browse"}</div>
            <div style={{ fontSize: ".68rem", color: "var(--text-muted)", marginTop: 4 }}>.csv or .xlsx · up to 10 MB</div>
            <input ref={inputRef} type="file" accept=".csv,.xlsx,.txt" style={{ display: "none" }} onChange={(e) => pickFile(e.target.files?.[0])} />
          </div>

          {error && <div style={{ color: "#e07c5a", fontSize: ".74rem", marginTop: ".6rem" }}>{error}</div>}
          <MA>
            <button className="btnc" onClick={onClose}>Cancel</button>
            <button className="btns" disabled={!file || busy} onClick={() => { setMap(null); setResolutions({}); runPreview(file, { mapping: null, resolutions: {} }); }}>{busy ? "Reading…" : "Preview"}</button>
          </MA>
        </>
      )}

      {step === "map" && map && (
        <>
          <div style={{ fontSize: ".75rem", color: "var(--text-muted)", lineHeight: 1.5, marginBottom: ".7rem" }}>
            We didn't recognise this file's columns{map.source === "ai" ? " — here is our best guess" : map.source === "template" ? " — using your saved layout" : ""}.
            Check each field and pick the matching column. {map.source === "ai" && "Only the column names and a few masked sample rows were sent for the suggestion — no amounts, dates or account numbers."}
          </div>
          {map.errors?.length > 0 && <div style={{ fontSize: ".7rem", color: "#c9a84c", marginBottom: ".5rem" }}>{map.errors[0]}</div>}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: ".45rem .8rem" }}>
            {Object.entries(map.fields).map(([f, meta]) => (
              <div key={f}>
                <label className="flbl">{meta.help}{meta.required ? " *" : ""}</label>
                <select className="fi fs" value={map.draft[f] || ""} onChange={(e) => setMap((m) => ({ ...m, draft: { ...m.draft, [f]: e.target.value } }))}>
                  <option value="">— not in file —</option>
                  {map.headers.filter(Boolean).map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </div>
            ))}
          </div>
          <label style={{ display: "flex", gap: ".4rem", alignItems: "center", fontSize: ".72rem", color: "var(--text-muted)", marginTop: ".7rem" }}>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember this layout for next time
          </label>
          {error && <div style={{ color: "#e07c5a", fontSize: ".74rem", marginTop: ".6rem" }}>{error}</div>}
          <MA>
            <button className="btnc" onClick={() => { setStep("upload"); setMap(null); setError(""); }} disabled={busy}>← Back</button>
            <button className="btns" onClick={confirmMapping} disabled={busy}>{busy ? "Reading…" : "Use this mapping"}</button>
          </MA>
        </>
      )}

      {step !== "upload" && data && (
        <>
          <div style={{ fontSize: ".72rem", color: "var(--text-muted)", marginBottom: ".6rem" }}>
            {data.broker} · {data.fills} {kind === "statement" ? "holdings" : "trades"}{data.period ? ` · ${data.period.from} → ${data.period.to}` : ""}
            {data.skipped_rows > 0 && ` · ${data.skipped_rows} non-equity/other rows ignored`}
          </div>

          <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap", marginBottom: ".8rem" }}>
            {[
              [s.new_orders, "new orders to add", "#4caf9a"],
              [s.duplicate_orders, "already imported", "var(--text-muted)"],
              [s.explained, "stocks fully explained", "#4caf9a"],
              [s.gaps + s.incomplete + s.over, "need attention", "#c9a84c"],
              [s.unmatched + s.ambiguous, "not matched", "#e07c5a"],
            ].map(([n, label, color]) => (
              <div key={label} style={{ flex: "1 1 110px", padding: ".45rem .6rem", borderRadius: 6, background: "var(--bg-muted)", border: "1px solid var(--border)" }}>
                <div style={{ fontSize: "1.05rem", fontWeight: 700, color }}>{n}</div>
                <div style={{ fontSize: ".64rem", color: "var(--text-muted)" }}>{label}</div>
              </div>
            ))}
          </div>

          {step === "done" && (
            <div style={{ fontSize: ".78rem", color: "var(--text)", marginBottom: ".7rem" }}>
              Added <b>{data.inserted}</b> {kind === "statement" ? "average-cost lot" : "trade"}{data.inserted === 1 ? "" : "s"}
              {data.retired_estimates > 0 && <> and replaced <b>{data.retired_estimates}</b> estimated cost entr{data.retired_estimates === 1 ? "y" : "ies"} with real trades</>}.
              {data.errors?.length > 0 && <span style={{ color: "#e07c5a" }}> Some rows failed: {data.errors[0]}</span>}
            </div>
          )}

          <div style={{ maxHeight: 280, overflow: "auto", border: "1px solid var(--border)", borderRadius: 6 }}>
            <table style={{ width: "100%", fontSize: ".72rem", borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--text-muted)" }}>
                  <th style={{ padding: ".4rem .5rem" }}>Stock</th>
                  <th style={{ padding: ".4rem .5rem", textAlign: "right" }}>New</th>
                  <th style={{ padding: ".4rem .5rem", textAlign: "right" }}>Held</th>
                  <th style={{ padding: ".4rem .5rem", textAlign: "right" }}>{mode.fileLabel}</th>
                  <th style={{ padding: ".4rem .5rem" }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.symbols.map((r) => {
                  const st = r.status === "ready" ? STATUS[r.reconcile] : null;
                  return (
                    <tr key={r.key || r.isin || r.symbol} style={{ borderTop: "1px solid var(--border)" }}>
                      <td style={{ padding: ".35rem .5rem" }}>
                        <div style={{ color: "var(--text)", fontWeight: 600 }}>{r.holding?.name || r.symbol}</div>
                        <div style={{ color: "var(--text-muted)", fontSize: ".64rem" }}>{r.symbol}</div>
                      </td>
                      <td style={{ padding: ".35rem .5rem", textAlign: "right" }}>{r.status === "ready" ? r.new_orders : "—"}</td>
                      <td style={{ padding: ".35rem .5rem", textAlign: "right" }}>{r.holding ? Number(r.holding.units).toLocaleString("en-IN", { maximumFractionDigits: 4 }) : "—"}</td>
                      <td style={{ padding: ".35rem .5rem", textAlign: "right" }}>{r.status === "ready" ? Number(r.ledger_units).toLocaleString("en-IN", { maximumFractionDigits: 4 }) : "—"}</td>
                      <td style={{ padding: ".35rem .5rem" }}>
                        {st ? (
                          <span title={st.tip} style={{ color: st.color, fontWeight: 600 }}>
                            {st.label}{r.reconcile === "gap" ? ` (${Number(r.gap_units).toLocaleString("en-IN", { maximumFractionDigits: 4 })} left)` : ""}
                            {r.replaces_estimates && <span style={{ color: "var(--text-muted)", fontWeight: 400 }}> · replaces estimate</span>}
                            {r.suggested_factor && <span style={{ color: "#c9a84c", fontWeight: 400 }} title="Depository units are a clean multiple of your trades — probably a split or bonus. Record it under Splits & bonus on the Holdings tab, then import again."> · looks like a ×{r.suggested_factor} split/bonus</span>}
                            {r.after_statement_orders > 0 && <span style={{ color: "var(--text-muted)", fontWeight: 400 }} title={`Statement is dated ${r.as_of}; these trades are newer`}> · {r.after_statement_orders} newer than statement</span>}
                          </span>
                        ) : (
                          <select className="fi fs" disabled={busy || step === "done"} value={resolutions[r.key] || ""}
                            style={{ fontSize: ".68rem", maxWidth: 190, color: r.status === "ambiguous" ? "#c9a84c" : "#e07c5a" }}
                            title={r.status === "ambiguous" ? "Held in more than one account — choose which one these trades belong to" : "No stock matched this symbol or ISIN — choose the holding it belongs to"}
                            onChange={(e) => resolveStock(r.key, e.target.value)}>
                            <option value="">{r.status === "ambiguous" ? "Choose account…" : "Match to holding…"}</option>
                            {(r.status === "ambiguous" ? r.candidates : data.holding_options || []).map((o) => (
                              <option key={o.id} value={o.id}>{o.name}{o.ticker ? ` (${o.ticker})` : ""}</option>
                            ))}
                          </select>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {data.warnings?.length > 0 && (
            <div style={{ fontSize: ".66rem", color: "var(--text-muted)", marginTop: ".5rem" }}>
              {data.warnings.slice(0, 3).join(" · ")}{data.warnings.length > 3 ? ` · +${data.warnings.length - 3} more` : ""}
            </div>
          )}
          {step === "review" && (s.unmatched > 0) && (
            <div style={{ fontSize: ".66rem", color: "var(--text-muted)", marginTop: ".5rem" }}>
              "Not in portfolio" usually means a stock you've fully sold (not tracked) or a symbol the file spells differently.
            </div>
          )}
          {step === "done" && (s.gaps + s.incomplete > 0) && (
            <div style={{ fontSize: ".72rem", color: "#c9a84c", marginTop: ".6rem" }}>
              {s.gaps + s.incomplete} stock{s.gaps + s.incomplete === 1 ? "" : "s"} still need attention: import the broker's older tradebook, or use <b>Set cost</b> on the Holdings tab for the remaining units.
            </div>
          )}

          {error && <div style={{ color: "#e07c5a", fontSize: ".74rem", marginTop: ".6rem" }}>{error}</div>}
          <MA>
            {step === "review" ? (
              <>
                <button className="btnc" onClick={() => { setStep("upload"); setData(null); }} disabled={busy}>← Back</button>
                <button className="btns" onClick={runCommit} disabled={busy || !importable}>
                  {busy ? "Importing…" : importable ? `Import ${s.new_orders} order${s.new_orders === 1 ? "" : "s"}` : "Nothing new to import"}
                </button>
              </>
            ) : (
              <button className="btns" onClick={onClose}>Done</button>
            )}
          </MA>
        </>
      )}
    </Overlay>
  );
}
