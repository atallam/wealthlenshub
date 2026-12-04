/**
 * routes/corporateActions.js — splits & bonus issues (migration 0037).
 *
 *   GET    /api/corporate-actions            → all of the user's actions (confirmed + suggested + ignored)
 *   POST   /api/corporate-actions            → add a confirmed action {isin|symbol, ex_date, kind, ratio_num, ratio_den}
 *   PATCH  /api/corporate-actions/:id        → confirm / ignore / edit (kind, ratio, date, status)
 *   DELETE /api/corporate-actions/:id        → remove
 *   POST   /api/corporate-actions/fetch      → look up splits for held Indian stocks; stored as SUGGESTIONS only
 */
import { Router } from "express";
import { auth, sendError, analysisLimiter } from "../lib/auth.js";
import * as ca from "../services/corporateActions.service.js";

const router = Router();

router.get("/", auth, async (req, res) => { try { res.json(await ca.list(req.user.id)); } catch (e) { sendError(res, e, e.status); } });
router.post("/", auth, async (req, res) => { try { res.json(await ca.create(req.user.id, req.body)); } catch (e) { sendError(res, e, e.status); } });
router.post("/fetch", auth, analysisLimiter, async (req, res) => { try { res.json(await ca.fetchSuggestions(req.user.id)); } catch (e) { sendError(res, e, e.status); } });
router.patch("/:id", auth, async (req, res) => { try { res.json(await ca.update(req.user.id, req.params.id, req.body)); } catch (e) { sendError(res, e, e.status); } });
router.delete("/:id", auth, async (req, res) => { try { res.json(await ca.remove(req.user.id, req.params.id)); } catch (e) { sendError(res, e, e.status); } });

export default router;
