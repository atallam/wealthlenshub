/**
 * routes/tradebook.js — broker tradebook import (exact cost basis for demat stocks).
 *
 *   POST /api/tradebook/preview   multipart: file (+ member_id)   → reconciliation, writes nothing
 *   POST /api/tradebook/commit    multipart: file (+ member_id)   → inserts new orders (idempotent)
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
import * as tb from "../services/tradebook.service.js";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: allowExtensions(["csv", "txt", "xlsx", "xls"]),
});

router.post("/preview", auth, uploadLimiter, upload.single("file"), async (req, res) => {
  try {
    const csv = await fileToCsv(req.file);
    res.json(await tb.preview(req.user.id, { csv, ...readImportOptions(req.body) }));
  } catch (e) { sendError(res, e, e.status); }
});

router.post("/commit", auth, uploadLimiter, auditImport("TRADEBOOK"), upload.single("file"), async (req, res) => {
  try {
    const csv = await fileToCsv(req.file);
    const out = await tb.commit(req.user.id, { csv, ...readImportOptions(req.body), filename: req.file.originalname });
    res.locals.importStats = { rowsIn: out.fills_parsed, rowsOk: out.inserted, rowsFailed: out.errors.length };
    res.json(out);
  } catch (e) { sendError(res, e, e.status); }
});

export default router;
