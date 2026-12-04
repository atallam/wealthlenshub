// CorporateActionsModal.jsx — splits & bonus issues (migration 0037).
// Why: a tradebook records quantities as traded (10 shares in 2020 stay "10" after a 1:1 bonus) while the
// depository shows today's units. A confirmed action re-expresses older trades in today's units, at read time.
//   Split → older trades: units × factor, price ÷ factor (cost & holding period unchanged).
//   Bonus → a zero-cost lot on the ex-date (new holding period for tax).
// "Check for splits & bonuses" fetches events from a market-data source as SUGGESTIONS only; a bonus looks
// like a split there, so you choose which it was before anything is applied.

import { useEffect, useState } from "react";
import { Overlay, FG, MA } from "../../components/shared/Overlay.jsx";

const fmtRatio = (a) => `${Number(a.ratio_num)}-for-${Number(a.ratio_den)}`;

export default function CorporateActionsModal({ holdings = [], api, onClose, onChanged }) {
  const equity = holdings.filter((h) => h.type === "IN_STOCK" || h.type === "IN_ETF");
  const [actions, setActions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [f, setF] = useState({ holding_id: "", kind: "BONUS", ex_date: "", a: "1", b: "1" });   // bonus: a new for every b held · split: each a becomes b

  const load = async () => { try { setActions(await api("/api/corporate-actions")); } catch (e) { setError(e.message); } };
  useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const changed = async () => { await load(); await onChanged?.(); };
  const run = async (fn) => { setBusy(true); setError(""); setNote(""); try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); } };

  const fetchSuggestions = () => run(async () => {
    const r = await api("/api/corporate-actions/fetch", { method: "POST", body: JSON.stringify({}) });
    setNote(r.added ? `Found ${r.added} possible split/bonus event${r.added === 1 ? "" : "s"} — review them below.` : `No new events found${r.checked?.unresolved ? ` (${r.checked.unresolved} stock${r.checked.unresolved === 1 ? "" : "s"} couldn't be looked up)` : ""}.`);
    await load();
  });

  const add = () => run(async () => {
    const h = equity.find((x) => x.id === f.holding_id);
    if (!h) throw new Error("Choose the stock.");
    const a = Number(f.a), b = Number(f.b);
    if (!(a > 0) || !(b > 0)) throw new Error("Enter the ratio.");
    const body = f.kind === "BONUS" ? { ratio_num: a + b, ratio_den: b } : { ratio_num: b, ratio_den: a };
    await api("/api/corporate-actions", { method: "POST", body: JSON.stringify({ ...body, kind: f.kind, ex_date: f.ex_date, isin: h.isin || (/^IN[EF]/.test(h.ticker || "") ? h.ticker : ""), symbol: h.isin ? "" : h.ticker }) });
    setF({ ...f, ex_date: "" });
    await changed();
  });

  const decide = (a, status, kind) => run(async () => {
    await api(`/api/corporate-actions/${a.id}`, { method: "PATCH", body: JSON.stringify({ status, ...(kind ? { kind } : {}) }) });
    await changed();
  });
  const remove = (a) => run(async () => { await api(`/api/corporate-actions/${a.id}`, { method: "DELETE" }); await changed(); });

  const suggested = actions.filter((a) => a.status === "suggested");
  const applied = actions.filter((a) => a.status === "confirmed");
  const nameOf = (a) => equity.find((h) => (a.isin && (h.isin === a.isin || h.ticker === a.isin)) || (a.symbol && (h.ticker || "").toUpperCase().startsWith(a.symbol)))?.name || a.isin || a.symbol;

  return (
    <Overlay onClose={onClose} wide label="Splits and bonus issues">
      <div className="modtitle">Splits &amp; bonus issues</div>
      <div style={{ fontSize: ".74rem", color: "var(--text-muted)", lineHeight: 1.5, marginBottom: ".7rem" }}>
        If a stock had a split or bonus, your tradebook's old quantities won't match your depository units. Record it here and older trades are
        re-expressed in today's units — nothing in your ledger is rewritten, and removing an action undoes it.
      </div>
      <div style={{ marginBottom: ".7rem" }}>
        <button className="btnc" onClick={fetchSuggestions} disabled={busy}>{busy ? "Checking…" : "Check for splits & bonuses"}</button>
        {note && <span style={{ fontSize: ".72rem", color: "var(--text-muted)", marginLeft: ".6rem" }}>{note}</span>}
      </div>

      {suggested.length > 0 && (
        <div style={{ marginBottom: ".8rem" }}>
          <div style={{ fontSize: ".72rem", fontWeight: 700, color: "#c9a84c", marginBottom: ".3rem" }}>Suggested — not applied yet</div>
          {suggested.map((a) => (
            <div key={a.id} style={{ display: "flex", alignItems: "center", gap: ".5rem", flexWrap: "wrap", padding: ".35rem 0", borderTop: "1px solid var(--border)", fontSize: ".72rem" }}>
              <div style={{ flex: 1, minWidth: 180 }}>
                <div style={{ color: "var(--text)", fontWeight: 600 }}>{nameOf(a)}</div>
                <div style={{ color: "var(--text-muted)", fontSize: ".64rem" }}>{a.ex_date} · {fmtRatio(a)} — was it a split or a bonus?</div>
              </div>
              <button className="btnc" disabled={busy} onClick={() => decide(a, "confirmed", "SPLIT")}>It was a split</button>
              <button className="btnc" disabled={busy} onClick={() => decide(a, "confirmed", "BONUS")}>It was a bonus</button>
              <button className="btnc" disabled={busy} onClick={() => decide(a, "ignored")}>Ignore</button>
            </div>
          ))}
        </div>
      )}

      <div style={{ fontSize: ".72rem", fontWeight: 700, color: "var(--text)", marginBottom: ".3rem" }}>Applied</div>
      {applied.length === 0 && <div style={{ fontSize: ".72rem", color: "var(--text-muted)", marginBottom: ".6rem" }}>None yet.</div>}
      {applied.map((a) => (
        <div key={a.id} style={{ display: "flex", alignItems: "center", gap: ".5rem", padding: ".3rem 0", borderTop: "1px solid var(--border)", fontSize: ".72rem" }}>
          <div style={{ flex: 1 }}>
            <span style={{ color: "var(--text)", fontWeight: 600 }}>{nameOf(a)}</span>
            <span style={{ color: "var(--text-muted)" }}> · {a.kind === "BONUS" ? "Bonus" : "Split"} {fmtRatio(a)} · ex {a.ex_date}</span>
          </div>
          <button className="btnc" disabled={busy} onClick={() => remove(a)}>Remove</button>
        </div>
      ))}

      <div style={{ fontSize: ".72rem", fontWeight: 700, color: "var(--text)", margin: ".8rem 0 .3rem" }}>Add one yourself</div>
      <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1fr", gap: ".45rem .7rem" }}>
        <FG label="Stock">
          <select className="fi fs" value={f.holding_id} onChange={(e) => setF({ ...f, holding_id: e.target.value })}>
            <option value="">Choose…</option>
            {equity.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
        </FG>
        <FG label="Type">
          <select className="fi fs" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            <option value="BONUS">Bonus issue</option>
            <option value="SPLIT">Split / consolidation</option>
          </select>
        </FG>
        <FG label="Ex-date">
          <input type="date" className="fi" value={f.ex_date} onChange={(e) => setF({ ...f, ex_date: e.target.value })} />
        </FG>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: ".4rem", fontSize: ".74rem", color: "var(--text)", margin: ".2rem 0 .4rem", flexWrap: "wrap" }}>
        {f.kind === "BONUS" ? <>You received</> : <>Every</>}
        <input type="number" min="0" step="any" className="fi" style={{ width: 70 }} value={f.a} onChange={(e) => setF({ ...f, a: e.target.value })} />
        {f.kind === "BONUS" ? <>new share(s) for every</> : <>share(s) became</>}
        <input type="number" min="0" step="any" className="fi" style={{ width: 70 }} value={f.b} onChange={(e) => setF({ ...f, b: e.target.value })} />
        {f.kind === "BONUS" ? <>held (e.g. 1 for 1)</> : <>(e.g. 1 became 5; 10 became 1 for a consolidation)</>}
      </div>

      {error && <div style={{ color: "#e07c5a", fontSize: ".74rem", margin: ".4rem 0" }}>{error}</div>}
      <MA>
        <button className="btnc" onClick={onClose}>Close</button>
        <button className="btns" onClick={add} disabled={busy || !f.holding_id || !f.ex_date}>Add action</button>
      </MA>
    </Overlay>
  );
}
