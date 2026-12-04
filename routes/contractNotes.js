/**
 * routes/contractNotes.js — broker contract-note PDF → trades (Python extractor).
 *
 *   POST /api/contract-notes/extract   multipart: file (PDF) [+ password]
 *     → { trade_date, trades, charges, warnings, csv }
 *   `csv` is canonical tradebook CSV: send it to /api/tradebook/preview (as a file) to reconcile & import.
 *   Nothing is written here.
 */
import { Router } from "express";
import multer from "multer";
import { spawn } from "child_process";
import { writeFile, mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { auth, sendError, uploadLimiter, analysisLimiter } from "../lib/auth.js";
import { allowExtensions } from "../lib/uploads.js";
import { tradesToCsv } from "../lib/contractNote.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 }, fileFilter: allowExtensions(["pdf"]) });

function runExtractor(pdfPath, password) {
  return new Promise((resolve, reject) => {
    const script = join(__dirname, "..", "services", "contract_note_service.py");
    const args = [script, pdfPath, ...(password ? [password] : [])];
    const bin = process.platform === "win32" ? "python" : "python3";
    const child = spawn(bin, args, { timeout: 60_000, env: { ...process.env } });
    let out = "", err = "";
    child.stdout.on("data", (c) => { out += c; });
    child.stderr.on("data", (c) => { err += c; });
    child.on("error", (e) => reject(Object.assign(new Error(`Contract-note reader unavailable: ${e.message}`), { status: 503 })));
    child.on("close", (code) => {
      let j; try { j = JSON.parse(out); } catch { return reject(new Error(`Contract-note reader failed: ${(err || out).slice(0, 200)}`)); }
      if (code !== 0 || j.error) return reject(Object.assign(new Error(j.error || "Could not read this PDF."), { status: 422 }));
      resolve(j);
    });
  });
}

router.post("/extract", auth, uploadLimiter, analysisLimiter, upload.single("file"), async (req, res) => {
  let dir;
  try {
    if (!req.file) return res.status(400).json({ error: "Attach the contract note PDF." });
    dir = await mkdtemp(join(tmpdir(), "cn-"));
    const p = join(dir, "note.pdf");
    await writeFile(p, req.file.buffer);
    const extracted = await runExtractor(p, req.body?.password ? String(req.body.password) : "");
    res.json({ ...extracted, csv: tradesToCsv(extracted) });
  } catch (e) { sendError(res, e, e.status); }
  finally { if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {}); }
});

export default router;
