---
phase: 09-ux-ui-deep-overhaul
plan: 09
requirements: [UX-14, UX-06, UX-09]
completed: 2026-11-29
---

# 09-09 summary: owned buildings in the orchard

## What changed

- `frontend/src/config/buildingSlots.ts` (new): `BUILDING_SLOTS`, `BUILDING_SLOT_TILES`, `BUILDING_Y_OFFSET`, the shared `depthKey`, `buildBuildingEntities` (pure, so geometry and composition are unit-testable), and `parseBuildingsParam`.
- `App.tsx`: `orchardBuildingsConfig` beside the machine config, passed as `buildingsConfig`. No phase gate. Removed a dead `Card` import (4 lint warnings).
- `ImperialOrchard.tsx`: optional `buildingsConfig` prop; building entities pushed once for sector 0; one `<img data-building>` render branch; `projectToIso` exported for the tests; the tree depth key now goes through `depthKey`/`TREE_Z_OFFSET` (same value, +2).
- Harness: `?buildings=type:level,...` (default none), shown in the caption.
- Tests: `buildingSlots.test.ts` (12), nine specs in `e2e/orchard.spec.ts`.

## Deviations

1. **Slots are on the NW edge, not N/NE (D-07).** The plan's premise, that the NE border is free, is false with the diamond sector layout: parcel 2 attaches up-right, leaving a 72px lane that carries the bridge. With 2 parcels the buildings landed inside parcel 2's trees (screenshot `d-two`, Autumn). Parcels grow only up-right and down-right, so the NW edge (column -1.5, rows 1, 2.5, 4, 5.5) is never occupied. Both of the owner's reasons survive (rooflines behind the canopy, buildings not buried); the facade faces SW, i.e. along the edge rather than into the farm. This reverses a locked owner decision and needs the owner's eye.
2. Plan test 4 ("slot Y smaller than every planted tile") is geometrically impossible for any sloped edge; replaced by: column < 0, above and left of the planted tile beside it, and outside every neighbour's area.
3. Slot order is northmost first (Warehouse at the top), so X decreases along the NW edge; e2e checks order by Y.
4. 09-05/07/08 not built; not waited for. 09-04's `maxStorageCapacity` check: App already uses it (`maxStorageCapacity(warehouseLevel)`); this plan did not touch that line.
5. Golden Harvester has no building sprite (only a blueprint image): out of scope, not drawn.

## Numbers

- Sprite width 1.4 x `TILE_W` = 134.4px, height by aspect ratio (about 126-137px). Slots 1.5 tiles apart (72px), so neighbours overlap by about half; the front one covers the back one.
- `BUILDING_Y_OFFSET` = 0, verified: alpha bottom margin of the summer sprites is 1.0-1.2% (about 1px). Screenshots consulted: Summer and Winter, 1 parcel; Autumn, 4 parcels.
- Bug found in the browser: a global `img { max-width: 100% }` collapsed the sprite to 0x0 inside the 0px-wide world wrapper (nothing drawn, no error). Fixed with `maxWidth: 'none'`; the e2e size check now guards it.

## Evidence

- `./validate.sh full`: unit, lint (177 warnings, ceiling 180 untouched), typecheck, build, e2e (77 passed), declarations clean.
- Guards broken on purpose: `BUILDING_Z_OFFSET` 1 to 3 failed the unit depth spec and the e2e depth spec (Expected 121, Received 123); key including the level failed 2 unit specs; ignoring `owned` failed 5; reordering slots failed 6; moving a slot to row 1 failed the geometry spec.

## Not verified

- No Playground or real-canister check; mobile widths and zoom/pan with buildings; clipping at the viewport's left edge on narrow screens (layout bounds do not include the buildings).
- The e2e block was not repeated ten times for flakes (one `validate.sh full` run plus two focused runs, all green).
- The occluder check: no building covered a tree, worker or machine in the screenshots, but the row-0 tree canopies partly cover the first slot's sprite (by design, trees at +2). The warehouse L2 is the most hidden.

## Conflict risk with 09-05/07/08

`ImperialOrchard.tsx`: the `staticEntities` memo (new step 6 and its dependency list), the entity render switch (new `building` branch before `perimeter`), the props destructuring line, and the import block. 09-05 (god-rays overlay) and 09-08 (machine gating, `machineWalkers`) edit neighbouring lines. `orchardHarness.tsx` and `App.tsx` (the config and the prop line) are also shared.


## Follow-up 2026-11-29: the south-west edge too (owner's request)
The owner asked to use the south-west edge as well, to put more space between the buildings. Slots 1 and 2 (Warehouse, Cold Storage) stay on the north-west edge (col -1.5, rows 0.5 and 3); slots 3 and 4 (Processing Facility, Social Facilities) stand on the south-west edge (row 8, cols -0.5 and 3), 3.5 tiles apart. Parcels grow up-right (-row) and down-right (+col), so both edges are free whatever the number of parcels (looked at with 1, 2 and 4 parcels in harness screenshots). Tests: the geometry test now asserts the two edges, the neighbour-area test, and a new spacing test (anchors at least one sprite width, 134 px, apart; putting two slots on the same tile fails it). The row-8 buildings face south-west toward the viewer; not looked at on narrow screens or with zoom/pan.
