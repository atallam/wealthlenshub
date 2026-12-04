/**
 * lib/fileToCsv.js — turn an uploaded broker file (csv / txt / xlsx) into CSV text.
 * Shared by the tradebook and holdings-statement import routes.
 */
import { xlsxBufferToCSV } from "./parsers.js";

export async function fileToCsv(file) {
  const fail = (msg) => { const e = new Error(msg); e.status = 400; return e; };
  if (!file) throw fail("No file uploaded");
  const ext = file.originalname.split(".").pop().toLowerCase();
  if (ext === "csv" || ext === "txt") return file.buffer.toString("utf8");
  if (ext === "xlsx") return xlsxBufferToCSV(file.buffer);
  if (ext === "xls") throw fail("Legacy .xls isn't supported — open it in Excel, save as .xlsx or .csv, and retry.");
  throw fail("Upload a .csv or .xlsx file");
}
