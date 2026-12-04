import { describe, it, expect } from "vitest";
import { tradesToCsv } from "../lib/contractNote.js";
import { parseTradebook } from "../lib/tradebook.js";

describe("tradesToCsv", () => {
  const ex = { trade_date: "2024-01-05", trades: [
    { symbol: "INFOSYS", isin: "INE009A01021", side: "BUY", qty: 10, price: 1500.5, order_no: "1001", trade_no: "55" },
    { symbol: "TCS", isin: "", side: "SELL", qty: 5, price: 3200, order_no: "1002", trade_no: "56" },
  ] };
  it("round-trips through the tradebook parser", () => {
    const { fills } = parseTradebook(tradesToCsv(ex));
    expect(fills).toHaveLength(2);
    expect(fills[0]).toMatchObject({ qty: 10, price: 1500.5, side: "BUY", date: "2024-01-05" });
    expect(fills[1]).toMatchObject({ qty: 5, side: "SELL" });
  });
  it("returns empty when there is no date or no trades", () => {
    expect(tradesToCsv({ trades: ex.trades })).toBe("");
    expect(tradesToCsv({ trade_date: "2024-01-05", trades: [] })).toBe("");
  });
});
