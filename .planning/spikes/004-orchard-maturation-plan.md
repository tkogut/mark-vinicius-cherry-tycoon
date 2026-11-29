# Plan 004: tree maturation, planting and yield that depends on trees (GEO-05, GEO-07, GEO-08, GEO-09)

Status: decided 2026-11-29. **Delegated:** the owner asked for a plan that fixes two holes in the planting mechanics and left the numbers to a consilium (the mediator plus two Opus members, a cautious systems engineer and a bold game designer; one round each, positions below converge). ECON-13 / ECON-21 precedent: balance numbers are Ask First, the owner made the consilium's decision binding. Nothing is implemented yet.

## What is wrong today (verified in code)
- `treeAge` is a **parcel** field, aged +1 every year at the Autumn -> Winter change **for every parcel, planted or not** (`_advanceSeasonInternal`). Age modifier: 0 -> 0%, 1 -> 33%, 2 -> 66%, 3..40 -> 100%, over 40 -> dead.
- **Hole 1.** Infill trees inherit the parcel's age (they never mature) and `plantedTrees` is **not in the yield formula** (`calculateYieldPotential` uses `parcel.size`), so infill planting is a pure cost (50 PLN per tree, 100 PLN per tree to prune) with no yield. The starter's 50 trees on 0.5 ha (a quarter of the 400/ha cap) yield as if the parcel were full. One tree on a bought 1 ha parcel unlocks the full-hectare yield (harvest only checks `plantedTrees > 0`).
- **Hole 2.** An empty parcel ages. Buy, wait three years, plant: full yield at the first harvest.
- Also: `ParcelCard.tsx:69` shows "ready to harvest" only when `treeAge > 4`, while the backend yields from age 1 (GEO-09).
- GEO-05 (wire the tree count into yield) was decided on 2026-07-30 and never built; GEO-06 (25 t/ha placeholder -> 8-12 t/ha) is **deferred and rewritten** below.

## Decisions
1. **Representation: cohorts in a side-table**, the same pattern as `stableParcelFertilizerTypes`. New additive `stable var stableParcelCohorts : [(Text, [(Nat, Nat)])]`: parcel id -> list of (year planted = `seasonNumber / 4`, count); plantings in the same year merge. `CherryParcel` and `Farm` are not changed; no migration (an empty table means every tree is *legacy*).
   - **Legacy trees** = `plantedTrees` minus the sum of the cohorts (clamped at 0), aged by `parcel.treeAge` as today.
   - A cohort's age is `seasonNumber / 4 - yearPlanted` (the same counter as the existing yearly tick).
   - **Hole 2 closed:** the tick increases `treeAge` only when the parcel has legacy trees, so empty and cohort-only parcels do not age.
   - **Death:** at the tick a cohort older than 40 is removed and `plantedTrees` reduced; dead legacy trees are removed and `treeAge` reset (unit-tested only: a live run is 160 turns).
   - **Ghost cohorts:** starter parcel ids are deterministic, so `debugResetPlayer` deletes the cohorts of the player's parcels before it removes the farm; new parcels are checked for an existing entry.
2. **Yield uses mature-equivalent trees (MEq) and a density factor.** `MEq = legacy x ageMod(treeAge) + sum(count x ageMod(cohortAge))`; `d = MEq / size` (per hectare); `D(d) = d / 100` up to the reference density of **100 trees/ha**, then `1 + (min(d, 400) - 100) / 600` (each tree above 100/ha adds 1/6 of a mature tree, capped at **D = 1.5 at 400/ha**). `D` replaces the age term in the multiplication chain (appended in the same position in the TS mirror). The starter (100/ha, age 5) has `D = 1.0`, so its potential stays **9,450 kg** exactly. No legacy floor (the designer's idea): it would keep hole 1's one-tree exploit alive on old parcels, and no live farm is at risk (below).
3. **GEO-06 is deferred, not done.** ECON-21 ties prices to harvest kg (the market scale K), so changing the absolute yield is a price recalibration project: 10 t/ha at 100 trees/ha would give the starter about 2.6 t realised, below K's 5,000 kg floor. It is rewritten as "re-base yield after the economy is re-measured", separate from this plan.
4. **Planting costs 150 PLN per tree** (was 50). Pruning stays 100 PLN per tree (it is optional: it only adds +10 quality). No per-season cap: the Investment phase, cash and the 400/ha cap already limit it. At 50 PLN a tree below the density knee paid back about 30x in one year, so planting was free. Filling the starter to 200 trees costs 22,500 PLN (45% of the starting cash) and adds about 4.7 t of potential: a real choice (infill now, or save for land).
5. **Harvest guard:** harvesting a parcel with `MEq = 0` is rejected ("Trees bear from next season") with no state change. A 0 kg harvest must never reach `recordHarvest`, which would reset K to its 5,000 kg floor.
6. **Organic stays parcel-level** (ECON-24): new cohorts take the parcel's flags and conversion clock, the 0.8 yield modifier applies to the whole parcel, and a mixed-cohort harvest counts each cohort by its own age.
7. **Upgrade safety.** Every Playground deploy mints a new canister (`deploy-playground.yml`, LESSONS), so no farm is upgraded in place today; the plan is still upgrade-safe (additive stable var, empty table = all legacy) and proven with `--upgrade-unchanged`. Parcels with fewer than 100 trees/ha lose yield after the change: intended (it closes the one-tree exploit); the starter is exactly 100/ha.

## What the player sees (potential per year before weather and labour, starter soil: 18.9 t/ha at D = 1)
| Harvest year after planting | Dense 1 ha, 400 trees (150 PLN x 400 = 60k) | Sparse 1 ha, 100 trees (15k) | Starter + 150 infill |
|---|---|---|---|
| 0 (planted this Spring) | 0, harvest rejected | 0 | 9.45 t |
| 1 | 19.9 t (D 1.053) | 6.2 t (33%) | 11.0 t (D 1.165) |
| 2 | 24.1 t (D 1.273) | 12.5 t (66%) | 12.6 t (D 1.33) |
| 3 and later | 28.4 t (D 1.5) | 18.9 t | 14.2 t (D 1.5) |

UI: the parcel card says "200 trees - 50 bearing - 150 young (full in 2 yrs)", a density bar and "Est. 11.0 t now -> 14.2 t at maturity", and shows Ready to Harvest when `MEq > 0` (fixes GEO-09); the planting modal shows the cost with the total, the density after planting, a four-row yield preview for years +0 to +3 and "trees above 100/ha add 1/6 as much"; the parcel details panel gets a cohort table (year planted, count, age, %). A new additive query `getParcelCohorts(parcelId)` serves the cohorts and the legacy count; `dfx generate` after it.

## Acceptance gates (live replica, observed values in the commit message)
1. A fresh farm's potential is **9,450 kg before and after**, and its realised harvest stays inside 5.6-9.7 t.
2. Plant in Spring: that Summer's harvest is rejected and K is untouched; the next Summer equals the table's 1.053 / 0.33 rows to within 1 kg against the TS mirror.
3. Buy a parcel, advance two years without planting, then plant: no instant yield and `treeAge` stays 0 (hole 2). Break the ageing freeze on purpose and this gate must fail.
4. One tree on a 1 ha parcel yields at most 1% of the 400-tree yield (hole 3).
5. Starter + 150 infill gives 9,450 / 11,010 / 12,568 / 14,175 kg for years 0..3 (D 1 / 1.165 / 1.33 / 1.5), to within 1 kg against the TS mirror.
6. Skipping a harvest does not stall ageing; `--upgrade-unchanged` keeps the cohorts; a farm reset leaves no cohorts behind.
7. Death at age 41 is a unit test only (a live run is about 160 turns); stated as skipped on the replica.
8. ROI check: for a 1 ha parcel, 300 extra trees must pay back inside four years at the prices the replica reports; if not, the lever is a crowding quality penalty above 300/ha unless pruned (not built unless this gate fails).

## Rollout (one PR each)
- **PR0, nothing wired:** pure functions (cohort age, `D(d)`, MEq) in `gameLogic.ts` and `game_logic.mo`, parity tests against an independent transcription, with the table above as fixtures.
- **PR1, backend:** `stableParcelCohorts`; `plantTrees` writes cohorts at 150 PLN; the tick (freeze, death); the harvest guard; the yield formula with `D`; `getParcelCohorts`; reset cleanup; `dfx generate`; replica gates 1-7.
- **PR2, frontend:** ParcelCard, PlantingModal, ParcelDetailsPanel, guest mode (150 PLN per tree, cohorts in the guest farm), tests and a harness look.
- **PR3, close-out:** REQUIREMENTS (GEO-05/07/08/09 done, GEO-06 rewritten), a second replica pass on gate 8.

## Out of scope
GEO-06's numbers, repricing pruning, removing or replanting trees, varieties and rootstocks, land caps, a crowding penalty (unless gate 8 fails), sapling sprites, Track B (`main_mainnet.mo`).

## Where the consilium differed and how it was settled
Table name (`stableParcelCohorts`, not `stableTreeCohorts`) and query (`getParcelCohorts`): cosmetic. Legacy floor (designer) vs none (skeptic): none, because it keeps the one-tree exploit on old parcels and the migration risk it protects against does not exist (new canister per deploy). Death: remove cohorts and reduce `plantedTrees` (designer) rather than contribute zero (skeptic), so the count stays honest. Planting cost 150 and pruning 100: both agreed. GEO-06: both deferred. Not verified by anyone: realised prices behind gate 8, the id scheme of bought parcels (the frontend passes `parcel_new_<timestamp>`; the reset cleanup and the entry check cover it), the exact per-tree payback.

## PR1 result (2026-11-29, branch `feat/orchard-pr1-cohorts`, stacked on PR0): backend and the TS mirror
Done: additive `stable var stableParcelCohorts` and helpers; `plantTrees` writes a cohort (year = season / 4) and charges **150 PLN** per tree; `harvestCherries` prices through the new `calculateYieldFromTrees` (the old `calculateYieldPotential` stays for Track B and the cost estimate) and rejects a parcel with no bearing tree with no state change, so K is untouched; the yearly tick ages `treeAge` only for legacy trees and removes dead cohorts and dead legacy trees; `debugResetPlayer`, `initializePlayer` and the two parcel constructors clear cohorts for their ids; additive query `getParcelCohorts(parcelId)` (`ParcelCohorts`, `TreeCohort`); declarations regenerated. `gameLogic.ts`: `calculateYieldBreakdown` takes the cohorts and the season number (its `ageMod` field now carries the density factor); `TREE_PLANTING_COST`; the planting modal and guest mode use it.

**Replica (local, AgentTest farm, Sunny + mitigated weather, Standard labour):**
- Gate 1/2/5, starter + 150 infill planted in Spring 0, harvest kg: year 0 **9,450** (unchanged, the young cohort adds nothing), years 1-3 **7,706 / 8,797 / 9,922**. The parcel was never watered after year 0 (water modifier 0.7), so these are the plan's 11,009 / 12,569 / 14,175 x 0.7 to the kilogram; the TS mirror and the transcription reproduce all four.
- Gate 2, a parcel with only young trees: harvest rejected at age 0 and `K` unchanged (checked after each rejection); next year `P0` (400 trees planted in year 2) paid 12,903, then 15,598, then 18,375 kg, the 0.70 / 0.85 / 1.0 ramp.
- Gate 3 (hole 2): a 1 ha parcel bought in year 0 and left empty for two years, then planted with 400 trees: its `treeAge` stayed 0 throughout and the harvest in the planting year was **rejected**.
- Gate 4 (hole 3): one tree on a purchased 1 ha parcel paid 122 kg at age 3; with 99 more planted and grown to age 3 the same parcel paid 12,250 kg: **0.996%**.
- Gate 6: reset leaves no cohorts (cleared in `debugResetPlayer` and on init); cohorts are a `stable var`, so they survive upgrades by language.
- Guards broken on purpose: planting without a cohort makes the year-0 starter harvest **14,175** instead of 9,450 (hole 1 back); planting as a legacy tree on an empty parcel plus an ageing empty parcel makes the year-2 harvest **15,598** instead of a rejection (hole 2 back).

Not verified: death at age 41 on a replica (unit tests only, as planned); gate 8 (ROI) and the ParcelCard, PlantingModal and guest-mode changes, which are PR2; the owner's reading of `treeAge` on the parcel card, which shows 0 for cohort-only parcels until PR2 (it shows cohorts then).

## PR2 result (2026-11-29, branch `feat/orchard-pr2-ui`, stacked on PR1): the UI and guest mode
**Deviation, found while building it:** `ParcelCard`, `ParcelDetailsPanel` and `FarmGrid` are not mounted anywhere in the app (`FarmGrid` is lazy-imported in `App.tsx` and never rendered); the live orchard is the canvas `ImperialOrchard`. So the plan's "parcel card" items went to what players see: the **orchard info box** and the **planting modal**. `ParcelCard`'s ready-to-harvest test (GEO-09) is fixed anyway (one line, from the yield mirror) so the dead component does not keep a wrong rule; the cohort table in `ParcelDetailsPanel` is not built because nothing shows that panel.

Done: the orchard info box says "N bearing - M young (full crop in k yrs)" (from `parcelTreeSummary`, shown only when some tree is young); the planting modal shows the density after planting and the expected harvest this summer and in the next three years (`plantingPreview`), with the 1/6 note above 100 trees/ha; `useParcelCohortsMap` reads `getParcelCohorts` for every parcel (signed in) or the session store (guest); the yield estimate in `App.tsx` and the skip-harvest count use the cohorts; the guest plants cohorts, and a guest harvest with no bearing tree is rejected, as the canister does. Harness: `?young=N` on the orchard harness; two e2e specs.

Evidence: 15 unit tests (the plan's table through `plantingPreview`: starter + 150 -> 9,450 / 11,009 / 12,568 / 14,175; new 1 ha of 400 -> 0 / 19.9 / 24.1 / 28.4 t; bearing/young split; guest store; wiring), 2 Playwright specs, and a look at the orchard info box in Chromium (screenshot read). Breaking the bearing rule or the guest cohort write fails a test each. Not seen: the planting modal in a browser (it needs providers a harness does not have) and the signed-in flow end to end.

## PR3 result (2026-11-29, docs, stacked on PR2): gate 8 and the close-out
**Gate 8, ROI of 300 extra trees on a 1 ha parcel (replica numbers):** the same purchased parcel paid **12,250 kg** at 100 mature trees and **18,375 kg** at 400 (D 1.5), so 300 extra trees add **6,125 kg a year** at full crop for 45,000 PLN (300 x 150). With the maturity ramp the extra crop is +654 / +3,346 / +6,125 kg in years 1 / 2 / 3 (10,125 kg by year 3). At the retail price of the replica runs (about 7.4 PLN/kg, minus 2 PLN/kg Standard harvest labour = 5.4 net) that is about 55,000 PLN by year 3, so the infill **pays back inside four years**. At the wholesale price (about 3.8 PLN/kg, 1.8 net) it does not: about 18,000 PLN by year 3 and a payback in year 6, which is ECON-20 again (wholesale does not pay), not a flaw of the planting model. The crowding quality penalty was therefore **not built**.

**Status:** GEO-05 (tree count in the yield formula), GEO-07 (cohorts, maturation), GEO-08 (empty parcels do not age) and GEO-09 (ready-to-harvest rule) are done; GEO-06 (re-basing the 25 t/ha placeholder) stays deferred. All eight gates are recorded: 1-6 and 8 on the replica or from its numbers, 7 (death at 41) by unit test only.

**Known and left:** `ParcelCard`, `ParcelDetailsPanel` and `FarmGrid` are dead code (nothing mounts them), so a cohort table is not built; pruning still costs 100 PLN a tree (optional, +10 quality); the guest's cohorts and market counters last for the session; the old `calculateYieldPotential` stays for Track B and the cost estimate and is no longer what harvests use.
