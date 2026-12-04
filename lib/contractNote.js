// contractNote.js — turn the Python extractor's output (services/contract_note_service.py) into the canonical
// tradebook CSV, so a contract note flows through the SAME preview/commit pipeline as a tradebook file.
// Charges are returned separately (not in cost yet — backlog: "include fees in cost basis").

const esc = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export const CANONICAL_HEADER = "symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id";

/** @param {{trade_date?:string, trades:Array}} extracted  → canonical tradebook CSV text ("" when nothing usable) */
export function tradesToCsv(extracted) {
  const date = extracted?.trade_date;
  const rows = (extracted?.trades || []).filter((t) => t.symbol && t.qty > 0 && t.price > 0 && date);
  if (!rows.length) return "";
  const lines = rows.map((t) => [
    t.symbol, t.isin || "", date, "NSE", "EQ", "EQ", t.side === "SELL" ? "sell" : "buy", "false",
    t.qty, t.price, t.trade_no || "", t.order_no || "",
  ].map(esc).join(","));
  return [CANONICAL_HEADER, ...lines].join("\n") + "\n";
}
