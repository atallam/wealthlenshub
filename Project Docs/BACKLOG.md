# WealthLens Hub — Product Backlog

> Last reviewed: November 2026  
> P0 security items audited — all confirmed resolved, removed from backlog.  
> Items 1 (Mobile PWA) and 5 (MF Overlap) shipped August 2026 and moved to Completed.
> Value Masker (P1 Item 1) shipped August 2026 and moved to Completed; remaining P1 items renumbered.  
> P2 items 5, 6, 7, 11, 12 shipped August 2026 and moved to Completed; remaining P2 items renumbered.  
> All items in the Completed section are live in the codebase.  
> August 2026: Items 1, 3, 6, 7 moved to Won't Do / Deprioritized; remaining items renumbered.
> August 2026: SnapTrade Auto-Sync (P2 Item 3) also moved to Won't Do — SnapTrade is already a live connection.
> August 2026: Embedded Financial News Feed (P3 Item 9) shipped and moved to Completed; Item 10 renumbered to 9.
> August 2026: Financial News Feed upgraded — Indian market RSS sources (ET Markets, Livemint), macro RSS sources (SEBI, ET Economy), and per-stock filter UI added.
> September 2026: Production-readiness review — P0-1, P0-2, P1-1, P1-2 shipped Sep 18; P2-2, P2-4 shipped shortly after. All six moved to Completed (Production-Readiness Fixes, Sep 2026); remaining P2 items renumbered.
> September 2026: Concall Trend Agent, portfolio-wide Concall Calendar, and Concall Insights shipped — moved to Completed (Concall Intelligence Extensions, Sep 2026).
> September 2026: Six items added following a backlog brainstorm — P1 Item 4 (AI Concall Chat via Advisor tool-use), P2-4..P2-6 (YouTube transcript fallback, News-to-Portfolio Impact Agent, Weekly Portfolio Copilot digest), P3 Items 10-11 (LangGraph Portfolio Advisor Agent, Multi-user Goal Tracker).
> November 2026: Backlog cleaned to match the codebase. Removed items whose features no longer exist (Gmail CAS auto-import and its polling/job-store items, GitHub Actions cron alerting — the scheduled jobs and `routes/cron.js` were removed in Oct 2026). Moved CSP headers and the Advisor concall tools to Completed. Portfolio sharing, the Watchlist tab and the Tax tab were also removed from the product. Items below that mention cron, Watchlist, sharing or Kite/Breeze in the Completed section are historical.

> December 2026: Generic Indian cost-basis resolution shipped (phases 0–6, see Completed). Remaining follow-ups added as P1-3; P3 Item 8 (Broker-Native Ledger Reconciliation) is partly delivered by contract-note extraction.

---

## 🟠 P1 — High Value / Near-term

### P1-1 · Recurring Transaction Templates (SIP Automation)
Users manually log every monthly SIP transaction. A recurring-transaction template would:
- Let users define a template (fund, amount, day-of-month)
- Auto-create a pending transaction entry on schedule with a one-click confirm step
- Distinct from Budget2Tab's recurring *detection* — this creates portfolio transactions

### P1-2 · Family Consolidated Tax Report (Excel)
Export a per-member and consolidated LTCG/STCG summary as a multi-sheet Excel workbook formatted for CA filing — including grandfathering calculations and a summary row matching ITR Schedule 112A format.

---

### P1-3 · Cost-basis follow-ups (from the Dec 2026 cost-basis work)
Open items, in rough priority order:
- **Fees in cost basis** — brokerage/STT/GST/stamp duty from contract notes are extracted (`services/contract_note_service.py` returns `charges`) but not yet allocated to trades. Allocate pro-rata to trade value and add to buy cost / subtract from sale proceeds behind a setting.
- **Wire the contract-note UI** — `POST /api/contract-notes/extract` returns canonical tradebook CSV; add an "Upload contract note (PDF)" option to the import modal that sends the CSV through the existing tradebook preview/commit. Needs real broker PDFs to tune header aliases (extractor is layout-agnostic but only self-tested on synthetic tables; scanned notes unsupported).
- **Closed positions** — attach tradebook SELLs to exited/closed holdings so realised gains reach the Tax tab for stocks no longer held.
- **Grandfathering FMV data** — the 31-Jan-2018 FMV is entered per ISIN via `/api/grandfather`; add a UI to enter/confirm it and a bulk loader (exchange bhavcopy for stocks, AMFI for funds). Have a CA verify the rule for your cases (equity MFs, bonus/rights shares).
- **`.xls` tradebooks** — only `.xlsx`/`.csv` are read (the repo uses exceljs); needs a separate reader.
- **Opening rows without a buy date** — currently treated as approximate-date; consider marking "period unknown" like average-cost lots.
- **Corporate-action data source** — Yahoo split events are suggestions only and unverified for NSE/BSE; confirm coverage or add an exchange source. Demergers, rights issues and mergers are not modelled.

## 🟡 P2 — Medium Priority

### P2-1 · YouTube-recording transcript fallback provider
**File:** `lib/concall/providers.js`  
Small/midcap concalls often only get an IR-channel YouTube recording, no PDF transcript — NSE (Cloudflare), BSE, Screener, and Tickertape can all come up empty for these. Add a 5th provider that searches the company's official IR YouTube channel (YouTube Data API v3 — needs `YOUTUBE_API_KEY`) and pulls the public auto-caption track for the most recent earnings-call video.  
**Note:** this is the company's own official video and its own public captions — distinct from, and not to be confused with, scraping a third-party site like Concall.in (whose Terms of Service explicitly forbid that; see the Sep 2026 conversation where that was ruled out).  
**Effort:** Medium — new provider class + caption-fetch helper, no schema changes.

### P2-2 · News-to-Portfolio Impact Agent
**File:** `routes/news.js`, `src/features/NewsTab.jsx`  
The News tab shows a flat chronological feed. Add a per-article relevance pass: for each article tied to a portfolio ticker, ask Claude whether it's likely to move the investment thesis (earnings-relevant, regulatory, management change, competitive threat) and surface a compact impact tag instead of making the user read everything.  
**Pairs naturally with Concall Insights** — same "is my thesis at risk" framing, different data source (news flow vs. quarterly calls).  
**Effort:** Medium — one Claude call per new article batch, cached like the existing 15-min RSS cache.

### P2-3 · Weekly Portfolio Copilot digest
**Prerequisite:** a scheduler — the cron endpoints were removed in Oct 2026, so this needs a new job runner (GitHub Actions schedule or Render cron) first.  
**Files:** new `routes/cron.js` endpoint, reuses `services/ai-tools.service.js`, `lib/concall/trend.js`, `routes/news.js`, `insertNotification()`  
Orchestrate the AI features that already exist per-tab (Overview morning brief, AI Tax Strategy, News, Concall Insights) into one scheduled agent run producing a single weekly digest, delivered via the existing notification centre / email digest infrastructure. Only surfaces sections with something to say — skip tax if nothing changed since last week, skip concall if no signal flipped — rather than always running every sub-agent.  
**Effort:** Medium-High — first genuinely multi-tool orchestration run on a schedule rather than on-demand; a good candidate for the LangGraph experiment below if that's built first.

---

## 🔵 P3 — Nice-to-Have / Research

### 4. NPS (National Pension System) Support
Add NPS as a 14th asset type with Tier-I / Tier-II distinction, contribution tracking, government co-contribution modelling, and 60/40 corpus tax split projection.

### 5. SGBs (Sovereign Gold Bonds) Tracking
SGBs have fixed tenors, semi-annual interest payouts, and premature redemption windows. A dedicated SGB tracker with maturity countdown and interest calendar would surface these clearly.

### 6. EPF / PPF Auto-Import via Setu
Explore whether the Setu AA or UMANG integration can auto-pull EPF balance and passbook, removing the need for manual EPF/PPF updates.

### 7. Alternative Investment Tracking (AIF / PMS)
High-net-worth users may hold AIF or PMS products. Model these as a new asset type with quarterly NAV updates and benchmark comparison.

### 8. Broker-Native Ledger Reconciliation
*(Extraction half shipped Dec 2026 — see P1-3; the discrepancy-report UI remains.)* Compare transactions recorded in WealthLens Hub against broker contract note PDFs to surface discrepancies — missing trades, price differences, or quantity mismatches.

### 9. Collaborative Budget (Shared Budget View)
Portfolio sharing was removed in Oct 2026 (see `migrations/0011_drop_portfolio_sharing.sql`); the Family Budget already attributes spend per family member. A true multi-login shared budget would need a new sharing model so couples or families can view, categorise, and annotate joint expenses together.

### 10. AI Portfolio Advisor Agent — Python/LangGraph microservice
From the original Hub/Pro backlog — never built. A standalone FastAPI service running an actual LangGraph graph (pull holdings → pull Concall Insights + News → reason about cross-holding correlations → produce a cited recommendation), called from `routes/ai.js` the same way `services/cas_casparser_service.py` is already shelled out to for CAS parsing.  
**Distinct from the existing Advisor tool-use loop** (Node + Anthropic SDK directly) — this is explicitly for hands-on multi-step agent-orchestration work in Python, not a replacement for the Advisor tab. Good candidate to also host the Weekly Portfolio Copilot (P2-6) once it exists, since that's the first genuinely multi-tool scheduled orchestration in the app.

### 11. Multi-user Goal Tracker (shared/collaborative goals)
GoalsTab currently models one goal per member with scenario modelling. Extend to shared family goals (e.g. a joint house-down-payment goal) with per-member contribution tracking and a shared progress view, building on the existing portfolio-sharing viewer/editor role infrastructure rather than a new permissions model.

### 12. Upgrade `zod` 3 → 4
`npm audit` flags `zod` < 4.6.6 (memory use on oversized arrays; GHSA-mrhx-c7xc-m3w5). Mitigated today by capping validation at 5,000 rows in `lib/validate.js`, but the real fix is the zod 4 major upgrade (schema API changes — run the validation tests).

### 13. Split the two remaining long parser functions
`lib/parsing/cas.js` and `lib/parsing/bank.js` are each ~350 lines in one function. Left alone deliberately during the Nov 2026 refactor to keep behaviour identical; split when next changing CAS or bank parsing.

### 14. Share grouping logic between the desktop and mobile holdings views
`HoldingsDesktopTable.jsx` and `HoldingsMobileList.jsx` duplicate the grouping and subtotal logic with slightly different groupings. A shared grouping helper would remove the duplication.

---

## 🚫 Won't Do / Deprioritized

These items have been reviewed and deprioritized — either low ROI relative to effort, superseded by other capabilities, or out of current product scope.

### Multi-Currency Portfolio View Toggle *(was P1 Item 1)*
All values are normalised to INR at rest. Users with significant US holdings want to flip the entire dashboard to USD without touching stored data.  
**Reason deprioritized:** The live USD/INR FX rate is already displayed alongside INR values on KPI tiles. Full currency toggle adds significant display complexity across all components for limited incremental value given the India-first user base.

### Plaid Transaction Categorisation Improvement *(was P1 Item 3)*
Auto-categorisation currently relies on keyword rules. An LLM-assisted pass using the transaction description + merchant name would significantly reduce manual recategorisation.  
**Reason deprioritized:** Plaid is US-only and used by a small subset of users. LLM categorisation latency on import would degrade UX. The existing keyword rules cover 80%+ of common merchants adequately.

### Watchlist Price Alerts *(was P2 Item 6)*
The Watchlist tab shows live prices but has no alert capability. Extend the existing holding-alert system to watchlist items so users get notified (email/in-app) when a target price is hit.  
**Reason deprioritized:** The Watchlist feature itself has low engagement relative to the holdings-level alert system already in place. Adding alerts to watchlist items duplicates effort without clear portfolio action tied to the trigger.

### SnapTrade Auto-Sync *(was P2 Item 3)*
SnapTrade sync is currently manual (user triggers it). Add an optional scheduled background sync (every 24 hours) so US brokerage holdings stay current without manual intervention.  
**Reason deprioritized:** SnapTrade is a live connection — `GET /snaptrade/holdings/:accountId` fetches real-time positions directly from the broker on every call. A background cron sync would replicate what the user already gets on demand with no real benefit, and adds unnecessary cron complexity.

### SIP / SWP Return Attribution *(was P2 Item 7)*
XIRR captures the aggregate effect of SIPs but there is no breakdown showing which installments contributed most. A contribution-weighted return view would help users evaluate SIP timing decisions.  
**Reason deprioritized:** XIRR already provides the correct time-weighted return for SIPs. Per-installment attribution is analytically complex, hard to explain to non-finance users, and risks confusion more than insight.

---

## ✅ Completed (Reference)

> These are shipped and live — do not re-add to the active backlog.

### Generic Indian Cost-Basis Resolution (Dec 2026)
- ✅ **Phase 0 — as-of reconcile**: tradebook vs depository holdings compared at the statement date, so a newer tradebook no longer looks like a gap.
- ✅ **Phase 1 — broker holdings statement import** (avg cost): `lib/holdingsStatement.js`, `/api/holdings-statement`; one `BROKER_AVG` lot per holding for units the ledger does not explain; holding period marked unknown (excluded from STCG/LTCG, shown as "Period unknown").
- ✅ **Phase 2 — Cost-basis health panel** on Holdings (exact / approximate / unknown, with fix actions).
- ✅ **Phase 3 — LLM-assisted column mapping** for any broker layout: only headers + masked sample rows go to Claude; mapping rewritten to canonical CSV; templates remembered by header fingerprint (`import_templates`, migration 0036); manual mapping step in the import modal; ambiguous stocks resolvable by the user.
- ✅ **Phase 4 — corporate actions** (`corporate_actions`, migration 0037): splits and bonus issues applied at read time (reversible); fetched events are suggestions the user classifies; Splits & bonus modal.
- ✅ **Phase 5 — grandfathering** (`grandfather_fmv`, migration 0038): cost = max(actual, min(FMV 31-Jan-2018, sale price)) for exact-dated pre-2018 equity lots; lots lacking an FMV are flagged. Needs user-supplied FMVs.
- ✅ **Phase 6 — contract-note extraction** (Python `services/contract_note_service.py`, `/api/contract-notes/extract`): header-keyword table detection, no per-broker templates; output feeds the tradebook pipeline. UI and fee allocation pending (P1-3).
- Migrations to run: `0036`, `0037`, `0038`. `ANTHROPIC_KEY` powers mapping suggestions; `pdfplumber` is needed for contract notes.

### Quality, Security & Structure (Oct–Nov 2026)
- ✅ **Two code audits** (`AUDIT_2026-11.md`): dependency triage (27 → 1 advisory), route auth sweep, two-user ownership tests, upload/analysis rate limits, body validation (zod, log mode), ownership guards on all update-by-id writes, delete-account flow, CSP in report-only mode with `/csp-report`.
- ✅ **CSP headers** (was P2-1) — live in `report-only`; see `ROLLOUT_ENFORCEMENT.md` for flipping to enforce.
- ✅ **AI Concall Chat via Advisor tool-use** (was P1-4) — `get_concall_analysis` and `get_concall_transcript` tools in `routes/ai.js`.
- ✅ **CAS import rewrite** — keyed atomic `apply_cas_snapshot()`, multi-statement files, keep-newest overlap retirement, demat ETFs classified as `IN_ETF` with AMFI-enriched names.
- ✅ **SnapTrade** — atomic per-account replace on sync, fund-description classification for US ETFs / bonds, 401(k) support.
- ✅ **Family Budget** — split transactions across members, per-member category limits, account-alias auto-assignment, essential / discretionary flag.
- ✅ **Fixed deposits** — explicit maturity lifecycle (Renew / Convert / Close), multi-currency FDs, FD ladder planner.
- ✅ **Setu Account Aggregator** — consent flow, webhook, geo-block relay (`tools/setu-relay`).
- ✅ **File-structure refactor** — `App.jsx` 1,019 → ~300 lines; `parsers.js`, `FamilyBudgetTab.jsx`, `providers.js`, `budget.service.js`, `HoldingsTab.jsx`, `StrategyTab.jsx` split into focused modules behind unchanged facades.
- ✅ **Guard rails in CI** — lint with zero warnings, `react/jsx-no-undef` as an error (it would have caught the missing-import crashes), file-size check, Dependabot.

### Production-Readiness Fixes (Sep 2026)
Identified in the Sep 2026 production-readiness review.

- ✅ **P0-1 — Parallelize ISIN resolution in CAS import** — `routes/import.js`  
  **Problem:** Serial `for` loop with `await setTimeout(2000)` between each demat holding — 10 stocks = 20+ s, any CAS with 15+ stocks timed out Render's 30 s request limit.  
  **Fix:** Replaced with `pLimit(8)` parallel worker pool + 25 s hard deadline. Imports `resolveIsinSymbol` from `lib/prices.js`.  
  **Shipped:** Sep 18 2026
- ✅ **P0-2 — Add `/health` endpoint + fix render.yaml healthCheckPath** — `server.js`, `render.yaml`  
  **Problem:** `healthCheckPath: /` caused Render to treat the HTML SPA shell as the health signal — a broken deploy could go undetected.  
  **Fix:** Added `GET /health → {ok: true, ts: Date.now()}` before static middleware. Updated `healthCheckPath: /health` in render.yaml.  
  **Shipped:** Sep 18 2026
- ✅ **P1-1 — Gmail check-now: fire-and-forget + job polling** — `routes/gmail.js`  
  **Problem:** `POST /check-now` awaited `autoImportCASForUser()` synchronously — PDF fetch + casparser can take 2–5 min, well beyond Render's 30 s timeout.  
  **Fix:** Returns `{started: true, job_id}` immediately; runs import in the background via a `pendingJobs` Map; added `GET /gmail/job/:id` for client polling.  
  **Shipped:** Sep 18 2026
- ✅ **P1-2 — Flush-and-fill destructive UX warning in CAS Import modal** — `src/components/modals/CASImportModal.jsx`  
  **Problem:** The replace-count warning (e.g. "42 existing CAS holdings will be replaced") was buried in the same yellow generic warning box as informational notices — users didn't realize the action was destructive.  
  **Fix:** Matching step now splits warnings into two boxes: generic amber box (informational) + distinct orange "🔄 Full Replace — CAS Source" box showing the replace count with explanation. `casReplaceCount` derived locally from warning text.  
  **Shipped:** Sep 18 2026
- ✅ **P2-2 — pLimit extracted to shared `lib/utils.js`** — `lib/utils.js` now owns `pLimit()`; `lib/refresh.js` re-exports it for existing import sites; `routes/import.js` imports it directly from `lib/utils.js`
- ✅ **P2-4 — CAS done screen shows statement date + depository** — `CASImportModal.jsx`: done step now displays `casDepository` (CAMS/CDSL/NSDL/KFin) and `casStatementDate` alongside the success summary

### Concall Intelligence Extensions (Sep 2026)
Three additions on top of the existing per-holding Concall Analysis.
- ✅ **Quarter-over-quarter trend agent** — `lib/concall/trend.js`, `GET /api/concall/:holdingId/trend`  
  Reasons over the structured `concall_analyses` history already stored (no re-fetching transcripts) to produce a trend narrative (IMPROVING/STABLE/DETERIORATING/VOLATILE) with an inflection-point quarter when there is one. 24h in-process cache keyed to the holding's latest analysed quarter. Surfaced in `ConcallPanel.jsx` as a sparkline + narrative card.
- ✅ **Portfolio-wide Concall Calendar** — `lib/concall/calendar.js`, `GET /api/concall/calendar`  
  Deterministic next-concall window estimated from each holding's last analysed quarter + typical India reporting lag, upgraded to a confirmed date when a live BSE board-meeting filing parses cleanly for the 8 holdings due soonest. Bounded by `pLimit` concurrency + a 20s hard deadline; 12h per-user cache.
- ✅ **Concall Insights** — `GET /api/concall/insights`  
  Pure aggregation (no new LLM calls) of latest signal/score across every equity holding, sorted worst-first (BREAKS → CHALLENGES → NEUTRAL → CONFIRMS), flags holdings never analysed.
- **Frontend** — `src/features/calendar/ConcallOutlookCard.jsx`, wired into `CalendarTab.jsx` between the Upcoming card and the Legend card.
- **Explicitly ruled out:** integrating with Concall.in (the third-party AI concall platform) — their Terms of Service prohibit scraping/harvesting, so this was built natively on the existing NSE/BSE/Screener provider chain instead.

### Embedded Financial News Feed (Enhanced)
Shipped August 2026 (was P3 Item 9). Enhanced August 2026 with Indian market RSS sources, additional macro feeds, and per-stock filtering.
- **Backend** — `routes/news.js`; `GET /api/news?tickers=...`; Yahoo Finance news for up to 12 portfolio tickers; RSS feeds added: ET Markets + Livemint (Indian market), RBI + SEBI + ET Economy (macro); regex RSS 2.0 parser; 15-min in-process cache per source; deduplicates, sorts newest-first, returns up to 60 articles; `rssSources` list in response distinguishes portfolio tickers from feed sources
- **Frontend** — `src/features/NewsTab.jsx`; two-row filter UI — Row 1 Market category (All / Indian / US / Macro); Row 2 per-stock chips (All Stocks + one chip per portfolio ticker with articles, colour-coded by market); clicking a ticker filters to that stock only; active filter summary bar with Clear; ticker tag on each card is clickable; `rssSources` set suppresses ticker tags on RSS articles
- **Wiring** — `server.js` mounts `/api/news`; `App.jsx` adds News tab (Newspaper icon) to nav

### Unified In-App Notification Centre
Shipped August 2026 (was P2 Item 5).
- **DB migration** — `migrations/0025_notifications.sql`; `notifications` table with `user_id`, `kind`, `title`, `body`, `url`, `read`, `created_at`; RLS enabled
- **Backend** — `routes/notifications.js`; GET `/api/notifications`, POST `/:id/read`, POST `/read-all`, DELETE `/clear`; `insertNotification()` helper exported for cron use
- **Frontend** — `src/components/NotificationCentre.jsx`; bell icon in desktop header with unread badge; slide-in drawer with mark-read-on-click, Mark-all-read, Clear-read buttons; polls every 60s
- **Cron integration** — `fd-alerts`, `alert-check`, `insurance-reminders`, `goal-milestones` all call `insertNotification()` after sending email

### Dark Mode
Shipped August 2026 (was P2 Item 6).
- **CSS variables** — `src/styles.css`; dark palette under `@media (prefers-color-scheme: dark)` + `[data-theme="dark"]`; explicit light override under `[data-theme="light"]`; uses deep sage dark tones matching the app's editorial design
- **Theme toggle** — Appearance section added in Settings panel; Moon/Sun icon button; theme persisted to `localStorage` under key `wl-theme`; applied via `document.documentElement.dataset.theme`

### Audit Log Date Range Filter & CSV Export
Shipped August 2026 (was P2 Item 7).
- **Date inputs** — `from`/`to` date pickers in `AuditLogPanel.jsx`; wired to existing backend `from`/`to` query params in `routes/audit.js`
- **CSV export** — "Export CSV" button fetches all filtered logs (limit 9999) and triggers browser download via `Blob` + `URL.createObjectURL`; filename includes ISO date

### Goal Progress Milestone Notifications
Shipped August 2026 (was P2 Item 11).
- **Cron endpoint** — `POST /api/cron/goal-milestones` in `routes/cron.js`; scans all portfolios with goals; computes portfolio total value vs `targetAmount`; detects 25/50/75/100% milestone crossings; persists `notified_milestone` back into JSONB so each milestone fires only once
- **Delivery** — Resend email with per-goal milestone cards; web push via `sendPushToUser()`; `insertNotification()` for in-app centre

### Insurance Premium Renewal Reminders
Shipped August 2026 (was P2 Item 12).
- **Cron endpoint** — `POST /api/cron/insurance-reminders` in `routes/cron.js`; queries all INSURANCE holdings with `premium` + `start_date`; computes next premium due date by advancing `start_date` by `premium_frequency` (ANNUAL/HALF_YEARLY/QUARTERLY/MONTHLY) until future
- **Windows** — 7-day and 30-day reminders; skips already-matured policies; Resend email with premium details; `insertNotification()` for in-app centre

### Mobile PWA Enhancements
Shipped August 2026 (was P1 Item 1).
- **Web Push notifications** — `routes/push.js` (VAPID), `src/hooks/usePushNotifications.js`, `public/sw.js` push handler; toggle in Settings; wired into cron alert digest via `sendPushToUser()`
- **Swipe gestures** — `src/components/shared/SwipeableRow.jsx` integrated into HoldingsTab mobile cards
- **Offline write queue** — `src/lib/offlineQueue.js` (IndexedDB); Background Sync in `sw.js`; offline-aware transaction POST in `usePortfolio.js`
- **DB migration** — `migrations/0024_push_subscriptions.sql`; VAPID env vars in `.env.example`

### Value Masker (Privacy Toggle)
Shipped August 2026 (was P1 Item 1).
- **MaskContext** — `src/contexts/MaskContext.jsx`; React context providing `{ masked, toggleMask }`; syncs a module-level `_masked` flag in `utils.js` via `setMasked()` so all format functions respond instantly on re-render
- **utils.js** — Added `MASK = '••••'`, `_masked`, `setMasked()`, `getMasked()`; updated `fmtINR`, `fmtUSD`, `fmtCrINR`, `fmtCrUSD`, `fmtNative`, `fmtCrNative`, `fmtSec`, `fmtCrSec` to return `MASK` when masked; `fmt`/`fmtCr` covered transitively
- **Header toggle** — Eye / EyeOff icon button in desktop header (before Settings); highlights purple (`--accent-2`) when active
- **Mobile more sheet** — Privacy / Show toggle item added before Settings in the `···` more sheet
- **MaskProvider** — wraps `<App />` in `main.jsx`; state is session-only (no persistence — resets on reload)

### Mutual Fund Overlap Analysis
Shipped August 2026 (was P1 Item 5).
- Backend `POST /api/mf/overlap` in `routes/mf.js` — AMFI monthly portfolio disclosures, 7-day cache, pairwise Jaccard + weighted overlap computation
- Frontend `src/features/holdings/MFOverlapPanel.jsx` — auto-appears in HoldingsTab when ≥ 2 MF holdings with scheme codes; expandable pair cards with shared-stock breakdown and "most duplicated stocks" summary

### P0 Security Fixes (audited August 2026 — all pre-existing)
- PAN masking in `casCredentials` — `services/profile.service.js`
- SnapTrade disconnect scoped to removed broker only — `routes/snaptrade.js`
- Per-user AI rate limiting (20 req/min) — `routes/ai.js`
- Transactions `ON DELETE CASCADE` FK — `migrations/transactions_migration.sql`
- `BUDGET_ENCRYPT_KEY` production fail-fast guard — `lib/crypto.js`

### Portfolio Rebalancing Advisor
StrategyTab — target allocation sliders, buy/sell amounts, AI rebalancing explanation.

### Core Platform (shipped at launch)
- Multi-member family portfolio with per-member filtered views
- Live price refresh — Indian stocks, US stocks, MF NAV, FX rates
- XIRR → CAGR → Simple return cascade
- CAS PDF import (NSDL/CDSL), SIP bulk import with historical NAVs
- SnapTrade US brokerage linking; Plaid US bank transaction import
- Setu AA integration (Zerodha Kite and Breeze Connect were later removed)
- 14+ bank CSV/Excel/PDF parsers (ImportHub); Gmail CAS auto-import (6-hourly; removed Oct 2026)
- AI Advisor — agentic tool use, streaming SSE, conversation persistence
- Portfolio Morning Brief (streaming); Per-holding AI Analysis; Concall Analysis
- LTCG/STCG calculator — FIFO lot matching, grandfathering (the Tax tab was removed; the maths now backs the Advisor's tax tool)
- Budget Tracker — AI Spend Insights, Investment Nudge
- Goals Tab — scenario modelling, AI gap analysis
- Watchlist Tab with live price enrichment (removed from the UI)
- Net worth snapshots — 24-month history, Nifty/S&P benchmark
- Dividends, Bonus Shares, Rights Issues, SWP tracking
- Insurance policy tracking; Liabilities panel (true net worth)
- Portfolio sharing (viewer/editor roles; removed Oct 2026); Excel and PDF export
- Holding-level price and return alerts with email digest
- FD maturity alerts (7/30/60 days); Stale holdings nudge
- Calendar Tab with Month Briefing; Members Tab with AI Family Allocation Narrative
- Strategy Tab; Audit Log with AuditLogPanel
- PWA — service worker, install prompt, mobile UX
- AES-256-GCM encryption (PAN, Plaid tokens, budget data)
- Rate limiting + security headers (express-rate-limit, helmet)
- `.env.example` with all env vars documented
