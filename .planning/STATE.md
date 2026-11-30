---
gsd_state_version: 1.0
milestone: v1.0
milestone_name: Playable Release — V1 Parity
current_phase: 09
current_phase_name: ux-ui-deep-overhaul
status: planned
stopped_at: 09-02 (#21), 09-03 (#26), 09-06 (#27) merged; 09-04 (Action Dock) built 2026-11-21, awaiting Playground check and the owner's merge; next is 09-07
last_updated: "2026-11-21T00:00:00.000Z"
last_activity: 2026-11-21
last_activity_desc: PR 0 (#15), the second-brain docs (#16, #18) and the e2e runner pin (#17) merged; owner confirmed the +15% wholesale bonus for 09-02; STATE refreshed
progress:
  total_phases: 13
  completed_phases: 6
  total_plans: 31
  completed_plans: 20
---

# Project State

## Project Reference

See: .planning/PROJECT.md (updated 2026-07-29)

**Core value:** Two pillars, one empire — a player can run the farm loop end-to-end (plant, tend, harvest, sell, compete in auctions and Cherry Festival) AND grow a football-club investment, with no dead levers, silently-broken features, or unexplained mechanics blocking either thread.
**Current focus:** Phase 9 — UX/UI Deep Overhaul. **Planned, re-checked against master on 2026-10-23, zero plans executed yet.** See "Session Continuity" below for the sequence — do NOT run `/gsd-execute-phase 9` as one unattended run.

## Current Position

Phase: 9 — UX/UI Deep Overhaul
Plan: 5 of 9 new plans built (09-09 built 2026-11-29 ahead of 09-05/07/08, PR open; 09-02 merged as #21; 09-03 as #26; 09-06 as #27; 09-04 built, awaiting merge; 09-05, 09-07..09-10 not started; `09-01` is a historical record of already-shipped Aug-2026 work, not part of this run)
Status: **Planned, verified on 2026-09-18, and re-checked on 2026-10-23.** Nothing in this phase has been built; only planning artifacts exist. The 2026-10-23 review found that four plans (09-02, 09-04/09-07, 09-08, 09-10) had picked up defects since they were written, and 09-09 needs a smaller update; PR 0 (#15, merged 2026-11-07) amended the plan text before any code runs.
Last activity: 2026-10-23 — independent readiness review against master; decisions Q1–Q4 taken (see Session Continuity); execution re-sequenced to one PR per plan.

Progress: [██████░░░░░░░] 6/13 phases complete (Phase 1, 1.1, 2, 3, 3.1, 10) — see the "By Phase" table below for exact status per phase.

## Performance Metrics

**Velocity:**

- Total plans completed: 9 (Phase 1: 1, Phase 1.1: 1, Phase 2: 1, Phase 9: 1 unplanned, Phase 10: 5)
- Average duration: not tracked (work ran as a continuous session, not discrete timed plans)
- Total execution time: not tracked

**By Phase:**

| Phase | Plans | Status |
|-------|-------|--------|
| 1. Enhanced Leaderboard & Rankings UI | 1/1 | Complete 2026-07-29 |
| 1.1. Atomic Auth Fix | 1/1 | Complete 2026-07-29 |
| 2. Football Clubs — Restore the Core Pillar | 1/1 | Complete 2026-08-07 |
| 9. UX/UI Deep Overhaul | 1/10 executed (09-01 only, Aug 2026) — 09-02..09-10 fully planned, 0 executed | Planned and verified 2026-09-18, ready to execute — NOT started |
| 10. Quality Infrastructure | 5/5 | Complete 2026-08-06 |

**Recent Trend:**

- Phase 10 delivered 5 stages in one session, each independently verified and committed
- Two phases have now run out of order (10, then most of 9's orchard work). Phase 9's route — ad hoc, driven by the user reviewing live Playground screenshots each round — worked well for visual work and found bugs no test would have (workers inside canopies, paths on the wrong diagonal). It is a poor fit for the rest of Phase 9 (sidebar layout, stat idiom, placeholder boxes), which is why the remainder goes back through a plan.
- Trend: infrastructure work is now unblocking gameplay work rather than trailing it

*Updated after each plan completion*
**Per-Plan Metrics:**

| Plan | Duration | Tasks | Files |
|------|----------|-------|-------|
| Phase 3 P01 | 23min | 3 tasks | 4 files |
| Phase 3 P2 | 27min | 3 tasks | 6 files |
| Phase 3 P4 | ~35min | 2 tasks | 2 files |
| Phase 03 P05 | ~50min | 3 tasks | 5 files |
| Phase 3 P6 | ~2h | 2 tasks | 6 files |
| Phase 03 P07 | ~2h (continuation) | 3 tasks | 13 files |
| Phase 3.1 P01 | 20min | 2 tasks | 2 files |
| Phase 3.1 P02 | 35min | 2 tasks | 2 files |

## Accumulated Context

### Decisions

Decisions are logged in PROJECT.md Key Decisions table.
Recent decisions affecting current work:

- Migration: Removed Antigravity/AGENTS-OS tooling, adopted GSD Core, on branch `feature/gsd-migration` (off `feature/antigravity-v2`, not stale `master`).
- Tooling gap: This session's Agent tool did not recognize the newly-installed `gsd-codebase-mapper` subagent type — codebase mapping was done via `general-purpose` subagents following the same focus/template split. Re-verify native `gsd-codebase-mapper` availability in a fresh session.
- GDD v3: rediscovered `Mark_Vinicius_V1.md` (original concept doc) after a code-only audit (`docs/game-design/CURRENT-STATE-2026-07-29.md`) had wrongly triaged football clubs as a side stub and Cherry Festival as scope creep. Both restored as in-scope per the original dual-pillar design (`docs/game-design/GDD-ONE-PAGER.md`). Roadmap Phases 2-10 rewritten accordingly.
- **Visual direction (2026-07-30/08-03):** Sketch 001 winner "Geometric Brass" (procedural Canvas 2D isometric trees) ported into `ImperialOrchard.tsx`; sketch 002 machines + both worker variants ported into `orchardMachines.ts`. Buildings then deliberately **split off from the procedural approach** onto real illustrated raster sprites (`frontend/public/assets/buildings/`, 4 seasons × 6 sets incl. l1/l2 tiers) — Canvas 2D vector drawing has a hard quality ceiling the mood-board reference does not share, and buildings are a small fixed catalog that needs no per-instance variety. Sketch 003 (building palette) remains unresolved/superseded by that decision.
- **Test architecture (2026-08-06):** four-layer pyramid with the TS↔Motoko parity oracle as the centrepiece, not an afterthought. Lint debt handled with a `--max-warnings` **ratchet** (errors 0 forever, warnings capped — 185 at introduction, 183 since 2026-08-07; the ceiling may only go down) rather than silencing rules. PocketIC evaluated and **rejected** — see `.planning/spikes/001-pocketic-for-backend-tests.md`.
- **Sports Patron scope (2026-08-07):** the GDD addendum opens with "should remain paused until Manager decides to implement it" and specifies a module several times larger than Phase 2's success criteria. User chose a **vertical slice** — clubs, purchases, UI — over the full spec or a further deferral. Ownership modelled as **single-patron** because `Types.FootballClub` carries one `ownerId`/`ownershipPercent` and the GDD frames the player as *the* village benefactor; a multi-shareholder market would need a type change. Club catalogue kept as **code, not stable state**, so the endpoint stays a `query` and upgrades need no migration.

- **Agent instruction layer (2026-08-07):** adopted four patterns from open-mercato's `AGENTS.md` (github.com/open-mercato/open-mercato), narrowed to a solo project: a **Task Router** in `CLAUDE.md` mapping task → files to read; **Always / Ask First / Never** boundary labels replacing prose rules; `.planning/LESSONS.md` as a self-improvement loop (mistakes as rules, seeded from real corrections in this repo's history); and one ordered validation gate, `./validate.sh {fast|full|backend}`, replacing a sequence I reconstructed from memory each time. `agentDocs.test.ts` keeps the layer honest (every route resolves, byte budget, tiers match `package.json`) — verified by injecting a dead route. Explicitly **not** adopted: their PR label taxonomy and QA gates (need a team and a QA reviewer), multi-tenant scoping, monorepo package layout, DI/zod/CrudForm conventions, and the full deprecation protocol (no third-party consumers).

- **Phase order deviation (2026-08-06):** Phase 10 ran before Phases 2–9. Justified in hindsight: its parity/contract layers found real defects inside Phase 3 and Phase 5 territory before those phases started.
- [Phase ?]: ECON-06/07: CompetitorsPanel now reads real productionCapacity (typed AICompetitor, no any); AI archetype naming converged on backend's canonical Marek/Kasia/Hans across gddTemplate.ts, BidModal.tsx (verified, unchanged), and a new uiConventions.test.ts ratchet.
- [Phase ?]: ECON-05: GameLogic.calculateSpoilageRate deleted (dead code, zero call sites); StorageLogic.calculateSpoilage is the sole spoilage system, verified on a live replica (12,400 -> 9,796 kg cherries at Autumn->Winter transition); spoilage-rates.md rewritten against it; a backendHygiene.test.ts ratchet pins exactly one calculateSpoilage* declaration exists.
- [Phase ?]: Checkpoint 03-04: player runner-up trickle persisted via new stable var side-table stableRunnerUpCredits (option B), following the stableClubOwnership precedent, over adding fields to the stable/Candid AuctionContract record (option A) or re-reading the farm mid-method (option C).
- [Phase ?]: ECON-03 (auction runner-up trickle) and ECON-04 (player reputation credit on contract win) are complete in both directions, verified on a live replica including an upgrade-over-real-data proof.
- [Phase ?]: ECON-02: season sale multiplier (D-03: Spring 0.9/Summer 1.15/Autumn 1.0/Winter 0.75) wired into calculateRetailPrice, calculateWholesalePrice, getMarketPrices (now caller-aware), and SellModal.tsx's preview. Discovered backend/game_logic.mo is shared by both Track A and Track B (not per-track), adding 2 new compile errors to Track B's already-broken, CI-excluded state; folds into EOP-01.
- [Phase ?]: Checkpoint 03-06: fertilizer-type persistence via new stable var side-table stableParcelFertilizerTypes (option B), matching plan 03-04's stableRunnerUpCredits precedent, over adding a field to the stable/Candid CherryParcel record (option A) or folding the effect into fertility (option C, already rejected by D-01).
- [Phase ?]: ECON-01 complete: getFertilizerTypeModifier (SyntheticIntensive 1.05x, others 1.0x) validated server-side, persisted per parcel, and applied at harvest; verified on a live replica (8_640 kg standard vs 9_072 kg intensive, ratio exactly 1.05) including an upgrade-over-real-data proof.
- [Phase ?]: ECON-01 fertilizer-type UI: final locked copy Organic-Compatible/Synthetic-Standard/Synthetic-Intensive; organic warning is a caption swap on the existing row, not a second confirm dialog (D-02)
- [Phase ?]: Fixed a real click-propagation bug in ImperialOrchard's radial fertilize picker (self-closed on open) found only via real-browser Playwright verification, not jsdom
- [Phase ?]: Playwright's libnspr4.so environment gate on this machine is fixable without root (apt-get download + dpkg-deb -x + LD_LIBRARY_PATH); recorded in LESSONS.md, non-persistent across sessions
- [Phase ?]: ECON-08 (03.1-01): threaded var remainingForPSF through resolveSeasonAuctions' PSF branch exactly per 03-REVIEW.md CR-01's proposed fix — verified live, combined shortfall moved from 8,000 to 18,000 kg on CR-01's worked example (Export 10,000kg + Industrial 20,000kg required, 12,000kg delivered).
- [Phase ?]: ECON-09 (03.1-02): commitPreSeasonFuture now validates volumeKg == contract.requiredVolumeKg before any fee/state write (validation approach, not parameter removal, keeping Candid signature byte-identical); fee sourced from contract.requiredVolumeKg. Verified live: pre-fix Ok/fee 0 PLN exploit, post-fix all four volume cases (1/20000/0/10000) behave exactly as specified. Phase 3.1 (ECON-08 + ECON-09) now complete.

### Pending Todos

- **Design-token debt (candidate for its own ratchet, measured 2026-08-07):** `frontend/src` has **1018** hardcoded Tailwind colour shades, **271** arbitrary bracket values and **51** raw hex literals in `className`, against **15** uses of `var(--brass-*)`. `docs/game-design/design-tokens.md` declares a brass/copper/ruby/charcoal palette the code effectively ignores. This is the mechanical cause of the "przerażająco mdła kolorystyka" complaint that triggered the sketch-003 detour: the procedural orchard got 25 commits of attention while the HUD around it stayed an ad-hoc mix with no shared grammar. Proposed fix is a second ratchet plus a Boy Scout rule (touch a file → migrate the lines you touched), same mechanism as the lint ceiling. Not started.
- QUAL-04: pay down the lint ratchet (ceiling now **182**, lowered from 185 -> 183 -> 182). Triage the 9 `react-hooks/exhaustive-deps` warnings first — highest risk (stale-closure bugs in the interval-driven orchard components). Never raise the ceiling to make lint pass.
- QUAL-09: port the 11 "healthy" legacy shell scripts to Vitest against an ephemeral dfx replica, then delete the originals and shrink `KNOWN_BROKEN` in `legacyShellScripts.test.ts`.
- QUAL-10: full-journey E2E against an ephemeral local replica (the layer the harness specs deliberately exclude). Needs a deterministic way to neutralise the random weather-event modal.
- QUAL-05b: close the parity loop against a live canister — needs a `debugCalculateYield` query, since `calculateYieldPotential` is internal.
- Phase 9 remainder (reconciled 2026-08-07, was "roadmap says not started"): **UX-08's phase gating** — machines are gated on ownership but not on `currentPhase`, so an owned Shaker drives around in Winter (no `currentPhase` check exists anywhere in the machine path). **UX-06's buildable border zone** — never built; no building renders in the orchard at all. **UX-09 (new)** — place the raster building sprites, which currently exist only in the Marketplace. Plus UX-01..05, the untouched half of Phase 9 that came from the 2026-07-29 screenshot audit.
- Mainnet deploy is broken at the config level (found 2026-08-07, no decision yet): `deploy-mainnet.yml:43` deploys a canister named `backend_mainnet`, which **is not in `dfx.json`** (only `backend`, `frontend`, `internet_identity`). It would fail on the first deploy step. That is also why `main_mainnet.mo` compiling was never noticed — nothing builds it. Re-checked today with `moc --check`: `duplicate field name activeInsurance` (line 261) plus contract type errors (1591). Track B is dead twice over. Not silently breaking CI (manual `workflow_dispatch`, never run), but it is the state of the mainnet path. Folds into EOP-01.

- **LESSONS.md has no room (24,446 of 24,576 bytes, the budget `agentDocs.test.ts` enforces).** Four lessons from the 2026-11-07 session are waiting for space: a `head -N` sample read as the whole output (broken twice, once with a wrong claim about `moc`), a wrong skill path guess, "one precedent" claimed for what is a convention (many `Backlog (...)` rows in REQUIREMENTS), and not checking `gh pr list` before asking where to merge. How to make room (archive older lessons out of the file, rather than raising the budget) is the owner's call.

### Blockers/Concerns

**Flagged defects, deliberately not fixed (all outside the scope they were found in):**

- ~~`ECON-PARITY-01` infrastructure modifier depended on array order~~ → **fixed 2026-10-16** (additive terms summed first, Golden Harvester multiplies last; replica: both purchase orders harvested 8 176 kg). Organic stock now spoils like conventional (`ECON-12`). Track B inherits the `game_logic.mo` change and cannot be verified until EOP-01.
- `GEO-07`: two parcel-purchase methods coexist — `buyParcel` (used) and `purchaseParcel` (never called, and the one `lib/gddTemplate.ts` documents).

**Backend / infrastructure:**

- `backend/main_mainnet.mo` does not compile — pre-existing type errors (`AIStrategyState`, contracts, `baseCapacity`) unrelated to any recent change; this is the EOP-01 drift. **No test workflow may build Track B until EOP-01 is closed**, or it will be permanently red. Verified 2026-08-03 with a temporary local canister. 2026-11-20: 9 type errors; plan 09-02 (UX-05) widens the existing arity error at `main_mainnet.mo:1194` (4 arguments passed since ECON-02, 6 now expected) without adding one.
- dfx version mismatch noted between local/playground (0.24.3) and what CI's mainnet deploy assumes — see `.planning/codebase/STACK.md`, not yet turned into a phase.
- **dfx 0.30.2 is not a drop-in bump (measured 2026-11-20, nothing changed in the repo).** Its bundled moc is 0.16.3; `moc --check backend/main.mo` gives 9 errors (`M0219`, "implicitly transient", at `main.mo` lines 55, 78-81, 158, 163, 171, 2983) where moc 0.13.4 (dfx 0.24.3) gives 0 errors and 5 warnings. Enhanced orthogonal persistence is the default in 0.16.3 per `moc --help`; its effect on stable memory is **not verified**. `validate.sh:72` picks `base` with `head -1` (the 0.24.3 directory today) and would mismatch a newer moc. The dfx version is written in `.dfxversion`, three workflows and about fifteen docs. dfx 0.32.0 deprecates dfx. **Not scheduled; the owner decides** (it is the same decision as moving to icp-cli/mops). Until then `.dfxversion` stays 0.24.3.
- 108 of 697 tracked text files still have CRLF in HEAD. `.gitattributes` (added 2026-08-06) normalizes them as each is next staged — a trickle, not a mass rewrite, but expect inflated diff line counts on first touch of an affected file.

**Resolved since the last STATE update** (kept briefly for continuity):

- ~~No `npm test` script, no ESLint config, unused Playwright~~ → all three done (QUAL-01/02/03). Note the ESLint situation was *worse* than recorded: there was no config file at all, so `npm run lint` errored out rather than being a no-op.
- ~~`useAuth.test.tsx` fails 5/6~~ → rewritten, 14 passing. A `QueryClientProvider` wrapper alone was insufficient: the assertions had also gone stale against `AuthProvider`'s auto-login bypass.
- ~~`execution/tests/*.sh` (21 scripts) drifted~~ → measured properly: **23** scripts, **12** call removed methods (`advanceSeason` ×9, `getLeaderboard` ×2, `debugSetHansStorage` ×2) and **10** had CRLF. All CRLF fixed; the broken set is now pinned by a ratchet test so it cannot grow.
- ~~UX/UI overhaul scoped but not started~~ → partially delivered (see Pending Todos, Phase 9 bookkeeping).
- ~~`MAINT-02` repair pricing made servicing a losing move~~ → **fixed 2026-08-07**. The flat 500/level fee could never pay back for 6 of the 8 priced asset types (the break-even is 0.8x spec upkeep per year, i.e. spec > 625 — so Tractor was negative too, correcting the figure first recorded). Repair now costs half the accumulated wear, which makes the trade identical for every asset type and independent of level; assets at spec cost nothing instead of a 500 fee for a no-op. Verified on a live replica (Sprayer 312 -> 240 for 36 PLN, second call free).
- ~~`MAINT-01` Maintenance phase has no player action~~ → **fixed 2026-08-07**, but the premise was false: `inspectAndRepair` was a broken lever, not an unwired working method. It advertised "Degradation prevented." while no degradation existed, and really overwrote `maintenanceCost` with `level * 100` — a field that IS charged every season, so it was a permanent upkeep exploit (Shaker L1 1200 → 100). Now backed by real wear (`degradeMaintenance`, +10%/season, capped at 2x spec) with repair resetting to spec, wired to a UI card that states the actual numbers. Verified on a live replica.
- ~~`AUTH-02` Atomic Auth violated on the restored-session path~~ → **fixed 2026-08-07**. Guard added; the `it.fails()` placeholder replaced by symmetric assertions across all three entry paths plus a `{network} × {alreadyAuthenticated}` matrix test. Verified by reverting the guard (2 tests fail, naming the combination). Severity was latent, not live: `createBackendActor` never actually returns null today.

### Roadmap Evolution

- Phase 3.1 inserted after Phase 3: Pre-Season Future Integrity Fixes (ECON-08, ECON-09) — found by Phase 3's code review, unrelated to ECON-01..07 (URGENT)

## Deferred Items

| Category | Item | Status | Deferred At |
|----------|------|--------|-------------|
| Backend | EOP migration for `main_mainnet.mo` | Deferred (v2, EOP-01) — now also blocks Track B in CI | 2026-07-29 |
| Testing | PocketIC / `@dfinity/pic` for canister tests | Deferred — hard version incompatibility, see spike 001 | 2026-08-06 |
| Feature | Map expansion beyond Opole | Deferred (v2, MAP-01) | 2026-07-29, GDD v3 |
| Feature | Multiplayer / ICP tokenomics / NFT / DAO | Deferred (v2, CHAIN-01/02) | 2026-07-29, GDD v3 |
| Feature | Seed breeding, crop diversification, sabotage, processing, full Eco-mode detail | Deferred (v2, SIM-01..05) | 2026-07-29, GDD v3 |

Note: Sports Patron is **no longer deferred** — promoted to active Phase 2 per GDD v3.

## Session Continuity

Last session: 2026-11-21
Stopped at: 09-02, 09-03, 09-06 merged; 09-04 built on `feat/09-04-action-dock` (PR awaiting Playground check and the owner's merge). Next: 09-07 (BidModal gauges; flips the tube-gauge ratchet).

**Do not run `/gsd-execute-phase 9` as one unattended run.** Execute the items below one at a time, each on its own branch from a freshly fetched master, each ending in a PR that **the user merges** (every merge to master auto-deploys Playground; no standing merge permission has been given).

### What landed on master since the plans were written (2026-09-18)
`UX-12` (the orchard radial menu gates on the game phase; `ImperialOrchard` takes a required `currentPhase` prop; the harness takes `?phase=`, default `Growth`), `ECON-REBALANCE` (fertilizer cost/limit/organic rule), `ECON-12` (organic cherries spoil), `ECON-PARITY-01` (order-independent infrastructure modifier), `DEPLOY-01` (a deployed build knows its network), `QUAL-12/13/14` (e2e hardening: picker label width, tile-click flake, proxy noise), the build badge `<version> · <sha>`, tag `v0.9.0` and a CHANGELOG entry. The earlier "~53 unpushed commits" warning is obsolete: master equals origin/master.

### What landed on master since 2026-10-23
- **#15** (2026-11-07): PR 0, the amended Phase 9 plans and the 2026-10-23 STATE.
- **#17**: the e2e job is pinned to `ubuntu-24.04`. `ubuntu-latest` had become `ubuntu-26.04`, which Playwright 1.60 cannot install chromium on (support arrived in 1.61); the nightly run was red from at least 2026-11-01 and is green again (checked 2026-11-20). Bumping `@playwright/test` to >= 1.61 and dropping the pin is open and not scheduled.
- **#16, #18**: the owner's second-brain digests (`docs/second-brain/`, the `os-publish-knowledge` skill in `.claude/skills/`) and the CLAUDE.md rules for them. `.claude/skills/` now exists in the repo.

- **#19, #20, #21, #22, #23** (2026-11-20/21): skills and STATE hygiene, 09-02 (UX-05), ECON-13, and the backend concurrency fix. **#24, #25**: QUAL-15 backlog entry; `validate.sh` takes moc's base library from the active dfx. The dfx 0.30 spike (`spike/dfx-0.30`, not for merge, note `.planning/spikes/002-dfx-0.30-migration.md`) found that no source compiles under both toolchains and that the classic-to-EOP upgrade needs an explicit irreversible flag; a reviewer subagent recommended deferring the migration until a trigger (first long-lived canister or mainnet decision, a CI failure on 0.24.3, or Phase 9 closing).

### Decisions taken on 2026-11-20
- **09-02:** the owner confirmed the **+15% ProcessingFacility wholesale bonus**, in answer to a direct question ("Tak"). This replaces the indirect trail (D-05 in `09-CONTEXT.md`, and the 2026-10-23 decision taken by delegation); no balance number changes.
- **ECON-13 (decided by delegation, binding at the owner's word):** wholesale uses the real average quality instead of the hardcoded 60; the Sell preview is labelled an estimate excluding regional saturation; an exact canister quote (`quoteSale`) is ECON-14, after Phase 9. Rationale given: no real players, small effect (-5.7% to +3.8%), no Candid change now.
- Not a decision, a check: on 2026-11-20 a local replica on dfx 0.24.3 was started, pinged and `dfx deploy backend` succeeded from a clean `master` worktree, so the 09-02 replica proof can be reproduced on the current toolchain. The dfx question stays open (see Blockers/Concerns).

### Decisions taken on 2026-10-23
The user delegated these to an independent Opus review in their own words ("zdecydował za mnie"); they are recorded here so the trail stays honest.
- **Storage gauges (09-04):** strip the undocumented `+15` / `+5`; Reserves becomes a Bar Meter on real warehouse capacity, `maxStorageCapacity(level) = (level + 1) * 10000` (the figure the orchard silo already uses), summing conventional and organic stock; **Organic becomes a kg Metric Badge** (organic stock has no capacity anywhere in the model, so a meter would mislead). `maxStorageCapacity` moves from 09-07 into 09-04; 09-07 consumes it.
- **ProcessingFacility (09-02):** the **+15% wholesale bonus stays**, exactly as D-05 locked it (no number changes). Known balance note, not a defect: payback is roughly 13–20 game years at 100,000 PLN + about 1,000 PLN upkeep per year, and the bonus is worthless to retail sellers. To see ~5 years the bonus would need to be roughly +45–60%, which is a different design for the user to decide.
- **Shared formula (09-02):** add a pure `calculateWholesalePrice` to `frontend/src/lib/gameLogic.ts` (same arguments as the Motoko function, including `hasProcessingFacility`); `SellModal` and `economyParity.test.ts` import it. SellModal's other differences from the backend (real average quality vs the backend's hardcoded 60; no saturation multiplier) are recorded as known defects, not fixed there.
- **Delivery:** one PR per plan for 09-02, 09-04, 09-09, 09-10; 09-03 pairs with 09-06 and 09-05 with 09-07. Every PR that changes rendered UI gets a pre-merge Playground check from its branch: `gh workflow run deploy-playground.yml --ref <branch>`, deploy time and canister ID from **that run's log**, hard-reload, badge SHA must match, a checklist written in advance. 09-02's backend behaviour is proven on a local replica only. **The user merges every PR.**

### Sequence
| # | Branch | Contents | Stop |
|---|---|---|---|
| 0 | `docs/phase9-replan` | this file + amended plan text for 09-02, 09-04, 09-07, 09-08, 09-09, 09-10 | **done, #15 merged 2026-11-07** |
| 1 | 09-02 | +15% wholesale, shared `calculateWholesalePrice`, replica proof | **done, #21 merged 2026-11-20** |
| 2 | 09-03 + 09-06 | running-costs states; sprite resolver | **09-03 done (#26, live-checked on Playground)**; 09-06 **done (#27)** |
| 3 | 09-04 | Action Dock, Bar Meter / Metric Badge, `maxStorageCapacity` | **built 2026-11-21 (#28), awaiting Playground check and merge** |
| 4 | 09-07 | bid-modal meters, `EmeraldGauge` deleted | user merges |
| 5 | 09-05 | orchard lighting, particle layer | user merges |
| 6 | 09-08 | machine phases | user merges |
| 7 | 09-09 | building slots (UX-14) | **built 2026-11-29, PR open, awaiting Playground check and merge**; built before 09-05/07/08, so the entity loop in `ImperialOrchard.tsx` may conflict with them |
| 7b | UX-16 aprons | lawns and access roads on the outer edges of every parcel, **built 2026-11-29, PR stacked on the 09-09 PR (base `feat/ux-14-orchard-buildings`), awaiting merge**; touches the entity loop and the render switch in `ImperialOrchard.tsx` like 09-09 |
| 8 | 09-10 | building mode in the dock | user merges |
| 9 | `docs/phase9-close` | verification and bookkeeping; no version bump (v1.0 is not closing) | user merges |

Order differs from the plans' waves on purpose: 09-02 first and alone (the only backend and Ask First item); 09-03 leaves wave 1 (its blocking checkpoint would stall a parallel wave); 09-07 before 09-05; 09-06 ships with 09-03 because only 09-09 needs it.

### Things a resuming agent should know
- Read `.planning/phases/09-ux-ui-deep-overhaul/09-CONTEXT.md` first (decisions D-00 through D-13); do not re-litigate them.
- `09-VALIDATION.md` frontmatter still says `status: draft` / `nyquist_compliant: false` / `wave_0_complete: false`; expected until Wave 0 test scaffolding runs.
- Every `game_logic.mo` change (09-02) ships in the same commit as its `gameLogic.ts` mirror plus an `economyParity.test.ts` extension, verified on a live replica with observed values in the commit message. 09-02 also leaves `main_mainnet.mo` (Track B) one more compile error behind; recorded under EOP-01.
- Playground canisters are ~20 minute leases and run status can lag during a GitHub incident: take the deploy time from the log, check right after the deploy, hard-reload before judging (`.planning/LESSONS.md`).
- New e2e specs that click orchard tiles must use `openRingOnTile` (QUAL-13) and be judged by full `CI=1` runs counting "flaky" entries.

Resume file: this section, then `.planning/ROADMAP.md` → Phase 9 and `09-CONTEXT.md`.
