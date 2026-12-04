import { describe, it, expect } from "vitest";
import { computeGains, grandfatheredCost } from "../lib/tax.js";
import { fmvInTodaysUnits } from "../lib/grandfather.js";

const buy = (u, p, d) => ({ txn_type: "BUY", units: u, price: p, txn_date: d });
const sell = (u, p, d) => ({ txn_type: "SELL", units: u, price: p, txn_date: d });

describe("grandfatheredCost", () => {
  it("max(actual, min(FMV, sale))", () => {
    expect(grandfatheredCost(100, 150, 200)).toBe(150);   // FMV above cost, below sale
    expect(grandfatheredCost(100, 150, 120)).toBe(120);   // sale below FMV → capped at sale (no artificial loss)
    expect(grandfatheredCost(100, 80, 200)).toBe(100);    // FMV below cost → actual cost
    expect(grandfatheredCost(100, 0, 200)).toBe(100);     // no FMV
  });
});

describe("computeGains grandfathering", () => {
  const txns = [buy(10, 100, "2017-06-01"), buy(10, 100, "2019-06-01"), sell(10, 200, "2024-06-01")];
  it("raises cost of pre-2018 equity lots only", () => {
    const { realized } = computeGains(txns, "2024-04-01", "2025-03-31", 0, { assetClass: "EQUITY", grandfather: { fmv: 150 } });
    expect(realized[0]).toMatchObject({ buy_price: 150, original_buy_price: 100, grandfathered: true, gain: 500 });
  });
  it("flags lots that need an FMV when none is on file", () => {
    const { realized } = computeGains(txns, "2024-04-01", "2025-03-31", 0, { assetClass: "EQUITY" });
    expect(realized[0]).toMatchObject({ buy_price: 100, needs_fmv: true, gain: 1000 });
  });
  it("does not apply to debt, post-2018 lots, or average-cost (date unknown) lots", () => {
    const debt = computeGains(txns, "2024-04-01", "2025-03-31", 0, { assetClass: "DEBT", grandfather: { fmv: 150 } });
    expect(debt.realized[0].grandfathered).toBeUndefined();
    const later = computeGains([buy(10, 100, "2019-06-01"), sell(10, 200, "2024-06-01")], "2024-04-01", "2025-03-31", 0, { assetClass: "EQUITY", grandfather: { fmv: 150 } });
    expect(later.realized[0]).toMatchObject({ buy_price: 100 });
    expect(later.realized[0].needs_fmv).toBeUndefined();
    const avg = computeGains([{ ...buy(10, 100, "2017-06-01"), source_type: "BROKER_AVG" }, sell(10, 200, "2024-06-01")], "2024-04-01", "2025-03-31", 0, { assetClass: "EQUITY", grandfather: { fmv: 150 } });
    expect(avg.realized[0].rate_basis).toBe("unknown_period");
    expect(avg.realized[0].grandfathered).toBeUndefined();
  });
  it("applies to unrealised lots using the current price", () => {
    const { unrealized } = computeGains([buy(10, 100, "2017-06-01")], "1900-01-01", "2999-12-31", 120, { assetClass: "EQUITY", grandfather: { fmv: 150 } });
    expect(unrealized[0]).toMatchObject({ buy_price: 120, gain: 0, grandfathered: true });
  });
});

describe("fmvInTodaysUnits", () => {
  const h = { isin: "INE009A01021", ticker: "INFY" };
  const rows = [{ isin: "INE009A01021", fmv: 1100, status: "confirmed" }, { isin: "INE000000000", fmv: 5, status: "suggested" }];
  it("divides out confirmed splits after 31-Jan-2018, ignores earlier ones and unconfirmed FMVs", () => {
    const acts = [{ isin: "INE009A01021", ex_date: "2019-06-01", ratio_num: 5, ratio_den: 1 }, { isin: "INE009A01021", ex_date: "2017-01-01", ratio_num: 2, ratio_den: 1 }];
    expect(fmvInTodaysUnits(h, rows, acts)).toBe(220);
    expect(fmvInTodaysUnits({ isin: "INE000000000" }, rows, [])).toBe(0);
  });
});
