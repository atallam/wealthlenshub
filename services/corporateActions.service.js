/**
 * services/corporateActions.service.js — splits & bonus issues (migration 0037).
 *
 * Read side:  confirmedActions() / adjustLedgerMap() / adjustHoldingTxns() feed the lot engine
 *             wherever a ledger is loaded (Holdings, analytics, tax summary, tradebook planning).
 *             If the table doesn't exist yet everything degrades to "no actions" — never an error.
 * Write side: list / create / update / remove, plus fetchSuggestions() (market-data splits, stored as
 *             status "suggested" — nothing is applied until the user confirms and picks SPLIT or BONUS).
 */
import { randomUUID } from "crypto";
import { supabase } from "../lib/db.js";
import { yahooFetch, inSymbolCandidates, isIsin, resolveIsinSymbol } from "../lib/prices.js";
import { applyCorporateActions, actionsFor, parseYahooSplits, ratioFromFactor, cleanSym } from "../lib/corporateActions.js";

const bad = (msg, status = 400) => { const e = new Error(msg); e.status = status; return e; };
const id = () => "ca_" + randomUUID().replace(/-/g, "").slice(0, 16);
const COLS = "id, isin, symbol, ex_date, kind, ratio_num, ratio_den, status, source, note, created_at";
const EQUITY = ["IN_STOCK", "IN_ETF"];

/** Confirmed actions for a user ([] when none or the table is missing). */
export async function confirmedActions(userId) {
  const { data, error } = await supabase.from("corporate_actions").select(COLS).eq("user_id", userId).eq("status", "confirmed");
  return error ? [] : (data || []);
}

/** Re-express one holding's ledger rows through the user's confirmed actions. */
export function adjustHoldingTxns(holding, txns, allActions) {
  if (!allActions?.length) return txns;
  return applyCorporateActions(txns, actionsFor(holding, allActions));
}

/** { holdingId: rows[] } → same shape, adjusted. Loads the holdings' ISIN / ticker only when there is something to apply. */
export async function adjustLedgerMap(userId, map) {
  const actions = await confirmedActions(userId);
  const ids = Object.keys(map || {});
  if (!actions.length || !ids.length) return map;
  const { data: hs } = await supabase.from("holdings").select("id, ticker, isin").eq("user_id", userId).in("id", ids);
  const out = { ...map };
  for (const h of hs || []) out[h.id] = adjustHoldingTxns(h, map[h.id] || [], actions);
  return out;
}

export async function list(userId) {
  const { data, error } = await supabase.from("corporate_actions").select(COLS).eq("user_id", userId).order("ex_date", { ascending: false });
  if (error) {
    if (/relation .* does not exist|corporate_actions/i.test(error.message)) { const e = new Error("Run migrations/0037_corporate_actions.sql to enable splits and bonus issues."); e.status = 503; e.code = "SCHEMA_DRIFT"; throw e; }
    throw new Error(error.message);
  }
  return data || [];
}

function validate(body, { partial = false } = {}) {
  const out = {};
  if (!partial || body.ex_date !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.ex_date || ""))) throw bad("ex_date must be YYYY-MM-DD");
    out.ex_date = body.ex_date;
  }
  if (!partial || body.kind !== undefined) {
    if (!["SPLIT", "BONUS"].includes(body.kind)) throw bad("kind must be SPLIT or BONUS");
    out.kind = body.kind;
  }
  if (!partial || body.ratio_num !== undefined || body.ratio_den !== undefined) {
    const n = Number(body.ratio_num), d = Number(body.ratio_den);
    if (!(n > 0) || !(d > 0)) throw bad("ratio_num and ratio_den must be greater than 0");
    if (n === d) throw bad("A ratio of 1 changes nothing");
    out.ratio_num = n; out.ratio_den = d;
  }
  if (body.note !== undefined) out.note = String(body.note || "").slice(0, 200);
  if (!partial) {
    const isin = String(body.isin || "").trim().toUpperCase(), symbol = cleanSym(body.symbol);
    if (!isin && !symbol) throw bad("isin or symbol is required");
    if (isin && !isIsin(isin)) throw bad("That doesn't look like an ISIN");
    out.isin = isin || null; out.symbol = symbol || null;
  }
  return out;
}

export async function create(userId, body) {
  const row = { id: id(), user_id: userId, status: "confirmed", source: body?.source === "reconcile" ? "reconcile" : "user", ...validate(body || {}) };
  const { data, error } = await supabase.from("corporate_actions").insert(row).select(COLS).single();
  if (error) throw bad(/duplicate|unique/i.test(error.message) ? "That action is already recorded" : error.message, /duplicate|unique/i.test(error.message) ? 409 : 500);
  return data;
}

export async function update(userId, actionId, body) {
  const patch = validate(body || {}, { partial: true });
  if (["confirmed", "ignored", "suggested"].includes(body?.status)) patch.status = body.status;
  if (!Object.keys(patch).length) throw bad("Nothing to update");
  const { data, error } = await supabase.from("corporate_actions").update(patch).eq("id", actionId).eq("user_id", userId).select(COLS).single();
  if (error || !data) throw bad("Action not found", 404);
  return data;
}

export async function remove(userId, actionId) {
  const { error } = await supabase.from("corporate_actions").delete().eq("id", actionId).eq("user_id", userId);
  if (error) throw new Error(error.message);
  return { ok: true };
}

/**
 * Look up splits/bonus events for the user's Indian equity holdings and store NEW ones as suggestions.
 * Yahoo reports a bonus as a split, so kind defaults to SPLIT and the user decides when confirming.
 */
export async function fetchSuggestions(userId, { limit = 40 } = {}) {
  const { data: hs, error } = await supabase.from("holdings").select("id, name, ticker, isin, units, holding_status").eq("user_id", userId).in("type", EQUITY);
  if (error) throw new Error(error.message);
  const holdings = (hs || []).filter((h) => h.holding_status !== "exited").slice(0, limit);
  const existing = await list(userId);
  const have = new Set(existing.map((a) => `${(a.isin || a.symbol || "").toUpperCase()}|${a.ex_date}|${Number(a.ratio_num)}|${Number(a.ratio_den)}`));
  const found = [], checked = { holdings: holdings.length, unresolved: 0 };
  const seen = new Set();

  for (const h of holdings) {
    const isin = String(h.isin || (isIsin(h.ticker) ? h.ticker : "")).toUpperCase();
    const key = isin || cleanSym(h.ticker);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    let ticker = String(h.ticker || "").toUpperCase();
    if (isIsin(ticker)) ticker = (await resolveIsinSymbol(ticker)) || "";
    if (!ticker) { checked.unresolved++; continue; }
    let events = null;
    for (const sym of inSymbolCandidates(ticker)) {
      const json = await yahooFetch(`/v8/finance/chart/${encodeURIComponent(sym)}?range=max&interval=3mo&events=split`);
      if (json?.chart?.result?.[0]) { events = parseYahooSplits(json); break; }
    }
    if (events === null) { checked.unresolved++; continue; }
    for (const ev of events) {
      const k = `${(isin || cleanSym(h.ticker))}|${ev.ex_date}|${ev.ratio_num}|${ev.ratio_den}`;
      if (have.has(k)) continue;
      have.add(k);
      found.push({
        id: id(), user_id: userId, isin: isin || null, symbol: isin ? null : cleanSym(h.ticker),
        ex_date: ev.ex_date, kind: "SPLIT", ratio_num: ev.ratio_num, ratio_den: ev.ratio_den,
        status: "suggested", source: "yahoo", note: `${h.name}: ${ev.ratio_num}-for-${ev.ratio_den} (may be a bonus issue)`,
      });
    }
  }
  if (found.length) {
    const { error: insErr } = await supabase.from("corporate_actions").insert(found);
    if (insErr) throw new Error(insErr.message);
  }
  return { added: found.length, checked, suggestions: found.map((f) => { const rest = { ...f }; delete rest.user_id; return rest; }) };
}

export { ratioFromFactor };
