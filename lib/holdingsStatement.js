/**
 * lib/holdingsStatement.js — broker HOLDINGS statement (qty + average buy price) → cost basis.
 *
 * The fastest way to give demat stocks a cost: every broker offers a holdings file with
 * the average price you paid. It has no per-trade dates, so each holding gets ONE
 * approximate lot (source_type BROKER_AVG) whose purchase date is a placeholder. The lot
 * engine flags it "approx" and tax treats its holding period as UNKNOWN (never STCG/LTCG).
 * A real tradebook import later replaces it (lib/tradebook.js treats BROKER_AVG as a placeholder).
 *
 * Pure (no DB): parseHoldingsStatement() → planHoldingsStatementImport().
 */
import Papa from "papaparse";
import { buildLots } from "./lots.js";
import { cleanSymbol, matchHoldings } from "./tradebook.js";
import { applyCorporateActions } from "./corporateActions.js";

const EPS = 1e-6;

const ALIASES = {
  isin:     ["isin", "isin code", "isin no", "isin number"],
  symbol:   ["symbol", "trading symbol", "scrip symbol", "stock symbol", "ticker", "instrument", "scrip", "scrip name", "scheme name", "fund name", "scheme", "stock name", "security name", "company name", "name"],
  qty:      ["quantity", "qty", "quantity available", "qty available", "net qty", "net quantity", "total qty", "total quantity", "holding qty", "holding quantity", "shares", "units", "free qty"],
  avg:      ["avg cost", "average cost", "avg price", "average price", "average buy price", "avg buy price", "buy avg", "buy average", "avg buy", "average cost price", "avg cost price", "purchase price", "buy price", "cost price", "average price per share", "avg buy rate", "avg nav", "average nav", "avg purchase nav", "average purchase nav", "purchase nav", "avg nav per unit"],
  invested: ["invested", "invested value", "buy value", "total cost", "cost value", "investment", "invested amount", "purchase value", "total invested"],
};

const norm = (s) => String(s ?? "").toLowerCase().replace(/[_/\\-]+/g, " ").replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
const num = (v) => { const n = parseFloat(String(v ?? "").replace(/[₹$,\s]/g, "")); return Number.isFinite(n) ? n : 0; };

function mapColumns(headerRow) {
  const h = headerRow.map(norm);
  const col = {};
  for (const [field, aliases] of Object.entries(ALIASES)) {
    for (const a of aliases) {
      const i = h.indexOf(a);
      if (i >= 0 && !Object.values(col).includes(i)) { col[field] = i; break; }
    }
  }
  return col;
}

function findHeaderRow(rows) {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const c = mapColumns(rows[i] || []);
    if ((c.symbol !== undefined || c.isin !== undefined) && c.qty !== undefined && (c.avg !== undefined || c.invested !== undefined)) return { idx: i, col: c };
  }
  return null;
}

/**
 * @param {string} csvText
 * @returns {{ rows:Array<{symbol,rawSymbol,isin,qty,avg}>, warnings:string[], skipped:number }}
 */
export function parseHoldingsStatement(csvText) {
  const data = Papa.parse(String(csvText || "").trim(), { header: false, skipEmptyLines: true }).data;
  const hdr = findHeaderRow(data);
  if (!hdr) {
    return { rows: [], skipped: 0, warnings: ["Couldn't find a holdings table. Expected columns like Symbol (or ISIN), Quantity and Average price."] };
  }
  const { idx, col } = hdr;
  const warnings = [];
  let skipped = 0;
  const merged = new Map();   // one row per instrument (brokers may split by pledged / T+1 buckets)

  for (const r of data.slice(idx + 1)) {
    const rawSymbol = String(r[col.symbol ?? col.isin] ?? "").trim();
    const isin = col.isin !== undefined ? String(r[col.isin] ?? "").trim().toUpperCase() : "";
    if ((!rawSymbol && !isin) || /^total/i.test(rawSymbol)) continue;
    const qty = Math.abs(num(r[col.qty]));
    let avg = col.avg !== undefined ? num(r[col.avg]) : 0;
    if (!(avg > 0) && col.invested !== undefined && qty > 0) avg = Math.abs(num(r[col.invested])) / qty;
    if (!(qty > 0) || !(avg > 0)) { warnings.push(`Skipped ${rawSymbol || isin}: missing quantity or average price`); skipped++; continue; }

    const symbol = cleanSymbol(rawSymbol);
    const key = isin || symbol;
    const cur = merged.get(key) || { symbol, rawSymbol, isin, qty: 0, cost: 0 };
    cur.qty += qty; cur.cost += qty * avg;
    merged.set(key, cur);
  }
  const rows = [...merged.values()].map((m) => ({ symbol: m.symbol, rawSymbol: m.rawSymbol, isin: m.isin, qty: m.qty, avg: m.cost / m.qty }));
  return { rows, warnings, skipped };
}

export const brokerAvgKey = (holdingId) => `BROKER_AVG|${holdingId}`;

/**
 * Plan the import without touching the DB.
 *
 * @param {object} p
 * @param {Array}  p.rows          parseHoldingsStatement().rows
 * @param {Array}  p.holdings      {id,name,type,ticker,isin,scheme_code,units,member_id,source_date,start_date,created_at}
 * @param {Array}  p.existingTxns  ledger rows of those holdings
 * @param {string} [p.memberId]
 * @param {object} [p.resolutions] { instrumentKey: holdingId } — stocks the user matched by hand
 * @param {string} [p.today]       ISO date (injectable for tests)
 * @returns {{ symbols:Array, inserts:Array, updates:Array, totals:object }}
 */
export function planHoldingsStatementImport({ rows, holdings, existingTxns, memberId = null, resolutions = {}, actionsByHolding = {}, today = new Date().toISOString().slice(0, 10) }) {
  const pool = memberId ? holdings.filter((h) => h.member_id === memberId) : holdings;
  const byHolding = new Map();
  for (const t of existingTxns || []) {
    if (!byHolding.has(t.holding_id)) byHolding.set(t.holding_id, []);
    byHolding.get(t.holding_id).push(t);
  }
  const asLedger = (rs) => rs.map((t) => ({ txn_type: t.txn_type, units: t.units, price: t.price, txn_date: t.txn_date, source_type: t.source_type, external_key: t.external_key }));

  const symbols = [], inserts = [], updates = [];
  const totals = { orders: rows.length, new_orders: 0, duplicate_orders: 0, unmatched_orders: 0, ambiguous_orders: 0 };

  for (const row of rows) {
    const rowKey = row.isin || row.symbol;
    const base = { key: rowKey, symbol: row.symbol, isin: row.isin, orders: 1, ledger_units: row.qty, avg_price: row.avg };
    const forced = resolutions[rowKey];
    const cands = forced ? holdings.filter((h) => h.id === forced) : matchHoldings({ isin: row.isin, symbol: row.symbol }, pool);
    if (cands.length === 0) { totals.unmatched_orders++; symbols.push({ ...base, status: "unmatched", holding: null }); continue; }
    if (cands.length > 1) {
      totals.ambiguous_orders++;
      symbols.push({ ...base, status: "ambiguous", holding: null, candidates: cands.map((h) => ({ id: h.id, member_id: h.member_id, name: h.name })) });
      continue;
    }

    const h = cands[0];
    const key = brokerAvgKey(h.id);
    const existing = byHolding.get(h.id) || [];
    const own = existing.find((t) => t.external_key === key);
    const asOf = h.source_date ? String(h.source_date).slice(0, 10) : null;
    const others = existing.filter((t) => t.external_key !== key && (!asOf || t.txn_date <= asOf));
    const acts = actionsByHolding[h.id] || [];
    const covered = buildLots(asLedger(acts.length ? applyCorporateActions(others, acts) : others)).netUnits;
    const held = Number(h.units) || 0;
    const tol = Math.max(0.001, Math.abs(held) * 0.0005);
    const toPrice = +(held - covered).toFixed(6);
    const holding = { id: h.id, name: h.name, member_id: h.member_id, units: held };
    const qtyMismatch = Math.abs(row.qty - held) > tol;

    if (toPrice <= tol) {                       // real trades / a typed-in cost already explain every unit
      totals.duplicate_orders++;
      symbols.push({ ...base, status: "ready", holding, new_orders: 0, reconcile: "covered", gap_units: 0 });
      continue;
    }

    const txn_date = h.start_date || String(h.created_at || "").slice(0, 10) || today;
    const payload = { holding_id: h.id, txn_type: "BUY", units: toPrice, price: row.avg, txn_date, external_key: key };
    const same = own && Math.abs(Number(own.units) - toPrice) < EPS && Math.abs(Number(own.price) - row.avg) < 1e-4;
    if (same) {
      totals.duplicate_orders++;
      symbols.push({ ...base, status: "ready", holding, new_orders: 0, reconcile: "unchanged", gap_units: 0 });
      continue;
    }
    if (own) updates.push({ ...payload, id: own.id }); else inserts.push(payload);
    totals.new_orders++;
    symbols.push({
      ...base, status: "ready", holding, new_orders: 1,
      reconcile: qtyMismatch ? "qty_mismatch" : "priced", gap_units: 0,
      priced_units: toPrice, file_qty: row.qty, updates_existing: !!own,
    });
  }
  return { symbols, inserts, updates, totals };
}
