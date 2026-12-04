/**
 * routes/holdingsStatement.js — broker holdings statement (qty + average price) import.
 *
 *   POST /api/holdings-statement/preview   multipart: file (+ member_id)   → plan, writes nothing
 *   POST /api/holdings-statement/commit    multipart: file (+ member_id)   → writes approximate average-cost lots
 *
 * The file is re-uploaded for commit, so the server never trusts client-parsed rows.
 */
import { Router } from "express";
import multer from "multer";
import { auth, sendError, uploadLimiter } from "../lib/auth.js";
import { allowExtensions } from "../lib/uploads.js";
import { auditImport } from "../lib/importLogger.js";
import { fileToCsv } from "../lib/fileToCsv.js";
import { readImportOptions } from "../lib/importOptions.js";
import * as hs from "../services/holdingsStatement.service.js";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: allowExtensions(["csv", "txt", "xlsx", "xls"]),
});

router.post("/preview", auth, uploadLimiter, upload.single("file"), async (req, res) => {
  try {
    const csv = await fileToCsv(req.file);
    res.json(await hs.preview(req.user.id, { csv, ...readImportOptions(req.body) }));
  } catch (e) { sendError(res, e, e.status); }
});

router.post("/commit", auth, uploadLimiter, auditImport("HOLDINGS_STATEMENT"), upload.single("file"), async (req, res) => {
  try {
    const csv = await fileToCsv(req.file);
    const out = await hs.commit(req.user.id, { csv, ...readImportOptions(req.body), filename: req.file.originalname });
    res.locals.importStats = { rowsIn: out.fills_parsed, rowsOk: out.inserted, rowsFailed: out.errors.length };
    res.json(out);
  } catch (e) { sendError(res, e, e.status); }
});

export default router;
