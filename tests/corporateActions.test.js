import { describe, it, expect } from "vitest";
import { applyCorporateActions, actionsFor, factorOf, suggestFactor, ratioFromFactor, parseYahooSplits } from "../lib/corporateActions.js";
import { buildLots } from "../lib/lots.js";
import { computeGains } from "../lib/tax.js";
import { parseTradebook, aggregateFills, planTradebookImport } from "../lib/tradebook.js";
import { parseHoldingsStatement, planHoldingsStatementImport } from "../lib/holdingsStatement.js";

const buy = (units, price, date, extra = {}) => ({ holding_id: "h1", txn_type: "BUY", units, price, txn_date: date, ...extra });
const sell = (units, price, date, extra = {}) => ({ holding_id: "h1", txn_type: "SELL", units, price, txn_date: date, ...extra });
const act = (over) => ({ id: "a1", status: "confirmed", kind: "SPLIT", ratio_num: 5, ratio_den: 1, ex_date: "2022-06-01", isin: "INE009A01021", ...over });

describe("SPLIT", () => {
  it("re-expresses earlier trades in today's units without changing cost", () => {
    const rows = applyCorporateActions([buy(10, 1000, "2020-01-10"), buy(5, 300, "2023-01-10")], [act()]);
    expect(rows[0]).toMatchObject({ units: 50, price: 200 });
    expect(rows[1]).toMatchObject({ units: 5, price: 300 });           // after the ex-date: untouched
    const lots = buildLots(rows);
    expect(lots.netUnits).toBe(55);
    expect(lots.invested).toBeCloseTo(10 * 1000 + 5 * 300);           // total cost is unchanged
  });
  it("does not touch estimate / average-cost rows (they already describe today's units)", () => {
    const rows = applyCorporateActions([buy(50, 200, "2020-01-10", { source_type: "BROKER_AVG" }), buy(20, 100, "2020-01-10", { source_type: "OPENING" })], [act()]);
    expect(rows.map((r) => r.units)).toEqual([50, 20]);
  });
  it("handles a consolidation (10 became 1)", () => {
    const rows = applyCorporateActions([buy(100, 10, "2020-01-10")], [act({ ratio_num: 1, ratio_den: 10 })]);
    expect(rows[0]).toMatchObject({ units: 10, price: 100 });
  });
  it("applies sells before the ex-date too, so FIFO stays consistent", () => {
    const rows = applyCorporateActions([buy(10, 1000, "2020-01-10"), sell(4, 1200, "2021-01-10")], [act()]);
    const lots = buildLots(rows);
    expect(lots.netUnits).toBe(30);
    expect(lots.shortfall).toBe(0);
  });
});

describe("BONUS", () => {
  const bonus = act({ id: "b1", kind: "BONUS", ratio_num: 2, ratio_den: 1, ex_date: "2022-06-01" });   // 1 for 1
  it("adds a zero-cost lot on the ex-date for the units held before it", () => {
    const rows = applyCorporateActions([buy(10, 1000, "2020-01-10")], [bonus]);
    const b = rows.find((r) => r.txn_type === "BONUS");
    expect(b).toMatchObject({ units: 10, price: 0, txn_date: "2022-06-01" });
    const lots = buildLots(rows);
    expect(lots.netUnits).toBe(20);
    expect(lots.invested).toBe(10000);                                 // free shares add no cost
    expect(lots.avgCost).toBe(500);
  });
  it("gives the bonus lot its OWN holding period (tax)", () => {
    const rows = applyCorporateActions([buy(10, 1000, "2020-01-10")], [bonus]);
    const { unrealized } = computeGains(rows, "1900-01-01", "2999-12-31", 1500);
    expect(unrealized.map((l) => l.buy_date).sort()).toEqual(["2020-01-10", "2022-06-01"]);
    expect(unrealized.find((l) => l.buy_date === "2022-06-01").buy_price).toBe(0);
  });
  it("bonus units ignore estimate rows and stack with earlier actions", () => {
    const split = act({ id: "s0", ex_date: "2021-01-01", ratio_num: 2, ratio_den: 1 });
    const rows = applyCorporateActions([buy(10, 1000, "2020-01-10"), buy(7, 50, "2020-02-01", { source_type: "OPENING" })], [bonus, split]);
    expect(buildLots(rows).netUnits).toBe(20 + 20 + 7);               // 10→20 (split) →+20 (bonus), plus the untouched estimate
  });
  it("does nothing when nothing was held before the ex-date", () => {
    expect(applyCorporateActions([buy(10, 1000, "2023-01-10")], [bonus])).toHaveLength(1);
  });
});

describe("selection and safety", () => {
  it("only confirmed actions are applied; the input is never mutated", () => {
    const input = [buy(10, 1000, "2020-01-10")];
    const snap = JSON.stringify(input);
    expect(applyCorporateActions(input, [act({ status: "suggested" }), act({ status: "ignored" })])).toBe(input);
    applyCorporateActions(input, [act()]);
    expect(JSON.stringify(input)).toBe(snap);
  });
  it("matches a holding by ISIN, or by cleaned symbol when the action has no ISIN", () => {
    const acts = [act(), act({ id: "a2", isin: null, symbol: "TCS" }), act({ id: "a3", isin: "INE000000000" })];
    expect(actionsFor({ isin: "INE009A01021", ticker: "INFY.NS" }, acts).map((a) => a.id)).toEqual(["a1"]);
    expect(actionsFor({ ticker: "TCS-EQ" }, acts).map((a) => a.id)).toEqual(["a2"]);
    expect(actionsFor({ ticker: "INE009A01021" }, acts).map((a) => a.id)).toEqual(["a1"]);   // ISIN stored as ticker
  });
  it("factor and ratio helpers", () => {
    expect(factorOf({ ratio_num: 3, ratio_den: 2 })).toBe(1.5);
    expect(ratioFromFactor(2)).toEqual({ ratio_num: 2, ratio_den: 1 });
    expect(ratioFromFactor(1.5)).toEqual({ ratio_num: 3, ratio_den: 2 });
    expect(ratioFromFactor(0.1)).toEqual({ ratio_num: 1, ratio_den: 10 });
  });
});

describe("suggestFactor", () => {
  it("spots a clean multiple, and ignores anything else", () => {
    expect(suggestFactor(20, 10)).toBe(2);
    expect(suggestFactor(1.5 * 7, 7)).toBe(1.5);
    expect(suggestFactor(10, 20)).toBe(0.5);
    expect(suggestFactor(17, 10)).toBeNull();
    expect(suggestFactor(10, 0)).toBeNull();
  });
});

describe("parseYahooSplits", () => {
  const json = { chart: { result: [{ events: { splits: {
    1654041600: { date: 1654041600, numerator: 2, denominator: 1, splitRatio: "2:1" },
    1500000000: { date: 1500000000, numerator: 5, denominator: 1, splitRatio: "5:1" },
    1700000000: { date: 1700000000, numerator: 1, denominator: 1, splitRatio: "1:1" },
  } } }] } };
  it("returns events oldest-first, skipping no-op ratios; junk gives []", () => {
    const r = parseYahooSplits(json);
    expect(r.map((x) => [x.ex_date, x.ratio_num, x.ratio_den])).toEqual([["2017-07-14", 5, 1], ["2022-06-01", 2, 1]]);
    expect(parseYahooSplits({})).toEqual([]);
    expect(parseYahooSplits(null)).toEqual([]);
  });
});

describe("tradebook planning with corporate actions", () => {
  // Bought 10 in Jan 2020; a 1-for-1 bonus in 2022 → the depository shows 20.
  const TB = `symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id
INFY,INE009A01021,2020-01-10,NSE,EQ,EQ,buy,false,10,1000,T1,O1
`;
  const holding = { id: "h1", name: "Infosys", type: "IN_STOCK", ticker: "INFY", isin: "INE009A01021", units: 20, member_id: "m1", source_date: "2026-11-01" };
  const orders = () => aggregateFills(parseTradebook(TB).fills);
  const bonus = act({ id: "b1", kind: "BONUS", ratio_num: 2, ratio_den: 1 });

  it("without the action the stock looks short — and the planner suggests the ×2", () => {
    const p = planTradebookImport({ orders: orders(), holdings: [holding], existingTxns: [] });
    expect(p.symbols[0]).toMatchObject({ reconcile: "gap", suggested_factor: 2 });
  });
  it("with the confirmed action the stock is fully explained", () => {
    const p = planTradebookImport({ orders: orders(), holdings: [holding], existingTxns: [], actionsByHolding: { h1: [bonus] } });
    expect(p.symbols[0]).toMatchObject({ reconcile: "explained", ledger_units: 20, corporate_actions_applied: 1, suggested_factor: null });
  });
  it("average-cost import prices only the units the (adjusted) ledger doesn't explain", () => {
    const existing = [{ id: "t1", holding_id: "h1", txn_type: "BUY", units: 10, price: 1000, txn_date: "2020-01-10", source_type: "TRADEBOOK", external_key: "TB|x" }];
    const rows = parseHoldingsStatement("Symbol,Qty,Avg price\nINFY,20,600\n").rows;
    const plain = planHoldingsStatementImport({ rows, holdings: [holding], existingTxns: existing, today: "2026-12-04" });
    expect(plain.inserts[0].units).toBe(10);                          // ledger explains 10 of 20
    const adj = planHoldingsStatementImport({ rows, holdings: [holding], existingTxns: existing, actionsByHolding: { h1: [bonus] }, today: "2026-12-04" });
    expect(adj.inserts).toHaveLength(0);                              // bonus already explains all 20
    expect(adj.symbols[0].reconcile).toBe("covered");
  });
});
