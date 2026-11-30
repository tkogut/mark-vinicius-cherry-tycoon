// Where the player's owned buildings stand in the orchard (UX-14 / plan 09-09).
//
// Fixed, type-keyed slots on the parcel's North-West and South-West borders (the plan said North / North-East;
// see BUILDING_SLOT_TILES for why that edge could not be used; the owner then asked for the
// South-West edge too, to put more space between the buildings). The owner's own rationale
// for the edge, verbatim, because it explains a constraint that is invisible from the code:
//
//   "Wszystkie wygenerowane assety... mają rzut 3/4 skierowany fasadą i drzwiami w stronę
//    South-West... stałe sloty budowlane muszą znajdować się wyłącznie na północnej /
//    północno-wschodniej krawędzi... Zapobiegnie to również zasłanianiu sadu przez wysokie
//    dachy budynków."
//
// The sprites face South-West, so a building on the North/NE edge turns its front into the
// farm and keeps its tall roofline off the canopy.
//
// The slots are TYPE-keyed, not purchase-ordered (D-13): a player who buys them in reverse sees
// the same layout. The order matches the Marketplace's card order (Warehouse, Cold Storage,
// Processing Facility, Social Facilities) so the two screens agree.
//
// Buildings are drawn once per farm, on the first sector, because infrastructure is farm-level
// state in `Types.PlayerFarm`, not a per-parcel property.

import { buildingSpriteSrc, type BuildingSpriteType } from '@/lib/buildingSprites';

export type BuildingSlotKey = BuildingSpriteType;

/** Fixed slot order: slot 1 first. Never derived from purchase order. */
export const BUILDING_SLOTS: readonly BuildingSlotKey[] = [
    'warehouse',
    'coldStorage',
    'processingPlant',
    'socialFacilities',
];

/**
 * Tile coordinate of each slot.
 *
 * DEVIATION from plan 09-09 / D-07, found in a real viewport: the plan put the slots on the
 * NORTH-EAST edge (row -1). With two or more parcels that edge is occupied: parcel 2 attaches
 * UP-RIGHT of parcel 1 (see `sectorOrigin`), leaving only a 72px lane (SECTOR_GAP) that holds
 * the bridge, so the buildings landed inside parcel 2's trees and vanished. The owner's two
 * reasons for the north edge still hold on the NORTH-WEST edge, which no parcel ever occupies
 * (parcels grow up-right and down-right only): the rooflines sit behind the canopy, never over
 * it, and the buildings are not buried. Column -1.5 is one tile and a half outside the planted
 * grid (cols 0-4), clear of the perimeter and of every tree canopy. Rows run down-left along
 * that edge, slot 1 at the top (northmost), 1.5 tiles apart because the sprites are wider than
 * one tile.
 */
export const BUILDING_SLOT_TILES: Record<BuildingSlotKey, { row: number; col: number }> = {
    // North-west edge: the two big stores, slots 1 and 2. Col -2.25, not the original -1.5: UX-16's road runs
    // along the grid edge and the sprites' base overlapped it (the owner saw it). -2.25 is the nearest quarter
    // tile that leaves 6 px of lawn between the base and the kerb (footprintClearance in config/orchardGround.ts).
    warehouse: { row: 0.5, col: -2.25 },
    coldStorage: { row: 3, col: -2.25 },
    // South-west edge: slots 3 and 4. The owner moved both along the south-east axis (+1 col from the original
    // {8, -0.5} / {8, 3}) and then toward the road; row 7 still overlapped the kerb, so row 7.5, the nearest half
    // tile that keeps 6 px of lawn between the base and the road. The four buildings stay spread over two edges.
    processingPlant: { row: 7.5, col: 0.5 },
    socialFacilities: { row: 7.5, col: 4 },
};

/** Sprite width as a multiple of the tile width, so the footprint follows the tile geometry. */
export const BUILDING_WIDTH_IN_TILES = 1.4;

/**
 * Ground-line compensation, px at the rendered size. The raster art has a transparent margin
 * below the building, so without this the sprite floats ("wygląda jakby lewitowali", see
 * LESSONS.md). Calibrated in plan 09-09: the alpha channel of all six sprite folders (summer art)
 * leaves a 1.0-1.2% bottom margin, about 1px at the rendered size, and the Playwright screenshots
 * show every building standing on its own plinth with no visible gap. 0 is the verified value,
 * not a placeholder.
 */
export const BUILDING_Y_OFFSET = 0;

/** Type offsets of the shared depth key (see LESSONS.md: continuous projected Y). Soil 0 < building 1 < tree 2. */
export const BUILDING_Z_OFFSET = 1;
export const TREE_Z_OFFSET = 2;

/** The shared depth key: sector, then continuous projected y, then the entity type's offset. */
export const depthKey = (sector: number, y: number, typeOffset: number) =>
    sector * 100000 + Math.round(y * 10) + typeOffset;

export interface OwnedBuilding { owned: boolean; level: number }
export type OrchardBuildingsConfig = Record<BuildingSlotKey, OwnedBuilding>;

export interface BuildingEntity {
    type: 'building';
    /** Keyed by building type only, never by a purchase counter: an upgrade swaps `src` in place. */
    key: string;
    buildingType: BuildingSlotKey;
    x: number;
    y: number;
    src: string;
    zIndex: number;
}

/** One entity per OWNED type, in fixed slot order. Unowned types produce nothing (no placeholder). */
export function buildBuildingEntities(
    config: Partial<OrchardBuildingsConfig> | undefined,
    season: unknown,
    project: (row: number, col: number, sector: number) => { x: number; y: number },
    sector = 0,
): BuildingEntity[] {
    if (!config) return [];
    const out: BuildingEntity[] = [];
    for (const buildingType of BUILDING_SLOTS) {
        const b = config[buildingType];
        if (!b || !b.owned) continue;
        const tile = BUILDING_SLOT_TILES[buildingType];
        const { x, y } = project(tile.row, tile.col, sector);
        out.push({
            type: 'building',
            key: `building-${buildingType}`,
            buildingType,
            x,
            y,
            src: buildingSpriteSrc(buildingType, season, b.level),
            zIndex: depthKey(sector, y, BUILDING_Z_OFFSET),
        });
    }
    return out;
}

/** Parses the harness `buildings` parameter: "warehouse:2,socialFacilities:1". Unknown types are ignored. */
export function parseBuildingsParam(raw: string | null): Partial<OrchardBuildingsConfig> {
    const out: Partial<OrchardBuildingsConfig> = {};
    for (const part of (raw ?? '').split(',')) {
        const [type, lvl] = part.split(':');
        if ((BUILDING_SLOTS as readonly string[]).includes(type)) {
            const level = Math.max(1, Number(lvl ?? 1) || 1);
            out[type as BuildingSlotKey] = { owned: true, level };
        }
    }
    return out;
}
