import { describe, it, expect } from "vitest";
import { parseRows, findBestHeaderRow, headerFingerprint, maskCell, maskSampleRows, validateMapping, applyMapping, extractJsonObject } from "../lib/columnMapping.js";
import { parseTradebook, aggregateFills, planTradebookImport } from "../lib/tradebook.js";
import { parseHoldingsStatement, planHoldingsStatementImport } from "../lib/holdingsStatement.js";
import { readImportOptions } from "../lib/importOptions.js";

// A broker layout none of the built-in aliases recognise.
const ODD_TRADEBOOK = `Client: AB1234,
Contract report,
Scrip Desc,ISIN No.,Dealt On,Dir,No. of Shares,Deal Rate,Ord Ref
INFOSYS LTD,INE009A01021,15/01/2024,B,10,1500.00,R1
INFOSYS LTD,INE009A01021,10/06/2024,S,3,1700.00,R2
`;
const ODD_STATEMENT = `Holding report
Company,Holding,Cost per share
Infosys,10,1500
`;

describe("header detection", () => {
  it("finds the header row past preamble lines", () => {
    expect(findBestHeaderRow(parseRows(ODD_TRADEBOOK))).toBe(2);
    expect(findBestHeaderRow(parseRows(ODD_STATEMENT))).toBe(1);
  });
  it("fingerprint ignores case and punctuation but not order", () => {
    expect(headerFingerprint(["Scrip Desc", "ISIN No."])).toBe(headerFingerprint(["scrip desc", "isin no"]));
    expect(headerFingerprint(["a", "b"])).not.toBe(headerFingerprint(["b", "a"]));
  });
});

describe("masking (what is allowed to leave the app)", () => {
  it("masks numbers, dates, ISINs and anything with digits; keeps plain words", () => {
    expect(maskCell("1,500.00")).toBe("<num>");
    expect(maskCell("INE009A01021")).toBe("<isin>");
    expect(maskCell("15/01/2024")).toBe("<date>");
    expect(maskCell("12-Feb-2023")).toBe("<date>");
    expect(maskCell("2024-01-15T09:20:00")).toBe("<date>");
    expect(maskCell("AB1234")).toBe("<id>");
    expect(maskCell("INFOSYS LTD")).toBe("INFOSYS LTD");
    expect(maskCell("B")).toBe("B");
  });
  it("sample rows contain no raw amounts or ids", () => {
    const rows = parseRows(ODD_TRADEBOOK);
    const flat = JSON.stringify(maskSampleRows(rows, 2));
    expect(flat).not.toMatch(/1500|1700|INE009|2024|R1|R2/);
  });
});

describe("validateMapping", () => {
  const header = ["Scrip Desc", "ISIN No.", "Dealt On", "Dir", "No. of Shares", "Deal Rate", "Ord Ref"];
  const good = { symbol: "Scrip Desc", isin: "ISIN No.", date: "Dealt On", side: "Dir", qty: "No. of Shares", price: "Deal Rate", orderId: "Ord Ref" };
  it("accepts a complete mapping", () => expect(validateMapping(good, header, "tradebook").ok).toBe(true));
  it("rejects headers that aren't in the file and fields that aren't known", () => {
    const v = validateMapping({ ...good, price: "Made Up", bogus: "Dir" }, header, "tradebook");
    expect(v.ok).toBe(false);
    expect(v.errors.join(" ")).toMatch(/isn't in this file/);
    expect(v.mapping.bogus).toBeUndefined();
  });
  it("rejects one column mapped to two fields", () => {
    expect(validateMapping({ ...good, value: "Deal Rate" }, header, "tradebook").errors.join(" ")).toMatch(/more than one/);
  });
  it("requires date, side, quantity and a price or value", () => {
    expect(validateMapping({ symbol: "Scrip Desc" }, header, "tradebook").ok).toBe(false);
  });
});

describe("applyMapping → existing parsers", () => {
  it("turns an unknown tradebook layout into something parseTradebook understands", () => {
    const rows = parseRows(ODD_TRADEBOOK);
    expect(parseTradebook(ODD_TRADEBOOK).fills).toHaveLength(0);          // not recognised natively
    const csv = applyMapping(rows, 2, { symbol: "Scrip Desc", isin: "ISIN No.", date: "Dealt On", side: "Dir", qty: "No. of Shares", price: "Deal Rate", orderId: "Ord Ref" }, "tradebook");
    const r = parseTradebook(csv);
    expect(r.fills).toHaveLength(2);
    expect(r.fills[0]).toMatchObject({ isin: "INE009A01021", side: "BUY", qty: 10, price: 1500, date: "2024-01-15" });
    expect(r.fills[1]).toMatchObject({ side: "SELL", qty: 3, date: "2024-06-10" });
  });
  it("works with only an ISIN column (symbol is derived from it)", () => {
    const rows = parseRows(ODD_TRADEBOOK);
    const csv = applyMapping(rows, 2, { isin: "ISIN No.", date: "Dealt On", side: "Dir", qty: "No. of Shares", price: "Deal Rate" }, "tradebook");
    expect(parseTradebook(csv).fills).toHaveLength(2);
  });
  it("maps a holdings statement too", () => {
    const rows = parseRows(ODD_STATEMENT);
    expect(parseHoldingsStatement(ODD_STATEMENT).rows).toHaveLength(0);
    const csv = applyMapping(rows, 1, { symbol: "Company", qty: "Holding", avg: "Cost per share" }, "statement");
    expect(parseHoldingsStatement(csv).rows[0]).toMatchObject({ symbol: "INFOSYS", qty: 10, avg: 1500 });
  });
  it("throws a clear error for a mapping that doesn't fit the file", () => {
    expect(() => applyMapping(parseRows(ODD_TRADEBOOK), 2, { symbol: "Nope" }, "tradebook")).toThrow();
  });
});

describe("extractJsonObject", () => {
  it("pulls the JSON out of fenced or chatty replies and rejects junk", () => {
    expect(extractJsonObject('Sure!\n```json\n{"mapping":{"qty":"Qty"}}\n```')).toEqual({ mapping: { qty: "Qty" } });
    expect(extractJsonObject("no json here")).toBeNull();
    expect(extractJsonObject("{broken")).toBeNull();
  });
});

describe("readImportOptions", () => {
  it("keeps only string maps and flags the template checkbox", () => {
    const o = readImportOptions({ member_id: "m1", mapping: '{"qty":"Qty","x":5}', save_template: "1", resolutions: '{"INFY":"h1"}' });
    expect(o).toEqual({ memberId: "m1", mapping: { qty: "Qty" }, saveAsTemplate: true, resolutions: { INFY: "h1" } });
    expect(readImportOptions({ mapping: "not json", resolutions: "[1]" })).toEqual({ memberId: null, mapping: null, saveAsTemplate: false, resolutions: {} });
  });
});

describe("user-resolved stocks (resolutions)", () => {
  const holdings = [
    { id: "a", name: "Infosys A", type: "IN_STOCK", ticker: "INFY", isin: "INE009A01021", units: 7, member_id: "m1" },
    { id: "b", name: "Infosys B", type: "IN_STOCK", ticker: "INFY", isin: "INE009A01021", units: 7, member_id: "m2" },
    { id: "z", name: "Something else", type: "IN_STOCK", ticker: "OTHER", isin: "INE000000000", units: 1, member_id: "m1" },
  ];
  const TB = `symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id
INFY,INE009A01021,2024-01-15,NSE,EQ,EQ,buy,false,7,1500,T1,O1
`;
  it("an ambiguous stock stays blocked until the user picks the account", () => {
    const orders = aggregateFills(parseTradebook(TB).fills);
    expect(planTradebookImport({ orders, holdings, existingTxns: [] }).symbols[0].status).toBe("ambiguous");
    const p = planTradebookImport({ orders, holdings, existingTxns: [], resolutions: { INE009A01021: "b" } });
    expect(p.symbols[0]).toMatchObject({ status: "ready", key: "INE009A01021" });
    expect(p.inserts[0].holding_id).toBe("b");
  });
  it("an unmatched symbol can be attached to any holding by hand", () => {
    const orders = aggregateFills(parseTradebook(TB.replace("INE009A01021", "").replace("INFY", "WEIRDNAME")).fills);
    expect(planTradebookImport({ orders, holdings, existingTxns: [] }).symbols[0].status).toBe("unmatched");
    const p = planTradebookImport({ orders, holdings, existingTxns: [], resolutions: { WEIRDNAME: "z" } });
    expect(p.symbols[0].status).toBe("ready");
    expect(p.inserts[0].holding_id).toBe("z");
  });
  it("works for the holdings statement as well", () => {
    const rows = parseHoldingsStatement("Symbol,Qty,Avg price\nMYSTERY,7,100\n").rows;
    expect(planHoldingsStatementImport({ rows, holdings, existingTxns: [] }).symbols[0].status).toBe("unmatched");
    const p = planHoldingsStatementImport({ rows, holdings, existingTxns: [], resolutions: { MYSTERY: "a" }, today: "2026-12-04" });
    expect(p.inserts[0]).toMatchObject({ holding_id: "a", price: 100, units: 7 });
  });
});
