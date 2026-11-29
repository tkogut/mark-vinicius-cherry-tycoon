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
