/**
 * services/holdingsStatement.service.js — DB side of the broker holdings-statement import.
 *
 * preview(): parse + plan, writes nothing.
 * commit():  inserts / updates one approximate average-cost lot (BROKER_AVG) per holding.
 *            Holdings whose units are already explained by real trades or a typed-in cost are skipped.
 */
import { randomUUID } from "crypto";
import { supabase } from "../lib/db.js";
import { fetchAll } from "../lib/utils.js";
import { normalizeCsv } from "./importMapping.service.js";
import { confirmedActions } from "./corporateActions.service.js";
import { actionsFor } from "../lib/corporateActions.js";
import { parseHoldingsStatement, planHoldingsStatementImport } from "../lib/holdingsStatement.js";

const txnId = () => "t_" + randomUUID().replace(/-/g, "").slice(0, 16);
const EQUITY_TYPES = ["IN_STOCK", "IN_ETF", "MF"];   // MF funds match by ISIN, so a Groww / Coin / Kuvera holdings file works too
const bad = (msg, status = 400) => { const e = new Error(msg); e.status = status; return e; };
const holdingOptions = (hs) => hs.slice(0, 300).map((h) => ({ id: h.id, name: h.name, ticker: h.ticker, member_id: h.member_id }));
const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

async function loadHoldings(userId) {
  let { data, error } = await supabase.from("holdings")
    .select("id, name, type, ticker, isin, scheme_code, units, member_id, holding_status, source_date, start_date, created_at")
    .eq("user_id", userId).in("type", EQUITY_TYPES);
  if (error) {   // isin / holding_status / source_date arrive with migrations 0022 / 0029
    ({ data, error } = await supabase.from("holdings")
      .select("id, name, type, ticker, scheme_code, units, member_id, start_date, created_at")
      .eq("user_id", userId).in("type", EQUITY_TYPES));
  }
  if (error) throw new Error(error.message);
  return (data || []).filter((h) => h.holding_status !== "exited");
}

async function loadLedger(userId, holdingIds) {
  const out = [];
  for (const ids of chunk(holdingIds, 100)) {
    out.push(...await fetchAll(() => supabase.from("transactions")
      .select("id, holding_id, txn_type, units, price, txn_date, source_type, external_key")
      .eq("user_id", userId).in("holding_id", ids)));
  }
  return out;
}

async function prepare(userId, csv, opts = {}) {
  const { memberId = null, mapping = null, saveAsTemplate = false, resolutions = {} } = opts;
  if (!csv || !String(csv).trim()) throw bad("The file is empty");
  const norm = await normalizeCsv(userId, csv, "statement", { mapping, saveAsTemplate });
  csv = norm.csv;
  const parsed = parseHoldingsStatement(csv);
  if (!parsed.rows.length) throw bad(parsed.warnings[0] || "No holdings found in this file");
  const holdings = await loadHoldings(userId);
  const ledger = await loadLedger(userId, holdings.map((h) => h.id));
  const allActions = await confirmedActions(userId);
  const actionsByHolding = allActions.length ? Object.fromEntries(holdings.map((h) => [h.id, actionsFor(h, allActions)]).filter(([, a]) => a.length)) : {};
  const plan = planHoldingsStatementImport({ rows: parsed.rows, holdings, existingTxns: ledger, memberId: memberId || null, resolutions, actionsByHolding });
  return { parsed, plan, meta: {
      mapped_via: norm.via, template_saved: !!norm.saved,
      holding_options: holdingOptions(holdings), kind: "holdings_statement", broker: "Holdings statement", fills: parsed.rows.length, skipped_rows: parsed.skipped, warnings: parsed.warnings.slice(0, 20) } };
}

function summarise(plan) {
  const sym = plan.symbols;
  return {
    ...plan.totals,
    stocks: sym.length,
    explained: sym.filter((s) => ["priced", "covered", "unchanged"].includes(s.reconcile)).length,
    gaps: sym.filter((s) => s.reconcile === "qty_mismatch").length,
    incomplete: 0, over: 0,
    unmatched: sym.filter((s) => s.status === "unmatched").length,
    ambiguous: sym.filter((s) => s.status === "ambiguous").length,
    estimates_replaced: 0,
  };
}

export async function preview(userId, { csv, ...opts }) {
  const { plan, meta } = await prepare(userId, csv, opts);
  return { ok: true, ...meta, summary: summarise(plan), symbols: plan.symbols };
}

export async function commit(userId, { csv, filename, ...opts }) {
  const { plan, meta, parsed } = await prepare(userId, csv, opts);
  const importId = "hs_" + randomUUID().replace(/-/g, "").slice(0, 12);
  const body = (t) => ({
    txn_type: "BUY", units: t.units, price: t.price,
    amount: Math.round(t.units * t.price * 100) / 100,
    txn_date: t.txn_date, source: "holdings_statement", source_type: "BROKER_AVG",
    external_key: t.external_key, import_id: importId,
    description: `Broker average cost${filename ? ` (${filename})` : ""} — purchase date unknown`,
    notes: "Average cost from broker holdings statement · holding period unknown",
  });

  let inserted = 0;
  const errors = [];
  const rows = plan.inserts.map((t) => ({ id: txnId(), holding_id: t.holding_id, user_id: userId, ...body(t) }));
  for (const batch of chunk(rows, 200)) {
    const { error } = await supabase.from("transactions").insert(batch);
    if (error) errors.push(error.message); else inserted += batch.length;
  }
  let updated = 0;
  for (const t of plan.updates) {
    const { error } = await supabase.from("transactions").update(body(t)).eq("id", t.id).eq("user_id", userId);
    if (error) errors.push(error.message); else updated++;
  }
  return {
    ok: errors.length === 0, import_id: importId, inserted: inserted + updated, updated,
    retired_estimates: 0, errors, ...meta, summary: summarise(plan), symbols: plan.symbols,
    fills_parsed: parsed.rows.length,
  };
}
