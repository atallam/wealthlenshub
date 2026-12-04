/**
 * services/grandfather.service.js — 31-Jan-2018 FMV for grandfathering (migration 0038).
 * Missing table / no FMV => no adjustment (lots flagged needs_fmv instead). FMVs are entered or confirmed by the user.
 */
import { randomUUID } from "crypto";
import { supabase } from "../lib/db.js";
import { confirmedActions } from "./corporateActions.service.js";
import { fmvInTodaysUnits } from "../lib/grandfather.js";

const bad = (m, status = 400) => { const e = new Error(m); e.status = status; return e; };

export async function list(userId) {
  const { data, error } = await supabase.from("grandfather_fmv").select("id, isin, fmv, status, source, note").eq("user_id", userId);
  return error ? [] : (data || []);
}

/** { fmv } for opts.grandfather, or undefined when nothing is on file. */
export async function grandfatherOpts(userId, holding) {
  const rows = await list(userId);
  if (!rows.length) return undefined;
  // Callers' holding rows don't always carry ISIN / ticker — load them.
  const { data: h } = await supabase.from("holdings").select("isin, ticker").eq("user_id", userId).eq("id", holding.id).maybeSingle();
  const fmv = fmvInTodaysUnits(h || holding, rows, await confirmedActions(userId));
  return fmv > 0 ? { fmv } : undefined;
}

export async function upsert(userId, { isin, fmv, note }) {
  isin = String(isin || "").trim().toUpperCase();
  fmv = Number(fmv);
  if (!/^IN[EF][A-Z0-9]{9}$/.test(isin)) throw bad("Enter a valid ISIN.");
  if (!(fmv > 0)) throw bad("Enter the 31-Jan-2018 price.");
  const { error } = await supabase.from("grandfather_fmv").upsert({ id: "gf_" + randomUUID().replace(/-/g, "").slice(0, 16), user_id: userId, isin, fmv, note: note || null, status: "confirmed", source: "user" }, { onConflict: "user_id,isin" });
  if (error) throw bad(error.message, 500);
  return { ok: true };
}

export async function remove(userId, id) {
  const { error } = await supabase.from("grandfather_fmv").delete().eq("user_id", userId).eq("id", id);
  if (error) throw bad(error.message, 500);
  return { ok: true };
}
