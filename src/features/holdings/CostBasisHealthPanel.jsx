// CostBasisHealthPanel.jsx — portfolio-level "how complete is my cost basis?" card on the Holdings tab.
// Hidden when everything is exact. One-tap actions: set a cost per holding, or open the import hub.

import { useState } from "react";
import { costBasisHealth } from "../../lib/costBasisHealth.js";

const COLORS = { exact: "#4caf9a", approx: "#c9a84c", unknown: "#e07c5a" };

export default function CostBasisHealthPanel({ holdings, valueOf, onSetCost, onImport, onCorpActions, demoMode }) {
  const [open, setOpen] = useState(false);
  if (demoMode) return null;
  const h = costBasisHealth(holdings, valueOf);
  if (!h.total || h.items.length === 0) return null;

  const bar = ["exact", "approx", "unknown"].map((k) => [k, h[`${k}Pct`]]);
  return (
    <div style={{ background: "var(--bg-muted)", border: "1px solid var(--border)", borderRadius: 8, padding: ".6rem .85rem", marginBottom: ".65rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: ".6rem", flexWrap: "wrap" }}>
        <div style={{ fontSize: ".78rem", fontWeight: 600, color: "var(--text)" }}>
          Cost basis: <span style={{ color: COLORS.exact }}>{h.exactPct.toFixed(0)}% verified</span>
          {h.approxPct > 0 && <> · <span style={{ color: COLORS.approx }}>{h.approxPct.toFixed(0)}% approximate</span></>}
          {h.unknownPct > 0 && <> · <span style={{ color: COLORS.unknown }}>{h.unknownPct.toFixed(0)}% unknown</span></>}
        </div>
        <div style={{ flex: 1 }} />
        <button className="btnc" onClick={() => onImport?.()}>Import tradebook / holdings</button>
        <button className="btnc" onClick={() => onCorpActions?.()} title="Record a split or bonus issue so old trades match today's units">Splits &amp; bonus</button>
        <button className="btnc" onClick={() => setOpen((o) => !o)}>{open ? "Hide" : `Review ${h.items.length}`}</button>
      </div>
      <div style={{ display: "flex", height: 6, borderRadius: 3, overflow: "hidden", margin: ".45rem 0 .1rem", background: "var(--border)" }} aria-label="Cost basis coverage by value">
        {bar.map(([k, p]) => p > 0 && <div key={k} style={{ width: `${p}%`, background: COLORS[k] }} />)}
      </div>
      <div style={{ fontSize: ".64rem", color: "var(--text-muted)" }}>By current value, Indian holdings. Verified = every open unit is backed by a real trade or statement price.</div>

      {open && (
        <div style={{ marginTop: ".5rem", maxHeight: 220, overflow: "auto" }}>
          {h.items.map((it) => (
            <div key={it.id} style={{ display: "flex", alignItems: "center", gap: ".5rem", padding: ".3rem 0", borderTop: "1px solid var(--border)", fontSize: ".72rem" }}>
              <span style={{ width: 8, height: 8, borderRadius: 4, background: COLORS[it.state], flex: "none" }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ color: "var(--text)", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.name}</div>
                <div style={{ color: "var(--text-muted)", fontSize: ".64rem" }}>{it.reason}</div>
              </div>
              {it.type !== "MF" && <button className="btnc" onClick={() => onSetCost?.(it.holding)}>{it.state === "unknown" ? "Set cost" : "Edit"}</button>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
