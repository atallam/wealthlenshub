/**
 * lib/corporateActions.js — splits & bonus issues for the FIFO lot engine (pure, no DB).
 *
 * A tradebook records quantities as traded: 10 shares bought in 2020 stay "10" even after a
 * 1:1 bonus, while the depository shows 20. applyCorporateActions() re-expresses the ledger
 * AT READ TIME (rows in the database are never rewritten, so a wrong action is one click to undo):
 *
 *   SPLIT  earlier rows: units × factor, price ÷ factor   (cost and holding period unchanged)
 *   BONUS  a zero-cost lot on the ex-date for the units held before it
 *          (tax: cost 0, holding period starts at allotment)
 *
 * Only rows that record real trades are adjusted (manual entries and TRADEBOOK rows). Average-cost
 * and estimate rows (OPENING, BROKER_AVG, INFERRED) and CAS rows describe TODAY's units already.
 */

const EPS = 1e-6;
const ADD = new Set(["BUY", "SIP", "RIGHTS", "BONUS"]);
const SUB = new Set(["SELL", "REDEEM", "SWP"]);

export const factorOf = (a) => (Number(a.ratio_num) > 0 && Number(a.ratio_den) > 0 ? Number(a.ratio_num) / Number(a.ratio_den) : 1);

/** Does this ledger row record a real trade in the units of ITS OWN date? */
export const isAdjustableRow = (t) => {
  const st = String(t?.source_type || "").toUpperCase();
  return st === "" || st === "TRADEBOOK";
};

const iso = (d) => String(d || "").slice(0, 10);

function netBefore(rows, exDate) {
  let n = 0;
  for (const t of rows) {
    if (!isAdjustableRow(t) || iso(t.txn_date) >= exDate) continue;
    const u = Math.abs(Number(t.units) || 0);
    if (ADD.has(t.txn_type)) n += u; else if (SUB.has(t.txn_type)) n -= u;
  }
  return n;
}

/**
 * @param {Array} txns     ledger rows of ONE holding
 * @param {Array} actions  corporate actions for that holding (status "confirmed" only are applied)
 * @returns {Array} new array (input untouched)
 */
export function applyCorporateActions(txns, actions) {
  const acts = (actions || [])
    .filter((a) => a.status === "confirmed" && a.ex_date && Math.abs(factorOf(a) - 1) > EPS)
    .sort((a, b) => (iso(a.ex_date) < iso(b.ex_date) ? -1 : 1));
  if (!acts.length) return txns;

  let rows = (txns || []).map((t) => ({ ...t }));
  const holdingId = rows[0]?.holding_id;
  for (const a of acts) {
    const f = factorOf(a);
    const ex = iso(a.ex_date);
    if (a.kind === "BONUS") {
      const held = netBefore(rows, ex);
      if (held > EPS && f > 1) {
        rows.push({
          id: `ca_${a.id}`, holding_id: holdingId, txn_type: "BONUS", units: held * (f - 1), price: 0, amount: 0,
          txn_date: ex, source_type: "CORP_ACTION", external_key: `CA|${a.id}`,
        });
      }
    } else {
      rows = rows.map((t) => (isAdjustableRow(t) && iso(t.txn_date) < ex
        ? { ...t, units: (Number(t.units) || 0) * f, price: (Number(t.price) || 0) / f }
        : t));
    }
  }
  return rows;
}

/** Cleaned symbol: TCS-EQ / TCS.NS / NSE:TCS → TCS */
export const cleanSym = (s) => String(s ?? "").toUpperCase().trim().replace(/^(NSE|BSE)[:\s-]+/, "").replace(/[-.](EQ|BE|BZ|SM|N1|NS|BO)$/, "").replace(/\s+/g, "");
const isIsinLike = (t) => /^IN[EF][0-9A-Z]{9}$/i.test(String(t || "").trim());

/** The actions that belong to a holding (ISIN match first, cleaned-symbol fallback). */
export function actionsFor(holding, actions) {
  const isin = String(holding?.isin || (isIsinLike(holding?.ticker) ? holding.ticker : "") || "").toUpperCase();
  const sym = cleanSym(holding?.ticker);
  return (actions || []).filter((a) => (a.isin && isin && String(a.isin).toUpperCase() === isin) || (!a.isin && a.symbol && sym && cleanSym(a.symbol) === sym));
}

const COMMON_FACTORS = [2, 3, 4, 5, 10, 1.5, 2.5, 1.25, 20, 0.5, 0.2, 0.1];
/**
 * If the depository holds a clean multiple of what the ledger explains, it is probably a split or bonus the
 * ledger doesn't know about. Returns the factor, or null.
 */
export function suggestFactor(held, ledgerUnits) {
  const h = Number(held), l = Number(ledgerUnits);
  if (!(h > 0) || !(l > 0)) return null;
  const r = h / l;
  return COMMON_FACTORS.find((c) => Math.abs(r - c) / c < 0.005) ?? null;
}

/** Turn a decimal factor into the smallest whole ratio ("2" → 2/1, "1.5" → 3/2, "0.1" → 1/10). */
export function ratioFromFactor(f) {
  for (let den = 1; den <= 20; den++) {
    const num = Math.round(f * den);
    if (num > 0 && Math.abs(num / den - f) < 1e-6) return { ratio_num: num, ratio_den: den };
  }
  return { ratio_num: Math.round(f * 100), ratio_den: 100 };
}

/**
 * Yahoo chart response (events=split) → [{ ex_date, ratio_num, ratio_den }].
 * Yahoo reports a bonus issue as a split too, so the caller must let the user choose SPLIT vs BONUS.
 */
export function parseYahooSplits(json) {
  const splits = json?.chart?.result?.[0]?.events?.splits;
  if (!splits || typeof splits !== "object") return [];
  const out = [];
  for (const s of Object.values(splits)) {
    const num = Number(s?.numerator), den = Number(s?.denominator), ts = Number(s?.date);
    if (!(num > 0) || !(den > 0) || !(ts > 0) || num === den) continue;
    out.push({ ex_date: new Date(ts * 1000).toISOString().slice(0, 10), ratio_num: num, ratio_den: den });
  }
  return out.sort((a, b) => (a.ex_date < b.ex_date ? -1 : 1));
}
