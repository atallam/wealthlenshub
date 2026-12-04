/**
 * routes/importMapping.js — column mapping for broker files with an unrecognised layout.
 *
 *   POST /api/import-mapping/suggest   multipart: file, kind ("tradebook" | "statement")
 *        → { headers, header_row, mapping, source, fields, errors }   (writes nothing)
 *
 * Only the header row and a few masked sample rows are sent to the model (lib/columnMapping.js).
 * The user confirms the mapping in the import modal; it is then sent with preview/commit
 * (and optionally saved as a template for the next file with the same headers).
 */
import { Router } from "express";
import multer from "multer";
import { auth, sendError, uploadLimiter, analysisLimiter } from "../lib/auth.js";
import { allowExtensions } from "../lib/uploads.js";
import { fileToCsv } from "../lib/fileToCsv.js";
import * as mapping from "../services/importMapping.service.js";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: allowExtensions(["csv", "txt", "xlsx", "xls"]),
});

router.post("/suggest", auth, uploadLimiter, analysisLimiter, upload.single("file"), async (req, res) => {
  try {
    const kind = req.body?.kind === "statement" ? "statement" : "tradebook";
    const csv = await fileToCsv(req.file);
    res.json(await mapping.suggest(req.user.id, csv, kind));
  } catch (e) { sendError(res, e, e.status); }
});

export default router;
