import { actionsFor, factorOf } from "./corporateActions.js";
import { GRANDFATHER_DATE } from "./tax.js";

/** FMV per share in TODAY's units: stored FMV divided by every confirmed split/bonus factor after 31-Jan-2018. */
export function fmvInTodaysUnits(holding, fmvRows, actions) {
  const isin = holding.isin || (/^IN[EF]/.test(holding.ticker || "") ? holding.ticker : "");
  const row = fmvRows.find((r) => r.status === "confirmed" && isin && r.isin === isin);
  if (!row) return 0;
  const f = actionsFor(holding, actions || []).filter((a) => a.ex_date > GRANDFATHER_DATE).reduce((p, a) => p * factorOf(a), 1);
  return Number(row.fmv) / (f || 1);
}

