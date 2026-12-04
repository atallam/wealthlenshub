/**
 * services/importMapping.service.js — generic column mapping for broker files.
 *
 *   normalizeCsv()   used by the tradebook / holdings-statement services before parsing:
 *                      1. explicit mapping from the user      → rewrite to canonical CSV (optionally save as template)
 *                      2. built-in header detection succeeds  → file untouched
 *                      3. a saved template matches the header → rewrite (no AI call)
 *                      4. otherwise                           → 422 "needs mapping"
 *   suggest()        asks Claude for a mapping from the HEADERS + a few MASKED sample rows only.
 *
 * Templates live in import_templates (migration 0036). If the table isn't there yet the
 * feature degrades to "map it each time" instead of failing the import.
 */
import Anthropic from "@anthropic-ai/sdk";
import { supabase } from "../lib/db.js";
import { parseTradebook } from "../lib/tradebook.js";
import { parseHoldingsStatement } from "../lib/holdingsStatement.js";
import {
  KINDS, parseRows, findBestHeaderRow, headerFingerprint, maskSampleRows,
  validateMapping, applyMapping, extractJsonObject,
} from "../lib/columnMapping.js";

const MODEL = "claude-haiku-4-5-20251001";   // structured JSON over ~20 header strings; cheap and fast
const bad = (msg, status = 400) => { const e = new Error(msg); e.status = status; return e; };

export const NEEDS_MAPPING_MSG = "We couldn't recognise this file's columns. Map them once and we'll remember the layout.";

function recognisedNatively(csv, kind) {
  if (kind === "statement") { const r = parseHoldingsStatement(csv); return r.rows.length > 0 || !/^Couldn't find/.test(r.warnings[0] || ""); }
  const r = parseTradebook(csv);
  return r.fills.length > 0 || !/^Couldn't find/.test(r.warnings[0] || "");
}

async function findTemplate(userId, kind, hash) {
  const { data, error } = await supabase.from("import_templates").select("id, mapping").eq("user_id", userId).eq("kind", kind).eq("header_hash", hash).maybeSingle();
  if (error) return null;      // table missing (migration 0036 not run) → behave as "no template"
  return data || null;
}

export async function saveTemplate(userId, { kind, hash, mapping, label = null }) {
  const { error } = await supabase.from("import_templates").upsert(
    { user_id: userId, kind, header_hash: hash, mapping, label, updated_at: new Date().toISOString() },
    { onConflict: "user_id,kind,header_hash" });
  return !error;
}

/**
 * @returns {Promise<{ csv:string, via:"native"|"mapping"|"template", saved?:boolean }>}
 */
export async function normalizeCsv(userId, csv, kind, { mapping = null, saveAsTemplate = false } = {}) {
  const rows = parseRows(csv);
  const headerIdx = findBestHeaderRow(rows);

  if (mapping) {
    if (headerIdx < 0) throw bad("Couldn't find a header row in this file");
    const out = applyMapping(rows, headerIdx, mapping, kind);
    let saved = false;
    if (saveAsTemplate) saved = await saveTemplate(userId, { kind, hash: headerFingerprint(rows[headerIdx]), mapping: validateMapping(mapping, rows[headerIdx], kind).mapping });
    return { csv: out, via: "mapping", saved };
  }
  if (recognisedNatively(csv, kind)) return { csv, via: "native" };
  if (headerIdx >= 0) {
    const tpl = await findTemplate(userId, kind, headerFingerprint(rows[headerIdx]));
    if (tpl) return { csv: applyMapping(rows, headerIdx, tpl.mapping, kind), via: "template" };
  }
  throw bad(NEEDS_MAPPING_MSG, 422);
}

const SYSTEM = `You map the columns of a stock-broker export file (India: NSE/BSE equities) to canonical fields.
Reply with ONE JSON object and nothing else: {"mapping": {"<field>": "<exact header text from the file>" or null}}.
Rules: use header texts exactly as given; never use one header for two fields; use null when no header fits; never invent headers.
Sample rows are masked (<num>, <date>, <isin>, <id>) — use them only to tell what a column holds.`;

/**
 * Suggest a mapping. Only headers + masked sample rows are sent to the model.
 * @returns {{ headers:string[], header_row:number, mapping:object, source:"template"|"ai"|"none", fields:object, errors:string[] }}
 */
export async function suggest(userId, csv, kind) {
  const spec = KINDS[kind];
  if (!spec) throw bad(`Unknown import kind "${kind}"`);
  const rows = parseRows(csv);
  const headerIdx = findBestHeaderRow(rows);
  if (headerIdx < 0) throw bad("Couldn't find a header row in this file. Make sure it has a row of column names above the data.", 422);
  const headers = rows[headerIdx].map((h) => String(h ?? "").trim());
  const fields = Object.fromEntries(Object.keys(spec.out).map((f) => [f, { help: spec.help[f], required: spec.required.includes(f) }]));
  const base = { headers, header_row: headerIdx, fields };

  const tpl = await findTemplate(userId, kind, headerFingerprint(rows[headerIdx]));
  if (tpl) return { ...base, mapping: validateMapping(tpl.mapping, headers, kind).mapping, source: "template", errors: [] };

  const key = process.env.ANTHROPIC_KEY;
  if (!key) return { ...base, mapping: {}, source: "none", errors: ["AI suggestions are unavailable on this server — choose the columns yourself."] };

  try {
    const client = new Anthropic({ apiKey: key });
    const resp = await client.messages.create({
      model: MODEL, max_tokens: 700, system: SYSTEM,
      messages: [{ role: "user", content: JSON.stringify({
        file_kind: kind === "statement" ? "holdings statement (quantity + average buy price per stock)" : "tradebook (one row per executed trade)",
        fields: Object.fromEntries(Object.entries(spec.help)),
        headers, sample_rows_masked: maskSampleRows(rows, headerIdx),
      }) }],
    });
    const text = resp.content?.[0]?.type === "text" ? resp.content[0].text : "";
    const parsed = extractJsonObject(text);
    const v = validateMapping(parsed?.mapping, headers, kind);
    return { ...base, mapping: v.mapping, source: "ai", errors: [] };
  } catch (e) {
    console.warn("[import-mapping] suggestion failed:", e?.message);
    return { ...base, mapping: {}, source: "none", errors: ["Couldn't get an AI suggestion — choose the columns yourself."] };
  }
}
