// costBasisHealth.js — how much of the Indian portfolio has a trustworthy cost basis?
// Pure: works on the holdings the app already loaded (each carries `cost_basis`
// "exact" | "approx" | "unknown" from lib/holdings-utils.js). No extra API call.

export const HEALTH_TYPES = new Set(["IN_STOCK", "IN_ETF", "IN_BOND", "MF"]);

const REASONS = {
  BROKER_AVG: "Broker average cost · purchase date unknown",
  OPENING: "Cost you typed in",
  INFERRED: "Inferred from statement changes",
};

function approxReason(h) {
  for (const t of h.transactions || []) {
    const r = REASONS[String(t.source_type || "").toUpperCase()];
    if (r) return r;
  }
  return "Estimated cost";
}

/**
 * @param {Array}    holdings  enriched holdings (visible / filtered set)
 * @param {Function} valueOf   holding → current value in INR
 * @returns {{ total:number, exact:number, approx:number, unknown:number,
 *            exactPct:number, approxPct:number, unknownPct:number,
 *            counts:{exact:number,approx:number,unknown:number}, items:Array }}
 */
export function costBasisHealth(holdings, valueOf = (h) => Number(h.current_value) || 0) {
  const scope = (holdings || []).filter((h) => HEALTH_TYPES.has(h.type) && h.cost_basis && (Number(h.units) || 0) > 0);
  const out = { total: 0, exact: 0, approx: 0, unknown: 0, counts: { exact: 0, approx: 0, unknown: 0 }, items: [] };
  for (const h of scope) {
    const v = Math.max(0, Number(valueOf(h)) || 0);
    const state = h.cost_basis === "exact" || h.cost_basis === "approx" ? h.cost_basis : "unknown";
    out.total += v; out[state] += v; out.counts[state]++;
    if (state !== "exact") out.items.push({ id: h.id, name: h.name, type: h.type, state, value: v, reason: state === "approx" ? approxReason(h) : "No purchase cost on file", holding: h });
  }
  const pct = (x) => (out.total > 0 ? (x / out.total) * 100 : 0);
  out.exactPct = pct(out.exact); out.approxPct = pct(out.approx); out.unknownPct = pct(out.unknown);
  out.items.sort((a, b) => (a.state === b.state ? b.value - a.value : a.state === "unknown" ? -1 : 1));
  return out;
}
