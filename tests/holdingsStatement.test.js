import { describe, it, expect } from "vitest";
import { parseHoldingsStatement, planHoldingsStatementImport, brokerAvgKey } from "../lib/holdingsStatement.js";
import { buildLots, isApproxRow } from "../lib/lots.js";
import { computeGains, summarizeRealized } from "../lib/tax.js";
import { aggregateFills, parseTradebook, planTradebookImport } from "../lib/tradebook.js";

const ZERODHA_HOLDINGS = `Instrument,Qty.,Avg. cost,LTP,Invested,Cur. val,P&L,Net chg.,Day chg.
INFY,10,1500.00,1700,15000,17000,2000,13.3,0.5
RELIANCE,5,2400.50,2900,12002.5,14500,2497.5,20.8,1
Total,,,,27002.5,31500,4497.5,,
`;
const CONSOLE = `Symbol,ISIN,Sector,Quantity Available,Quantity Long Term,Average Price,Previous Closing Price
TCS,INE467B01029,IT,4,4,3100.25,3900
TCS,INE467B01029,IT,2,0,3300.00,3900
`;
const INVESTED_ONLY = `Stock Name,Quantity,Invested Value
Tata Motors,10,9500
`;

describe("parseHoldingsStatement", () => {
  it("reads a Zerodha-style holdings file and ignores the totals row", () => {
    const r = parseHoldingsStatement(ZERODHA_HOLDINGS);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ symbol: "INFY", qty: 10, avg: 1500 });
  });
  it("merges split rows of one ISIN into a weighted average", () => {
    const r = parseHoldingsStatement(CONSOLE);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].qty).toBe(6);
    expect(r.rows[0].avg).toBeCloseTo((4 * 3100.25 + 2 * 3300) / 6);
    expect(r.rows[0].isin).toBe("INE467B01029");
  });
  it("derives the average from invested value when there is no price column", () => {
    expect(parseHoldingsStatement(INVESTED_ONLY).rows[0]).toMatchObject({ qty: 10, avg: 950 });
  });
  it("explains itself when no holdings table is found", () => {
    const r = parseHoldingsStatement("foo,bar\n1,2");
    expect(r.rows).toHaveLength(0);
    expect(r.warnings[0]).toMatch(/holdings table/i);
  });
});

const holding = (over = {}) => ({ id: "h1", name: "Infosys", type: "IN_STOCK", ticker: "INFY", isin: "INE009A01021", units: 10, member_id: "m1", start_date: "2022-05-01", ...over });
const plan = (csv, hs, txns = []) => planHoldingsStatementImport({ rows: parseHoldingsStatement(csv).rows, holdings: hs, existingTxns: txns, today: "2026-12-04" });

describe("planHoldingsStatementImport", () => {
  it("adds one BROKER_AVG lot for the unpriced units", () => {
    const p = plan(ZERODHA_HOLDINGS, [holding()]);
    expect(p.inserts).toHaveLength(1);
    expect(p.inserts[0]).toMatchObject({ holding_id: "h1", units: 10, price: 1500, txn_date: "2022-05-01", external_key: brokerAvgKey("h1") });
    expect(p.symbols.find((s) => s.symbol === "INFY")).toMatchObject({ reconcile: "priced" });
    expect(p.symbols.find((s) => s.symbol === "RELIANCE").status).toBe("unmatched");
  });
  it("only prices the units the ledger doesn't already explain", () => {
    const real = [{ id: "t1", holding_id: "h1", txn_type: "BUY", units: 4, price: 1400, txn_date: "2023-01-01", external_key: "TB|x" }];
    const p = plan(ZERODHA_HOLDINGS, [holding()], real);
    expect(p.inserts[0].units).toBe(6);
  });
  it("leaves holdings alone when real trades or a typed-in cost already cover them", () => {
    const real = [{ id: "t1", holding_id: "h1", txn_type: "BUY", units: 10, price: 1400, txn_date: "2023-01-01", external_key: "TB|x" }];
    const p = plan(ZERODHA_HOLDINGS, [holding()], real);
    expect(p.inserts).toHaveLength(0);
    expect(p.symbols.find((s) => s.symbol === "INFY").reconcile).toBe("covered");
  });
  it("is idempotent and updates when the broker's average changes", () => {
    const first = plan(ZERODHA_HOLDINGS, [holding()]);
    const stored = [{ id: "t9", holding_id: "h1", txn_type: "BUY", units: 10, price: 1500, txn_date: "2022-05-01", source_type: "BROKER_AVG", external_key: brokerAvgKey("h1") }];
    expect(first.inserts).toHaveLength(1);
    const again = plan(ZERODHA_HOLDINGS, [holding()], stored);
    expect(again.inserts).toHaveLength(0);
    expect(again.updates).toHaveLength(0);
    expect(again.symbols.find((s) => s.symbol === "INFY").reconcile).toBe("unchanged");
    const changed = plan(ZERODHA_HOLDINGS.replace("1500.00", "1550.00"), [holding()], stored);
    expect(changed.updates).toHaveLength(1);
    expect(changed.updates[0]).toMatchObject({ id: "t9", price: 1550, units: 10 });
  });
  it("prices the depository units and flags a quantity mismatch", () => {
    const p = plan(ZERODHA_HOLDINGS, [holding({ units: 8 })]);
    expect(p.inserts[0].units).toBe(8);
    expect(p.symbols.find((s) => s.symbol === "INFY").reconcile).toBe("qty_mismatch");
  });
  it("falls back to today's date when the holding has no start date", () => {
    const p = plan(ZERODHA_HOLDINGS, [holding({ start_date: null, created_at: null })]);
    expect(p.inserts[0].txn_date).toBe("2026-12-04");
  });
});

describe("BROKER_AVG in the lot engine and tax", () => {
  const avg = { txn_type: "BUY", units: 10, price: 1500, txn_date: "2022-05-01", source_type: "BROKER_AVG" };
  it("marks the lot approximate", () => {
    expect(isApproxRow(avg)).toBe(true);
    expect(buildLots([avg])).toMatchObject({ costBasis: "approx", netUnits: 10, invested: 15000 });
  });
  it("reports unrealized gain on an average-cost lot without classing the holding period", () => {
    const { unrealized } = computeGains([avg], "1900-01-01", "2999-12-31", 1700);
    expect(unrealized[0]).toMatchObject({ rate_basis: "unknown_period", is_ltcg: false, ltcg_from: null, date_unknown: true, gain: 2000 });
  });
  it("keeps average-cost realized gains out of STCG / LTCG totals and tax", () => {
    const txns = [avg, { txn_type: "SELL", units: 4, price: 1800, txn_date: "2026-01-10" }];
    const { realized } = computeGains(txns, "2025-04-01", "2026-03-31", 0);
    expect(realized[0]).toMatchObject({ rate_basis: "unknown_period", date_unknown: true });
    const s = summarizeRealized(realized);
    expect(s.unknown_period_gain).toBe(1200);
    expect(s.stcg + s.ltcg + s.total_tax).toBe(0);
  });
  it("a later tradebook import replaces the average-cost lot", () => {
    const csv = `symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id
INFY,INE009A01021,2022-03-10,NSE,EQ,EQ,buy,false,10,1480,T1,O1
`;
    const orders = aggregateFills(parseTradebook(csv).fills);
    const stored = [{ id: "t9", holding_id: "h1", txn_type: "BUY", units: 10, price: 1500, txn_date: "2022-05-01", source_type: "BROKER_AVG", external_key: brokerAvgKey("h1") }];
    const p = planTradebookImport({ orders, holdings: [holding()], existingTxns: stored });
    expect(p.deletes).toEqual(["t9"]);
    expect(p.symbols[0]).toMatchObject({ reconcile: "explained", replaces_estimates: true, cost_basis: "exact" });
  });
});

describe("mutual-fund holdings file", () => {
  it("reads scheme name / ISIN / units / average NAV", () => {
    const r = parseHoldingsStatement("Scheme Name,ISIN,Units,Avg NAV\nParag Parikh Flexi Cap Fund,INF879O01027,120.5,55.25\n");
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ isin: "INF879O01027", qty: 120.5, avg: 55.25 });
  });
});
