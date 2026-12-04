/**
 * routes/grandfather.js — 31-Jan-2018 FMV (migration 0038).
 *   GET /api/grandfather  ·  POST /api/grandfather {isin, fmv, note}  ·  DELETE /api/grandfather/:id
 */
import { Router } from "express";
import { auth, sendError } from "../lib/auth.js";
import * as gf from "../services/grandfather.service.js";

const router = Router();
router.get("/", auth, async (req, res) => { try { res.json(await gf.list(req.user.id)); } catch (e) { sendError(res, e, e.status); } });
router.post("/", auth, async (req, res) => { try { res.json(await gf.upsert(req.user.id, req.body || {})); } catch (e) { sendError(res, e, e.status); } });
router.delete("/:id", auth, async (req, res) => { try { res.json(await gf.remove(req.user.id, req.params.id)); } catch (e) { sendError(res, e, e.status); } });
export default router;
