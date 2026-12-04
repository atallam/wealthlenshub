/**
 * lib/columnMapping.js — generic column mapping for broker files (pure, no DB, no network).
 *
 * The built-in parsers (lib/tradebook.js, lib/holdingsStatement.js) recognise headers through
 * alias lists. When a broker's layout isn't covered, a mapping { canonicalField: "File Header" }
 * (suggested by Claude, confirmed by the user, then stored as a template) is applied HERE to
 * rewrite the file into canonical CSV, which the existing parsers already understand — so no
 * parser changes and no per-broker code.
 *
 * Privacy: only the header row and a few MASKED sample rows ever go to the model
 * (maskSampleRows) — numbers, dates, ISINs and anything containing digits are replaced by tags.
 */
import Papa from "papaparse";
import { createHash } from "crypto";

export const KINDS = {
  tradebook: {
    // canonical field -> header written to the rewritten CSV (must be understood by lib/tradebook.js ALIASES)
    out: { symbol: "symbol", isin: "isin", date: "trade date", side: "trade type", qty: "quantity", price: "price", value: "trade value", orderId: "order id", tradeId: "trade id", status: "order status" },
    required: ["date", "side", "qty"],
    needsOneOf: [["symbol", "isin"], ["price", "value"]],
    help: {
      symbol: "Trading symbol or stock name", isin: "ISIN (INE…)", date: "Trade / execution date", side: "Buy or Sell",
      qty: "Quantity traded", price: "Price per share", value: "Total trade value (used when there is no price)",
      orderId: "Exchange order id", tradeId: "Trade id", status: "Order status (executed / rejected …)",
    },
  },
  statement: {
    out: { symbol: "symbol", isin: "isin", qty: "quantity", avg: "average price", invested: "invested" },
    required: ["qty"],
    needsOneOf: [["symbol", "isin"], ["avg", "invested"]],
    help: { symbol: "Trading symbol or stock name", isin: "ISIN (INE…)", qty: "Quantity held", avg: "Average buy price per share", invested: "Total invested value (used when there is no average)" },
  },
};

const norm = (s) => String(s ?? "").toLowerCase().replace(/[_/\\-]+/g, " ").replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
const isNumeric = (v) => /^[\s₹$+-]*[\d,]+(\.\d+)?\s*%?$/.test(String(v ?? "").trim());

export function parseRows(csvText) {
  return Papa.parse(String(csvText || "").trim(), { header: false, skipEmptyLines: true }).data;
}

/** Index of the most plausible header row: ≥3 non-empty, mostly non-numeric cells, followed by a similarly wide row. */
export function findBestHeaderRow(rows) {
  const filled = (r) => (r || []).filter((c) => String(c ?? "").trim() !== "");
  for (let i = 0; i < Math.min(rows.length - 1, 40); i++) {
    const cells = filled(rows[i]);
    if (cells.length < 3) continue;
    const text = cells.filter((c) => !isNumeric(c)).length;
    if (text / cells.length < 0.8) continue;
    if (filled(rows[i + 1]).length >= Math.min(3, cells.length)) return i;
  }
  return -1;
}

/** Stable fingerprint of a header row (order-sensitive, case/punctuation-insensitive). */
export function headerFingerprint(headerRow) {
  const key = (headerRow || []).map(norm).filter(Boolean).join("|");
  return createHash("sha1").update(key).digest("hex").slice(0, 24);
}

/** Replace anything that could identify a trade or account by a type tag; keep short plain words (BUY, symbols). */
export function maskCell(v) {
  const s = String(v ?? "").trim();
  if (!s) return "";
  if (/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(s)) return "<isin>";
  if (/\d{1,4}[-/. ]\w{1,3}[-/. ]\d{2,4}/.test(s) || /^\d{4}-\d{2}-\d{2}/.test(s)) return "<date>";
  if (isNumeric(s)) return "<num>";
  if (/\d/.test(s)) return "<id>";
  return s.length > 40 ? s.slice(0, 40) : s;
}

export function maskSampleRows(rows, headerIdx, n = 5) {
  return rows.slice(headerIdx + 1, headerIdx + 1 + n).map((r) => r.map(maskCell));
}

/**
 * Validate a mapping against the file's header row.
 * @returns {{ ok:boolean, errors:string[], mapping:object, index:object }}  `mapping` is the cleaned subset; `index` maps field → column index
 */
export function validateMapping(mapping, headerRow, kind) {
  const spec = KINDS[kind];
  const errors = [];
  if (!spec) return { ok: false, errors: [`Unknown import kind "${kind}"`], mapping: {}, index: {} };
  const byNorm = new Map();
  (headerRow || []).forEach((h, i) => { const k = norm(h); if (k && !byNorm.has(k)) byNorm.set(k, i); });
  const clean = {}, index = {}, used = new Set();
  for (const [field, header] of Object.entries(mapping && typeof mapping === "object" ? mapping : {})) {
    if (!(field in spec.out) || header == null || header === "") continue;
    const i = byNorm.get(norm(header));
    if (i === undefined) { errors.push(`Column "${header}" isn't in this file`); continue; }
    if (used.has(i)) { errors.push(`Column "${header}" is mapped to more than one field`); continue; }
    used.add(i); clean[field] = String(headerRow[i]); index[field] = i;
  }
  for (const f of spec.required) if (!(f in index)) errors.push(`Map a column for: ${spec.help[f]}`);
  for (const group of spec.needsOneOf) if (!group.some((f) => f in index)) errors.push(`Map a column for one of: ${group.map((f) => spec.help[f]).join(" / ")}`);
  return { ok: errors.length === 0, errors, mapping: clean, index };
}

/**
 * Rewrite a file into canonical CSV using a validated mapping.
 * @throws Error (status 400) when the mapping is invalid for this file
 */
export function applyMapping(rows, headerIdx, mapping, kind) {
  const spec = KINDS[kind];
  const v = validateMapping(mapping, rows[headerIdx] || [], kind);
  if (!v.ok) { const e = new Error(v.errors[0]); e.status = 400; throw e; }
  const fields = Object.keys(v.index);
  const emitSymbolFromIsin = !fields.includes("symbol") && fields.includes("isin");
  const outFields = emitSymbolFromIsin ? ["symbol", ...fields] : fields;
  const header = outFields.map((f) => spec.out[f]);
  const body = rows.slice(headerIdx + 1).map((r) => outFields.map((f) => (f === "symbol" && emitSymbolFromIsin ? r[v.index.isin] : r[v.index[f]]) ?? ""));
  return Papa.unparse([header, ...body]);
}

/** Pull the model's JSON object out of a reply that may be wrapped in prose or fences. */
export function extractJsonObject(text) {
  const s = String(text || "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { const o = JSON.parse(s.slice(a, b + 1)); return o && typeof o === "object" ? o : null; } catch { return null; }
}
