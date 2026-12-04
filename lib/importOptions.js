/**
 * lib/importOptions.js — read and validate the optional fields the import modal sends
 * with a tradebook / holdings-statement preview or commit (multipart text fields).
 *
 *   member_id    restrict matching to one family member
 *   mapping      JSON { field: "File Header" }       (unknown layout, confirmed by the user)
 *   save_template "1" to remember that mapping for the next file with the same headers
 *   resolutions  JSON { "<instrument key>": "<holding id>" }   (user-resolved unmatched / ambiguous stocks)
 */
const parseObj = (raw) => {
  if (!raw) return null;
  try { const o = typeof raw === "string" ? JSON.parse(raw) : raw; return o && typeof o === "object" && !Array.isArray(o) ? o : null; } catch { return null; }
};
const onlyStrings = (o, max = 200) => {
  if (!o) return null;
  const out = {};
  for (const [k, v] of Object.entries(o).slice(0, max)) if (typeof v === "string" && v) out[String(k).slice(0, 80)] = v.slice(0, 120);
  return Object.keys(out).length ? out : null;
};

export function readImportOptions(body = {}) {
  return {
    memberId: body.member_id || null,
    mapping: onlyStrings(parseObj(body.mapping)),
    saveAsTemplate: body.save_template === "1" || body.save_template === true,
    resolutions: onlyStrings(parseObj(body.resolutions)) || {},
  };
}
