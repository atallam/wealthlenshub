import { describe, it, expect } from "vitest";
import { costBasisHealth } from "../src/lib/costBasisHealth.js";

const h = (id, type, cost_basis, value, extra = {}) => ({ id, name: id, type, cost_basis, units: 1, current_value: value, ...extra });

describe("costBasisHealth", () => {
  it("weights coverage by current value and ignores non-Indian / non-ledger holdings", () => {
    const r = costBasisHealth([
      h("a", "IN_STOCK", "exact", 600), h("b", "IN_STOCK", "approx", 300, { transactions: [{ source_type: "BROKER_AVG" }] }),
      h("c", "IN_ETF", "unknown", 100), h("fd", "FD", undefined, 5000), h("us", "US_STOCK", "unknown", 9000),
    ]);
    expect(r.total).toBe(1000);
    expect(r.exactPct).toBeCloseTo(60);
    expect(r.approxPct).toBeCloseTo(30);
    expect(r.unknownPct).toBeCloseTo(10);
    expect(r.counts).toEqual({ exact: 1, approx: 1, unknown: 1 });
  });
  it("lists problem holdings unknown-first, then by value, with a reason", () => {
    const r = costBasisHealth([
      h("small-unknown", "IN_STOCK", "unknown", 50), h("big-approx", "IN_STOCK", "approx", 900, { transactions: [{ source_type: "OPENING" }] }),
      h("big-unknown", "IN_STOCK", "unknown", 400),
    ]);
    expect(r.items.map((i) => i.id)).toEqual(["big-unknown", "small-unknown", "big-approx"]);
    expect(r.items[2].reason).toMatch(/typed in/i);
    expect(r.items[0].reason).toMatch(/no purchase cost/i);
  });
  it("is empty when nothing is held", () => {
    expect(costBasisHealth([]).total).toBe(0);
  });
});
