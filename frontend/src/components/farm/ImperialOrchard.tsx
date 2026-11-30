import React, { useMemo, useState, useEffect, useRef } from 'react';
import { cn } from "@/lib/utils";
// UX-10: icons are lucide SVGs, never emoji. Emoji render as tofu boxes (▯) on
// any client without an emoji font — confirmed on the 2026-08-07 Playground
// deploy, where the orchard info box read "▯ 50 trees".
import {
    Trees, MapPin, Sprout, Droplets, Scissors, Leaf, Cherry, ScrollText, FlaskConical,
    Plus, Minus, X,
} from 'lucide-react';
import { drawGeometricBrassTree, drawGroundDecor, drawPathTile } from './geometricBrassTree';
import { drawModernTractor, drawPrecisionSprayer, drawMechanicalShaker, drawBranchPruner, drawWorkerSturdyFacet, drawWorkerDynamicStride } from './orchardMachines';
import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import {
    buildBuildingEntities, depthKey, TREE_Z_OFFSET, BUILDING_WIDTH_IN_TILES, BUILDING_Y_OFFSET,
    type OrchardBuildingsConfig,
} from '@/config/buildingSlots';
import { orchardGround, roadPieces, rectCorners, GROUND_Z, type Apron, type RoadPiece, type TilePoint } from '@/config/orchardGround';
import { BUILDING_SLOTS, BUILDING_SLOT_TILES } from '@/config/buildingSlots';
import { drawApron, drawRoads, drawSpur } from './orchardGroundArt';
import { FertilizerTypeMenu } from './FertilizerTypeMenu';
import { FertilizerType } from '@/lib/gameLogic';
import { isActionAllowed, type GameAction, type SeasonPhase } from '@/config/phaseConstants';
import { parcelTreeSummary, organicConversionStatus } from '@/lib/gameLogic';

interface ImperialOrchardProps {
    parcels: any[];
    season: any;
    hiredLabor?: any;
    county?: 'Nyski' | 'Brzeski' | 'Opolski' | string;
    // ECON-01 (plan 03-07): optional third parameter carries the picker's
    // selection. parcelId stays nullable — some existing dispatch paths pass
    // null (e.g. 'select' on background click).
    onAction: (action: 'water' | 'prune' | 'fertilize' | 'harvest' | 'plant' | 'select' | 'organic', parcelId: string | null, fertilizerType?: string) => void;
    // hasHarvesters existed already (wired but never read); hasTractor/hasSprayer/hasPruner
    // are new — added 2026-08-03 alongside the Geometric Brass machine models (sketch 002).
    // All optional/undefined-safe so existing callers that only pass hasHarvesters keep working.
    automationConfig?: { hasHarvesters: boolean; hasTractor?: boolean; hasSprayer?: boolean; hasPruner?: boolean };
    /** UX-14: owned buildings, drawn on the north-east border. Optional: nothing appears unless a caller opts in. */
    buildingsConfig?: Partial<OrchardBuildingsConfig>;
    totalCherries?: number;
    maxCapacity?: number;
    seasonNumber?: number;
    /** What the player has in stock: fertilizer, pesticide and organic treatment units (shown in the info box). */
    supplies?: { fertilizers: number; pesticides: number; organicTreatments: number };
    /** Plan 004 PR2: each parcel's tree cohorts (year planted, count), to tell bearing from young trees. */
    cohortsById?: Record<string, ReadonlyArray<readonly [number, number]>>;
    /**
     * The GAME phase (Hiring ... Planning) the radial menu gates its buttons on, through the
     * same `isActionAllowed` that `App.tsx` uses before it dispatches (UX-12). Required, not
     * optional: an absent phase would have to mean either "everything enabled" (more permissive
     * than the game) or "nothing enabled", and both are silent wrong answers.
     */
    currentPhase: SeasonPhase | string;
    /** UX-16: lawns and access roads on the outer edges of every parcel. On by default; the harness turns it off to prove it never touches the entity z-order. */
    showAprons?: boolean;
}

// --- Isometric Projection Calibrator (2D Algebraic) constants ---
const TILE_W = 96;  // 120% Scaling (from 80)
const TILE_H = 48;  // 120% Scaling (from 40)
const SECTOR_SIZE = 5; // 5x5 grid
const SECTOR_GAP = 72; // 120% Scaling (from 60)

// Shifting offsets to align the grid inside the container bounds strictly positive
const X_OFFSET = SECTOR_SIZE * (TILE_W / 2); // 240px
const Y_OFFSET = TILE_H / 2; // 24px

// --- Sector layout --------------------------------------------------------
//
// Parcels tile the isometric plane like big diamonds rather than sitting in one
// horizontal row (reviewed sketch, 2026-07-31): parcel 1 attaches UP-RIGHT of
// the first, parcel 2 DOWN-RIGHT, parcel 3 to the RIGHT (= up-right + down-right),
// and so on. A sector therefore lives at a cell (u, v) of a super-grid whose
// axes are the same two isometric directions the tiles use:
//   +v (down-right) == the +col direction, +u (up-right) == the -row direction.
// The previous layout was `sectorIdx * (SECTOR_W + SECTOR_GAP)` on x only, i.e.
// an ever-widening single row.
const SECTOR_W = SECTOR_SIZE * TILE_W;                 // 480
const SECTOR_H = SECTOR_SIZE * TILE_H;                 // 240
const SECTOR_STEP_X = (SECTOR_W + SECTOR_GAP) / 2;     // 276 — half a sector + half a gap
const SECTOR_STEP_Y = SECTOR_STEP_X / 2;               // 138 — keeps the 2:1 isometric ratio

export interface SectorCell { u: number; v: number; }

/**
 * Stable placement of the i-th parcel on the super-grid. Fills expanding shells
 * so a new parcel never moves the existing ones: shell k holds every cell with
 * max(u,v) === k, ordered (k,0)…(k,k-1), (0,k)…(k-1,k), (k,k). For the first
 * four that is (0,0) → (1,0) up-right → (0,1) down-right → (1,1) right, exactly
 * the 1/2/3 order in the sketch.
 */
export const sectorCell = (i: number): SectorCell => {
    const k = Math.floor(Math.sqrt(i));
    const off = i - k * k;
    if (off < k) return { u: k, v: off };
    if (off < 2 * k) return { u: off - k, v: k };
    return { u: k, v: k };
};

/**
 * World offset of a sector's own origin, from its super-grid cell.
 * +u is one step UP-RIGHT (+STEP_X, -STEP_Y), +v one step DOWN-RIGHT
 * (+STEP_X, +STEP_Y); u = v = 1 therefore lands two steps to the RIGHT.
 */
export const sectorOrigin = (sectorIdx: number) => {
    const { u, v } = sectorCell(sectorIdx);
    return { x: (u + v) * SECTOR_STEP_X, y: (v - u) * SECTOR_STEP_Y };
};

// Helper to project grid coordinates (rows, cols) + sector offset to 2D screen coordinates
export const projectToIso = (row: number, col: number, sectorIdx: number = 0) => {
    const base = {
        x: (col - row) * (TILE_W / 2),
        y: (col + row) * (TILE_H / 2)
    };

    const origin = sectorOrigin(sectorIdx);

    return {
        x: base.x + origin.x + X_OFFSET,
        y: base.y + origin.y + Y_OFFSET
    };
};

/** Middle row / column index — the crossing always uses the middle of a shared edge. */
export const BRIDGE_ROW = Math.floor(SECTOR_SIZE / 2);
export const BRIDGE_COL = Math.floor(SECTOR_SIZE / 2);
/**
 * Position of a crossing ALONG its shared edge: the middle TILE's centre.
 *
 * This briefly carried a -0.5 shift onto the alley (tile boundary), because the
 * reviewed arrows pointed half a tile back along every edge. That feedback was
 * given while the deck's transform order was wrong, which displaced the u-axis
 * planks by (-7.2, +21.6) — half a tile down, off their gap. The arrows were
 * therefore compensating for a render bug, not asking for a different anchor;
 * with the transform fixed (963cd2c) the compensation double-counted, so the
 * crossing sits on the tile centre again.
 */
export const BRIDGE_LANE = Math.floor(SECTOR_SIZE / 2);
/** Length of one tile edge in world space. */
export const TILE_EDGE = Math.sqrt((TILE_W / 2) ** 2 + (TILE_H / 2) ** 2);
/**
 * Deck thickness across the direction of travel: half a tile. A full tile made
 * the sheared parallelogram read as a lozenge lying on the field rather than a
 * plank — the isometric shear puts its visual long diagonal at (127, -21),
 * nearly horizontal, instead of along the direction of travel.
 */
export const BRIDGE_DECK = TILE_H / 2;
/**
 * How far the deck seats onto each field, beyond the gap it spans. The crossing
 * runs between two tile-lane points half a tile inside each platform, so the raw
 * span overlaps each field by half a tile; the reviewed screenshot marks that
 * overhang for removal, leaving a short plank that just meets both edges.
 */
export const BRIDGE_SEAT = TILE_EDGE / 4;

/** The tiles a crossing leaves from / arrives at, for a super-grid step. */
const crossingTiles = (du: number, dv: number) => {
    // Exactly ONE step, on exactly one axis. A diagonal step (du and dv both
    // non-zero, e.g. parcels 0 and 3) shares no edge and has no crossing.
    // A v-step crosses the last/first COLUMN, so its edge runs along the rows and
    // BRIDGE_LANE indexes the row; a u-step crosses the first/last ROW, so the
    // lane indexes the column.
    if (du === 0 && dv === 1) return { exit: { r: BRIDGE_LANE, c: SECTOR_SIZE - 1 }, entry: { r: BRIDGE_LANE, c: 0 } };
    if (du === 0 && dv === -1) return { exit: { r: BRIDGE_LANE, c: 0 }, entry: { r: BRIDGE_LANE, c: SECTOR_SIZE - 1 } };
    if (dv === 0 && du === 1) return { exit: { r: 0, c: BRIDGE_LANE }, entry: { r: SECTOR_SIZE - 1, c: BRIDGE_LANE } };
    if (dv === 0 && du === -1) return { exit: { r: SECTOR_SIZE - 1, c: BRIDGE_LANE }, entry: { r: 0, c: BRIDGE_LANE } };
    return null;
};

/** True when two sectors share an edge (one super-grid step apart). */
export const areSectorsAdjacent = (a: number, b: number): boolean => {
    const ca = sectorCell(a), cb = sectorCell(b);
    const du = cb.u - ca.u, dv = cb.v - ca.v;
    return (Math.abs(du) === 1 && dv === 0) || (Math.abs(dv) === 1 && du === 0);
};

export interface BridgeGeometry {
    from: { x: number; y: number };
    to: { x: number; y: number };
    exitTile: { r: number; c: number };
    entryTile: { r: number; c: number };
    midX: number;
    midY: number;
    length: number;
    /** Drawn length of the deck: the gap between the two fields plus BRIDGE_SEAT each side. */
    deckLength: number;
    angleDeg: number;
}

/**
 * The one source of truth for the inter-sector crossing: both the bridge VISUAL
 * and the NPC's onBridge interpolation derive from this, so they cannot drift
 * apart. They previously did — the visual was a 92px horizontal bar at the exit
 * tile's y, while NPCs interpolated over the real (+360, -96) diagonal between
 * the two row-2 edge tile centres, so the walker crossed nowhere near the plank.
 */
export const getBridgeGeometry = (fromSector: number, toSector: number): BridgeGeometry | null => {
    const ca = sectorCell(fromSector), cb = sectorCell(toSector);
    const tiles = crossingTiles(cb.u - ca.u, cb.v - ca.v);
    if (!tiles) return null; // not edge-adjacent — no crossing exists

    const from = projectToIso(tiles.exit.r, tiles.exit.c, fromSector);
    const to = projectToIso(tiles.entry.r, tiles.entry.c, toSector);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.sqrt(dx * dx + dy * dy);
    return {
        from,
        to,
        exitTile: tiles.exit,
        entryTile: tiles.entry,
        midX: (from.x + to.x) / 2,
        midY: (from.y + to.y) / 2,
        length,
        // Trim the half-tile overhang at each end, then seat the plank back onto
        // each field by BRIDGE_SEAT. Both ends are symmetric, so the deck stays
        // centred on the gap and needs no separate offset.
        deckLength: length - TILE_EDGE + 2 * BRIDGE_SEAT,
        angleDeg: (Math.atan2(dy, dx) * 180) / Math.PI,
    };
};

// --- Lattice routing for NPCs ---------------------------------------------
//
// The path lattice (see drawPathTile in geometricBrassTree.ts) runs along tile
// BOUNDARIES, which in tile-index space are the half-integer coordinates: a
// row lane between rows k and k+1 is the line r = k + 0.5, a column lane
// between cols k and k+1 is c = k + 0.5. projectToIso is linear in (row, col),
// so walking a constant half-integer r while varying c traces that lane exactly
// in world space — no separate lane geometry is needed for movement.
//
// Trees stand at integer (r, c) tile centres, so a trip is: a half-tile spur
// out of the current tile onto a row lane, the two lane legs (along the row
// lane, then along a column lane), and a half-tile spur into the target tile.
// Before this, NPCs walked r=2 tile CENTRES, i.e. straight through the trees
// of that row.
const LANE_HALF = 0.5;
const nearVal = (a: number, b: number) => Math.abs(a - b) < 0.01;

interface RouteWaypoint { r: number; c: number; }

/**
 * Builds the waypoint list from the NPC's position to a target tile, with every
 * long leg constrained to a lattice lane. Consecutive waypoints always differ
 * in exactly one coordinate, so the mover can advance one axis at a time. All
 * lanes chosen are interior (0.5 … SECTOR_SIZE-1.5), never the sector's outer
 * border.
 *
 * `stopShort` (the default, for tile/tree visits) ends the route HALFWAY between
 * the lane and the tile centre rather than on the centre itself — an NPC that
 * walks all the way to the centre stands inside the trunk. Bridge staging
 * passes false, because the bridge crossing is interpolated from the row-2 edge
 * tile's exact centre and a short stop there would read as a jump.
 */
const buildLatticeRoute = (fromR: number, fromC: number, toR: number, toC: number, size: number, stopShort = true): RouteWaypoint[] => {
    const baseR = Math.round(fromR);
    const baseC = Math.round(fromC);

    // Column lane bounding the target tile, on the side we approach from.
    let laneC: number;
    if (toC > baseC) laneC = toC - LANE_HALF;
    else if (toC < baseC) laneC = toC + LANE_HALF;
    else laneC = toC < size - 1 ? toC + LANE_HALF : toC - LANE_HALF;

    // Final standing spot: on the lane side of the trunk, half a spur short of it.
    const stopC = stopShort ? (laneC + toC) / 2 : toC;

    // Already standing in the target tile — just adjust within it.
    if (baseR === toR && baseC === toC) {
        return nearVal(fromR, toR) && nearVal(fromC, stopC) ? [] : [{ r: toR, c: fromC }, { r: toR, c: stopC }];
    }

    // Row lane bounding the current tile, on the side facing the target row.
    let laneR: number;
    if (toR > baseR) laneR = baseR + LANE_HALF;
    else if (toR < baseR) laneR = baseR - LANE_HALF;
    else laneR = baseR < size - 1 ? baseR + LANE_HALF : baseR - LANE_HALF;

    return [
        { r: laneR, c: fromC },  // spur off the tile onto the row lane
        { r: laneR, c: laneC },  // along the row lane
        { r: toR, c: laneC },    // along the column lane
        { r: toR, c: stopC },    // spur off the lane, stopping short of the trunk
    ];
};

/**
 * Next sector to step into when travelling from `s` toward `targetS`. Sector
 * INDEX adjacency is not spatial adjacency on the diamond layout, so a trip is
 * walked as a Manhattan path across the super-grid: close the u gap first, then
 * the v gap, one shared edge at a time. Returns `s` when no neighbour exists in
 * the needed direction (a hole in the layout), which parks the NPC instead of
 * sending it across empty space.
 */
const nextSectorToward = (s: number, targetS: number, sectorsCount: number): number => {
    if (s === targetS) return s;
    const from = sectorCell(s), to = sectorCell(targetS);
    const du = to.u - from.u, dv = to.v - from.v;
    const wantU = du !== 0 ? from.u + Math.sign(du) : from.u;
    const wantV = du !== 0 ? from.v : from.v + Math.sign(dv);
    for (let i = 0; i < sectorsCount; i++) {
        const c = sectorCell(i);
        if (c.u === wantU && c.v === wantV) return i;
    }
    return s;
};

/** Season -> movement speed in tile units per tick. */
const stepForPhase = (phase: string): number => {
    if (phase === 'Dormancy') return 0.015;
    if (phase === 'Awakening') return 0.03;
    if (phase === 'Bloom') return 0.035;
    if (phase === 'Harvest') return 0.06;
    if (phase === 'Decay') return 0.025;
    return 0.04;
};

// Map Backend Season to Visual Specs & Tokens (Colors for the 3D Miniatures)
const getSeasonStyles = (seasonObj: any) => {
    // High-Contrast 'Caramel Wood' ( Peru/SaddleBrown base for visibility)
    const brightTrunk = '#CD853F';
    if (!seasonObj) return { phase: 'Dormancy', trunk: brightTrunk, leaves: 'transparent', fruit: 'transparent', vfx: 'snow' };
    const season = Object.keys(seasonObj)[0];
    switch (season) {
        case 'Winter': return { phase: 'Dormancy', trunk: brightTrunk, leaves: 'transparent', fruit: 'transparent', vfx: 'glacier-frost' };
        case 'Spring': return { phase: 'Awakening', trunk: '#8B4513', leaves: ['#368d53ff', '#364b23ff', '#379c64ff', '#04aa57ff', '#228b22'], fruit: 'transparent', vfx: 'steam' };
        case 'LateSpring': return { phase: 'Bloom', trunk: '#B8860B', leaves: ['#ffb6c1', '#ffc0cb', '#fff0f5', '#ffe4e1', '#ffa07a'], fruit: 'transparent', vfx: 'pollen' };
        case 'Summer': return { phase: 'Harvest', trunk: '#8B4513', leaves: ['#006400', '#004d00', '#1b4d3e', '#228b22', '#32cd32'], fruit: '#8B1A1A', vfx: 'smoke' };
        case 'Autumn': return { phase: 'Decay', trunk: brightTrunk, leaves: ['#b88c1dff', '#974747ff', '#5d664dff', '#8B4513', '#D2691E'], fruit: 'transparent', vfx: 'falling_leaves' };
        default: return { phase: 'Dormancy', trunk: brightTrunk, leaves: 'transparent', fruit: 'transparent', vfx: 'none' };
    }
};

// Deterministic slot picker based on parcel ID
const getDeterministicSlots = (count: number, parcelId: string) => {
    let seed = 0;
    const idStr = parcelId || "default";
    for (let i = 0; i < idStr.length; i++) {
        seed += idStr.charCodeAt(i);
    }
    const slots = Array.from({ length: 25 }, (_, i) => i);
    let s = seed;
    const lcg = () => {
        s = (s * 1664525 + 1013904223) % 4294967296;
        return s / 4294967296;
    };
    for (let i = slots.length - 1; i > 0; i--) {
        const j = Math.floor(lcg() * (i + 1));
        const temp = slots[i];
        slots[i] = slots[j];
        slots[j] = temp;
    }
    return new Set(slots.slice(0, count));
};

const getCountyStyles = (county: string) => {
    switch (county) {
        case 'Nyski':
            return {
                bg: 'bg-[#1a0f0d]', // Very dark red/brown
                overlay: 'radial-gradient(circle at center, rgba(255,100,50,0.05) 0%, transparent 70%)',
                mist: null
            };
        case 'Brzeski':
            return {
                bg: 'bg-[#0a1018]', // Deep navy
                overlay: 'radial-gradient(circle at center, rgba(100,200,255,0.05) 0%, transparent 70%)',
                mist: 'bg-gradient-to-t from-[#8ab4f811] to-transparent animate-pulse'
            };
        case 'Opolski':
        default:
            return {
                bg: 'bg-[#141516]', // Industrial charcoal
                overlay: 'radial-gradient(circle at center, rgba(255,215,0,0.05) 0%, transparent 70%)',
                mist: null
            };
    }
};

// --- CSS 3D Components ---

const SeasonalVFX = React.memo(({ season }: { season: string }) => {
    // 1. Winter: Snowflakes falling + Frost Mist
    if (season === 'Dormancy') {
        return (
            <div className="absolute inset-0 pointer-events-none z-30 overflow-hidden">
                {/* Frost particles */}
                {Array.from({ length: 15 }).map((_, i) => (
                    <div
                        key={`frost-${i}`}
                        className="absolute w-2.5 h-2.5 bg-white/40 blur-[1px] rounded-full animate-[frost_12s_ease-in-out_infinite]"
                        style={{
                            left: `${(i * 7) % 100}%`,
                            top: `${(i * 13) % 100}%`,
                            animationDelay: `${(i * 0.7) % 5}s`
                        }}
                    />
                ))}
                {/* Falling Snow */}
                {Array.from({ length: 25 }).map((_, i) => (
                    <div
                        key={`snow-${i}`}
                        className="absolute bg-white/80 rounded-full blur-[0.5px]"
                        style={{
                            width: `${2 + (i % 3)}px`,
                            height: `${2 + (i % 3)}px`,
                            left: `${(i * 4) % 100}%`,
                            top: `-10px`,
                            animation: `snow-fall ${3 + (i % 3)}s linear infinite`,
                            animationDelay: `${i * 0.25}s`
                        }}
                    />
                ))}
            </div>
        );
    }

    // 2. Spring: Green pollen/sparks rising (Steam energy)
    if (season === 'Awakening') {
        return (
            <div className="absolute inset-0 pointer-events-none z-30 overflow-hidden">
                {Array.from({ length: 15 }).map((_, i) => (
                    <div
                        key={`steam-${i}`}
                        className="absolute w-1.5 h-1.5 bg-emerald-400/50 rounded-full blur-[0.5px]"
                        style={{
                            left: `${(i * 7.5) % 100}%`,
                            bottom: `0px`,
                            animation: `puff ${4 + (i % 3)}s ease-out infinite`,
                            animationDelay: `${i * 0.4}s`
                        }}
                    />
                ))}
            </div>
        );
    }

    // 3. Late Spring: Falling Pink Blossom Petals
    if (season === 'Bloom') {
        return (
            <div className="absolute inset-0 pointer-events-none z-30 overflow-hidden">
                {Array.from({ length: 25 }).map((_, i) => (
                    <div
                        key={`petal-${i}`}
                        className="absolute rounded-t-full rounded-br-full"
                        style={{
                            width: `${6 + (i % 4)}px`,
                            height: `${8 + (i % 4)}px`,
                            background: 'linear-gradient(135deg, #fff0f5 0%, #ffc0cb 70%, #ffb6c1 100%)',
                            boxShadow: '0 1px 2px rgba(255,182,193,0.4)',
                            left: `${(i * 4) % 100}%`,
                            top: `-20px`,
                            animation: `petal-fall ${5 + (i % 4)}s linear infinite`,
                            animationDelay: `${i * 0.3}s`
                        }}
                    />
                ))}
            </div>
        );
    }

    // 4. Summer: Warm Golden Heat Pollen
    if (season === 'Harvest') {
        return (
            <div className="absolute inset-0 pointer-events-none z-30 overflow-hidden">
                {Array.from({ length: 20 }).map((_, i) => (
                    <div
                        key={`summer-pollen-${i}`}
                        className="absolute w-1.5 h-1.5 bg-amber-300/40 rounded-full blur-[0.5px] animate-pulse"
                        style={{
                            left: `${(i * 6) % 100}%`,
                            top: `${(i * 11) % 100}%`,
                            animationDuration: `${2 + (i % 3)}s`,
                            animationDelay: `${i * 0.2}s`
                        }}
                    />
                ))}
            </div>
        );
    }

    // 5. Autumn: Falling Autumn Leaves
    if (season === 'Decay') {
        return (
            <div className="absolute inset-0 pointer-events-none z-30 overflow-hidden">
                {Array.from({ length: 20 }).map((_, i) => {
                    const leafColors = ['#CD853F', '#D2691E', '#B8860B', '#8B4513', '#A0522D'];
                    const color = leafColors[i % leafColors.length];
                    return (
                        <div
                            key={`decay-leaf-${i}`}
                            className="absolute rounded-full"
                            style={{
                                width: `${5 + (i % 4)}px`,
                                height: `${3 + (i % 3)}px`,
                                backgroundColor: color,
                                left: `${(i * 5) % 100}%`,
                                top: `-10px`,
                                animation: `leaf-fall ${4 + (i % 3)}s linear infinite`,
                                animationDelay: `${i * 0.4}s`
                            }}
                        />
                    );
                })}
            </div>
        );
    }

    return null;
});

// Recursive DOM Branch component removed (2026-07-30, sketch 001 Geometric
// Brass integration) — trunk and branches are now drawn directly on the
// per-tree canvas in MechanicalTree, including the winter case.

const GroundParcel = React.memo(({ x, y, isSelected, onClick, styles, parcelId, parcel, tileRow, tileCol }: any) => {
    const humidity = parcel?.humidity || 0.5;
    const fertility = parcel?.fertility || 0.5;

    // Mineral Veins (miedziane linie) if fertility > 0.6
    const showVeins = fertility > 0.6;
    // Wet highlight if humidity > 0.7
    const isWet = humidity > 0.7;

    // Seasonal ground decor (grass/flowers/leaves/snow), ported from sketch
    // 001 — deterministic per-parcel seed so decor doesn't re-randomize on
    // every re-render.
    const decorCanvasRef = useRef<HTMLCanvasElement>(null);
    // Sector-wide seed: the path lattice MUST hash identically on both sides of
    // every shared edge, so it keys off the parcel alone.
    const parcelSeed = useMemo(() => {
        let seed = 0;
        const idStr = String(parcelId || 'default');
        for (let i = 0; i < idStr.length; i++) seed += idStr.charCodeAt(i);
        return seed;
    }, [parcelId]);
    // Per-tile seed for ground decor: keyed off row/col as well, otherwise all
    // 25 tiles of a parcel drew the identical grass/flower pattern.
    const decorSeed = useMemo(
        () => parcelSeed * 31 + (tileRow || 0) * 7919 + (tileCol || 0) * 104729,
        [parcelSeed, tileRow, tileCol]
    );

    useEffect(() => {
        const canvas = decorCanvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        drawGroundDecor({ ctx, cx: canvas.width / 2, cy: canvas.height / 2, tileW: TILE_W, tileH: TILE_H, seed: decorSeed, phase: styles.phase });
        // Path lane drawn AFTER ground decor — spring's full-tile green wash
        // (drawGroundDecor's spring branch) otherwise painted over the path
        // and muted it to near-invisibility. Drawing on top keeps the path
        // readable while trees (drawn in their own later canvas) still occlude
        // it correctly via the shared y-based zIndex.
        drawPathTile({
            ctx, cx: canvas.width / 2, cy: canvas.height / 2,
            tileW: TILE_W, tileH: TILE_H, seed: parcelSeed,
            row: tileRow, col: tileCol, gridSize: SECTOR_SIZE
        });
    }, [decorSeed, parcelSeed, styles.phase, tileRow, tileCol]);

    return (
        <div
            onClick={onClick}
            data-parcel-id={parcelId}
            className={cn(
                "absolute cursor-pointer transition-all duration-300",
                isSelected ? "z-50" : "z-0"
            )}
            style={{
                left: `${x}px`,
                top: `${y}px`,
                width: `${TILE_W}px`,
                height: `${TILE_H}px`,
                transform: 'translate(-50%, -50%)', // Center it on the projected point
            }}
        >
            {/* The Isometric Diamond (Ground) */}
            <div
                className={cn(
                    "w-full h-full border transition-colors duration-500",
                    isSelected ? "border-white" : "border-[#C9A84C]/40"
                )}
                style={{
                    clipPath: 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)', // Clean Diamond
                    boxShadow: isSelected ? '0 0 15px rgba(255,255,255,0.3)' : 'none',
                    background: isSelected
                        ? 'radial-gradient(circle at center, rgba(255,255,255,0.25) 0%, #2a1b18 100%)'
                        : isWet 
                            ? 'radial-gradient(circle at center, #1b263b 0%, #0f172a 100%)' // Wet dark clay
                            : showVeins
                                ? 'radial-gradient(circle at center, #3d251e 0%, #221411 100%)' // Mineral rich red clay
                                : '#2a1b18'
                }}
            >
                {/* Mineral Veins (Miedziane żyły) overlay */}
                {showVeins && (
                    <div 
                        className="absolute inset-0 opacity-40 mix-blend-color-dodge pointer-events-none"
                        style={{
                            backgroundImage: `radial-gradient(ellipse at 30% 30%, #d4af37 1px, transparent 1px), radial-gradient(ellipse at 70% 60%, #b87333 2px, transparent 2px)`,
                            backgroundSize: '16px 16px'
                        }}
                    />
                )}

                {/* Wet Shine overlay */}
                {isWet && (
                    <div 
                        className="absolute inset-0 opacity-30 mix-blend-screen pointer-events-none"
                        style={{
                            background: 'linear-gradient(135deg, transparent 40%, rgba(255,255,255,0.4) 50%, transparent 60%)',
                            backgroundSize: '200% 200%',
                            animation: 'shine 4s linear infinite'
                        }}
                    />
                )}
            </div>

            {/* Precise Grid Lines (Mosiężna siatka) */}
            <div
                className="absolute inset-0 opacity-20 pointer-events-none"
                style={{
                    clipPath: 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)',
                    backgroundImage: `linear-gradient(45deg, #8C7853 1px, transparent 1px), linear-gradient(-45deg, #8C7853 1px, transparent 1px)`,
                    backgroundSize: `${TILE_W / 4}px ${TILE_H / 2}px`,
                    backgroundPosition: 'center center'
                }}
            />

            {/* Seasonal ground decor (grass/flowers/leaves/snow) — sketch 001 */}
            <canvas
                ref={decorCanvasRef}
                width={TILE_W}
                height={TILE_H}
                className="absolute inset-0 pointer-events-none"
            />
        </div>
    );
});

// UX-16: one canvas per apron layer. The lawn and road sit BELOW the soil (negative z-index inside the
// world's own stacking context, which `transform` creates); the spur is drawn over the soil it enters.
// Both are pointer-events-none like the buildings, so they never catch a click meant for the orchard.
const ApronCanvas = React.memo(({ apron, kind, phase, seed }: { apron: Apron; kind: 'lawn' | 'spur'; phase: string; seed: number }) => {
    const ref = useRef<HTMLCanvasElement>(null);
    const rect = kind === 'lawn' ? apron.lawn : apron.spur;
    const box = useMemo(() => {
        const pts = rectCorners(rect).map((p) => projectToIso(p.row, p.col, apron.sector));
        const margin = 24; // gate posts and rim strokes stand a little outside the rect
        const minX = Math.min(...pts.map((p) => p.x)) - margin, maxX = Math.max(...pts.map((p) => p.x)) + margin;
        const minY = Math.min(...pts.map((p) => p.y)) - margin, maxY = Math.max(...pts.map((p) => p.y)) + margin;
        return { left: Math.floor(minX), top: Math.floor(minY), w: Math.ceil(maxX - minX), h: Math.ceil(maxY - minY) };
    }, [rect, apron.sector]);

    useEffect(() => {
        const canvas = ref.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const project = (p: TilePoint) => {
            const w = projectToIso(p.row, p.col, apron.sector);
            return { x: w.x - box.left, y: w.y - box.top };
        };
        (kind === 'lawn' ? drawApron : drawSpur)({ ctx, apron, project, phase, seed });
    }, [apron, box, kind, phase, seed]);

    return (
        <canvas
            ref={ref}
            width={box.w}
            height={box.h}
            data-apron={apron.edge}
            data-apron-kind={kind}
            data-apron-sector={apron.sector}
            data-apron-season={phase}
            className="absolute pointer-events-none select-none"
            style={{ left: `${box.left}px`, top: `${box.top}px`, zIndex: kind === 'lawn' ? GROUND_Z.lawn : GROUND_Z.spur }}
        />
    );
});

// UX-16: the whole road network on one canvas, above the lawns and below everything else (GROUND_Z).
const RoadsCanvas = React.memo(({ pieces, buildings, phase }: { pieces: RoadPiece[]; buildings: string[]; phase: string }) => {
    const ref = useRef<HTMLCanvasElement>(null);
    const box = useMemo(() => {
        const pts = pieces.flatMap((p) => rectCorners(p.rect).map((q) => projectToIso(q.row, q.col, p.sector)));
        const margin = 12;
        const minX = Math.min(...pts.map((p) => p.x)) - margin, maxX = Math.max(...pts.map((p) => p.x)) + margin;
        const minY = Math.min(...pts.map((p) => p.y)) - margin, maxY = Math.max(...pts.map((p) => p.y)) + margin;
        return { left: Math.floor(minX), top: Math.floor(minY), w: Math.ceil(maxX - minX), h: Math.ceil(maxY - minY) };
    }, [pieces]);

    useEffect(() => {
        const canvas = ref.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const project = (sector: number, p: TilePoint) => {
            const w = projectToIso(p.row, p.col, sector);
            return { x: w.x - box.left, y: w.y - box.top };
        };
        drawRoads({ ctx, pieces, project, phase, seed: 7 });
    }, [pieces, box, phase]);

    return (
        <canvas
            ref={ref}
            width={box.w}
            height={box.h}
            data-roads=""
            data-road-buildings={buildings.join(',')}
            data-road-pieces={pieces.map((p) => p.kind).join(',')}
            data-apron-season={phase}
            className="absolute pointer-events-none select-none"
            style={{ left: `${box.left}px`, top: `${box.top}px`, zIndex: GROUND_Z.roads }}
        />
    );
});

// Bounding box for the per-tree canvas — wider/taller than the old 80x90 DOM
// box because the Geometric Brass canopy (baseR up to 44px) needs more room
// than the old blurred-leaf-cluster crown did. The outer click-hit box grows
// to match, per 09-01-PLAN.md.
const TREE_CANVAS_W = 110;
const TREE_CANVAS_H = 120;
// Sketch 001 (revision: "przesuń drzewa w dół o 15%") plants the trunk base
// 15% of a tile's height below the tile's true center, not centered on it —
// reads as "planted in the field" rather than floating on the tile. Ported
// here as a world-space offset added to the tree wrapper's `top` (the
// wrapper is anchored bottom-center via translate(-50%,-100%), so shifting
// `top` down shifts the trunk-base position down by the same amount).
const TREE_Y_OFFSET = Math.round(TILE_H * 0.15) + 14; // +14 cancels the canvas-internal groundY inset

const MechanicalTree = React.memo(({ x, y, isSelected, styles, onClick, seed = 0, parcel, isHarvested }: any) => {
    const isAutumn = styles.phase === 'Decay';

    // Perlin-style Wind Synchronization (Spatial Wave Motion)
    const windPhase = useMemo(() => (x / 200 + y / 200) * -2, [x, y]);

    const canvasRef = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        drawGeometricBrassTree({
            ctx,
            x: TREE_CANVAS_W / 2,
            groundY: TREE_CANVAS_H - 14,
            seed,
            phase: styles.phase,
            isHarvested,
        });
    }, [seed, styles.phase, isHarvested]);

    return (
        <div
            onClick={(e) => { e.stopPropagation(); onClick(); }}
            data-parcel-id={parcel.id}
            className={cn("absolute origin-bottom transition-all duration-300 cursor-pointer")}
            style={{
                left: `${x}px`,
                top: `${y + TREE_Y_OFFSET}px`,
                width: `${TREE_CANVAS_W}px`,
                height: `${TREE_CANVAS_H}px`,
                transform: 'translate(-50%, -100%)',
                zIndex: isSelected ? 9999 : undefined // Only override if explicitly selected
            }}
        >
            {/* Shadow (Black-Gray Expanded for 120%) */}
            <div className="absolute w-16 h-8 bg-[rgba(30,30,30,0.45)] rounded-full blur-[4px] pointer-events-none" style={{ left: '50%', bottom: '10px', transform: 'translate(-50%, 0) scale(1, 0.4)' }} />

            {/* Base Ring (Brass Tank) removed 2026-07-30 — its opaque footprint
                (wider than a worker's sprite) sat right at trunk-base height and
                hid NPCs walking behind it; the trunk's own base is already drawn
                by the canvas below, matching the sketch (which has no separate
                under-trunk ring). */}

            {/* Geometric Brass Tree (Canvas 2D procedural, ported from sketch 001 — trunk, gear rivet, canopy, and fruit/blossom/snow are all drawn here; winter draws a full snow-colored canopy, not bare branches) */}
            <div className="absolute inset-0" style={{ animation: `wind-sway 6s ease-in-out infinite alternate`, animationDelay: `${windPhase}s` }}>
                <canvas ref={canvasRef} width={TREE_CANVAS_W} height={TREE_CANVAS_H} className="absolute inset-0 pointer-events-none" />

                {/* Autumn Leaf Fall VFX (kept — small decorative CSS animation, unrelated to the canopy swap) */}
                {isAutumn && (
                    <div className="absolute inset-0 pointer-events-none overflow-visible">
                        <div className="absolute w-1 h-1 bg-amber-600 rounded-sm animate-[leaf-fall_3s_linear_infinite]" style={{ left: '30%', animationDelay: '0.2s' }} />
                        <div className="absolute w-1 h-1 bg-orange-800 rounded-sm animate-[leaf-fall_4s_linear_infinite]" style={{ left: '70%', animationDelay: '1.5s' }} />
                    </div>
                )}
            </div>
        </div>
    );
});

// Worker canvas resolution matches the sketch's working size (120x200);
// displayed smaller via CSS (see WORKER_DISPLAY_W/H) — same "resolution vs
// display size" technique geometricBrassTree.ts uses for tree canvases.
const WORKER_CANVAS_W = 120;
const WORKER_CANVAS_H = 200;
const WORKER_DISPLAY_W = 40;
const WORKER_DISPLAY_H = 67;
// Both worker draw functions in orchardMachines.ts place their ground shadow
// at local canvas y≈163 (not 200 — the sketch's coordinate system leaves a
// margin below "ground level"). The wrapper's `top` anchors the DISPLAY
// BOX's bottom edge (canvas y=200) to the world lattice position, so without
// compensation the actual feet/shadow render ~12px ABOVE that point on
// screen — small, but on the isometric grid (TILE_H=48) that's a quarter
// tile, enough to read as walking beside a path lane instead of on it
// (reported 2026-08-03). Shifting `top` down by this same amount puts the
// shadow, not the empty canvas margin, on the true lattice point.
const WORKER_GROUND_LOCAL_Y = 163;
const WORKER_Y_OFFSET = Math.round(WORKER_DISPLAY_H - (WORKER_GROUND_LOCAL_Y / WORKER_CANVAS_H) * WORKER_DISPLAY_H);

const WorkerNPC = React.memo(({ x, y, phase, isSelected, onClick, role = 'owner' }: any) => {
    // Subtle walking bob — the two-legged canvas art itself is a static pose
    // per proposal (Proposal A for owner, Proposal B for helper); this just
    // keeps a bit of life in the sprite while it walks.
    const [phaseStep, setPhaseStep] = React.useState(0);
    React.useEffect(() => {
        const interval = setInterval(() => setPhaseStep(p => p + 0.15), 50);
        return () => clearInterval(interval);
    }, []);
    const bobY = Math.abs(Math.sin(phaseStep)) * -1.0;

    // Deterministic per-role seed so the facet jitter doesn't re-randomize
    // every render, matching the tree/decor seeding pattern elsewhere in
    // this file.
    const seed = role === 'owner' ? 11 : 23;

    const canvasRef = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        if (role === 'owner') {
            drawWorkerSturdyFacet(ctx, seed, phaseStep);
        } else {
            drawWorkerDynamicStride(ctx, seed, phaseStep);
        }
    }, [role, seed, phaseStep]);

    return (
        <div
            onClick={(e) => { e.stopPropagation(); onClick(); }}
            className={cn("absolute origin-bottom transition-[transform] duration-300 cursor-pointer")}
            style={{
                left: `${x}px`,
                top: `${y + WORKER_Y_OFFSET}px`,
                width: `${WORKER_DISPLAY_W}px`,
                height: `${WORKER_DISPLAY_H}px`,
                transform: `translate(-50%, -100%) translateY(${bobY}px)`,
                zIndex: isSelected ? 9999 : undefined
            }}
        >
            <canvas
                ref={canvasRef}
                width={WORKER_CANVAS_W}
                height={WORKER_CANVAS_H}
                className="absolute inset-0 pointer-events-none"
                style={{ width: '100%', height: '100%' }}
            />
        </div>
    );
});


// Machine canvas resolution matches the sketch's working size (200x200);
// displayed smaller via CSS, same technique as trees/workers.
const MACHINE_CANVAS_SIZE = 200;
const MACHINE_DISPLAY_W = 70;
const MACHINE_DISPLAY_H = 70;
// Same margin-compensation as WORKER_Y_OFFSET above — all four machine draw
// functions place their ground shadow at local canvas y=178.
const MACHINE_GROUND_LOCAL_Y = 178;
const MACHINE_Y_OFFSET = Math.round(MACHINE_DISPLAY_H - (MACHINE_GROUND_LOCAL_Y / MACHINE_CANVAS_SIZE) * MACHINE_DISPLAY_H);

const MACHINE_DRAW_FNS: Record<string, (ctx: CanvasRenderingContext2D, seed: number, t?: number) => void> = {
    tractor: drawModernTractor,
    sprayer: drawPrecisionSprayer,
    shaker: drawMechanicalShaker,
    pruner: drawBranchPruner,
};

/**
 * World position (x,y) is driven externally by an NpcState walking the real
 * lattice/bridge route (see the machine walkers above) — this component only
 * owns the part-animation clock (rolling wheels, clamp/nozzle/blade motion).
 */
const MachineSprite = React.memo(({ x, y, machineType, seed = 0 }: any) => {
    const [phaseStep, setPhaseStep] = React.useState(0);
    React.useEffect(() => {
        const interval = setInterval(() => setPhaseStep(p => p + 0.08), 50);
        return () => clearInterval(interval);
    }, []);

    const canvasRef = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const drawFn = MACHINE_DRAW_FNS[machineType];
        if (drawFn) drawFn(ctx, seed, phaseStep);
    }, [machineType, seed, phaseStep]);

    return (
        <div
            className="absolute origin-bottom pointer-events-none"
            style={{
                left: `${x}px`,
                top: `${y + MACHINE_Y_OFFSET}px`,
                width: `${MACHINE_DISPLAY_W}px`,
                height: `${MACHINE_DISPLAY_H}px`,
                transform: 'translate(-50%, -100%)',
            }}
        >
            <canvas
                ref={canvasRef}
                width={MACHINE_CANVAS_SIZE}
                height={MACHINE_CANVAS_SIZE}
                className="absolute inset-0"
                style={{ width: '100%', height: '100%' }}
            />
        </div>
    );
});

/** Mutable state of one NPC walking the orchard. */
export interface NpcState {
    r: number; c: number; s: number;
    targetR: number; targetC: number; targetS: number;
    pauseTicks: number;
    onBridge: boolean; bridgeProgress: number; hopS: number;
    route: RouteWaypoint[]; routeDestR: number; routeDestC: number;
}

/** Per-NPC tuning: the only things the owner and the hired helper differ in. */
export interface NpcConfig {
    phase: string;
    sectorsCount: number;
    treePositions: { r: number; c: number; s: number }[];
    pauseHarvest: number;
    pauseSpring: number;
    pauseDormancy: number;
    shelterA: { r: number; c: number };
    shelterB: { r: number; c: number };
}

/**
 * One tick of NPC movement: bridge crossing, pause, lattice routing and target
 * selection.
 *
 * The owner and the helper used to run two copies of this, and they silently
 * diverged: the helper's bridge landing kept the pre-diamond-layout rule
 * `s = targetS > s ? s + 1 : s - 1`. Sector INDEX adjacency is not spatial
 * adjacency on the diamond layout, so the helper finished crossings in the wrong
 * sector — landing on a valid-looking tile of a parcel it had never walked to,
 * which is exactly the "worker vanishes and reappears elsewhere" report. Both
 * NPCs now share this single implementation so the two cannot drift again.
 */
const advanceNpc = (prev: NpcState, cfg: NpcConfig): NpcState => {
            if (prev.onBridge) {
                const nextProgress = prev.bridgeProgress + 0.05;
                if (nextProgress >= 1.0) {
                    const landing = getBridgeGeometry(prev.s, prev.hopS);
                    return {
                        ...prev,
                        onBridge: false,
                        bridgeProgress: 0,
                        s: landing ? prev.hopS : prev.s,
                        r: landing ? landing.entryTile.r : prev.r,
                        c: landing ? landing.entryTile.c : prev.c,
                        hopS: -1,
                        route: [],
                        routeDestR: -1,
                        routeDestC: -1
                    };
                }
                return { ...prev, bridgeProgress: nextProgress };
            }

            if (prev.pauseTicks > 0) {
                return { ...prev, pauseTicks: prev.pauseTicks - 1 };
            }

            const { phase, sectorsCount, treePositions } = cfg;
            const step = stepForPhase(phase);

            // Destination TILE for this leg of the trip. Cross-sector trips head
            // for the bridge crossing tile on row 2; same-sector trips head for
            // the target tile. The walk itself is routed over the lattice by
            // buildLatticeRoute, so long legs stay on the lanes.
            // Cross-sector trips head for the exit tile of the crossing toward the
            // NEXT sector on the super-grid path, which depends on direction — the
            // diamond layout has up to four neighbours, not just s+/-1.
            let destR = prev.targetR;
            let destC = prev.targetC;
            const hop = prev.s === prev.targetS ? prev.s : nextSectorToward(prev.s, prev.targetS, sectorsCount);
            const hopSpan = hop === prev.s ? null : getBridgeGeometry(prev.s, hop);
            if (hopSpan) { destR = hopSpan.exitTile.r; destC = hopSpan.exitTile.c; }

            // Arrival is signalled by the route running out, NOT by matching the
            // destination tile's centre — the route deliberately stops short of it.
            const arrive = (state: NpcState): NpcState => {
                const bridgeHop = state.s === state.targetS ? state.s : nextSectorToward(state.s, state.targetS, sectorsCount);
                if (bridgeHop !== state.s) {
                    return { ...state, onBridge: true, bridgeProgress: 0.05, hopS: bridgeHop, route: [], routeDestR: -1, routeDestC: -1 };
                }

                // Reached final target! Set pause based on season
                let pause = 0;
                if (phase === 'Harvest') pause = cfg.pauseHarvest;
                else if (phase === 'Awakening' || phase === 'Bloom') pause = cfg.pauseSpring;
                else if (phase === 'Dormancy') pause = cfg.pauseDormancy;

                // Choose next target. The shelter toggle compares the TARGET tile,
                // since the NPC now stops short of it and never sits on it exactly.
                let nextTarget = { r: 2, c: 2, s: 0 };
                if (phase === 'Dormancy') {
                    const atShelter = state.targetR === cfg.shelterA.r && state.targetC === cfg.shelterA.c;
                    nextTarget = atShelter ? { ...cfg.shelterB, s: 0 } : { ...cfg.shelterA, s: 0 };
                } else if ((phase === 'Harvest' || phase === 'Awakening' || phase === 'Bloom') && treePositions.length > 0) {
                    const randTree = treePositions[Math.floor(Math.random() * treePositions.length)];
                    nextTarget = { r: randTree.r, c: randTree.c, s: randTree.s };
                } else {
                    nextTarget = {
                        r: Math.floor(Math.random() * SECTOR_SIZE),
                        c: Math.floor(Math.random() * SECTOR_SIZE),
                        s: Math.floor(Math.random() * sectorsCount)
                    };
                }

                return {
                    ...state,
                    targetR: nextTarget.r,
                    targetC: nextTarget.c,
                    targetS: nextTarget.s,
                    pauseTicks: pause,
                    route: [],
                    routeDestR: -1,
                    routeDestC: -1
                };
            };

            let route = prev.route || [];
            // Rebuild when the route is spent, or stale after the destination moved.
            if (route.length === 0 || prev.routeDestR !== destR || prev.routeDestC !== destC) {
                route = buildLatticeRoute(prev.r, prev.c, destR, destC, SECTOR_SIZE, prev.s === prev.targetS);
                if (route.length === 0) return arrive(prev);
                return { ...prev, route, routeDestR: destR, routeDestC: destC };
            }

            // Advance toward the next waypoint — one axis at a time, since
            // consecutive waypoints differ in exactly one coordinate.
            const wp = route[0];
            if (!nearVal(prev.r, wp.r)) {
                const dR = wp.r > prev.r ? Math.min(step, wp.r - prev.r) : Math.max(-step, wp.r - prev.r);
                return { ...prev, r: prev.r + dR };
            }
            if (!nearVal(prev.c, wp.c)) {
                const dC = wp.c > prev.c ? Math.min(step, wp.c - prev.c) : Math.max(-step, wp.c - prev.c);
                return { ...prev, c: prev.c + dC };
            }
            // Waypoint reached — snap onto it; the last one means we have arrived.
            const rest = route.slice(1);
            const snapped = { ...prev, r: wp.r, c: wp.c, route: rest };
            return rest.length === 0 ? arrive(snapped) : snapped;};

export const ImperialOrchard: React.FC<ImperialOrchardProps> = ({ parcels, season, hiredLabor, county = 'Opolski', onAction, automationConfig, buildingsConfig, totalCherries = 0, maxCapacity = 10000, seasonNumber = 1, currentPhase, cohortsById, supplies, showAprons = true }) => {

    // Safety fallback for empty parcels during initialization
    const displayParcels = parcels && parcels.length > 0 ? parcels : [{ id: 'empty-1', plantedTrees: 0, quality: 0 }];

    const seasonStyles = useMemo(() => getSeasonStyles(season), [season]);
    const countyStyles = useMemo(() => getCountyStyles(county), [county]);

    // Orchard-wide readout (total trees / location / soil) — these were
    // computed server-side or per-parcel already but never surfaced anywhere
    // in the visualization itself; players had no way to see them without
    // opening each parcel card and summing manually.
    const orchardSummary = useMemo(() => {
        const totalTrees = displayParcels.reduce((sum: number, p: any) => sum + (p?.plantedTrees ? Number(p.plantedTrees) : 0), 0);
        const withSoil = displayParcels.filter((p: any) => typeof p?.fertility === 'number' || typeof p?.humidity === 'number');
        const avgFertility = withSoil.length > 0
            ? withSoil.reduce((sum: number, p: any) => sum + (p.fertility ?? 0.5), 0) / withSoil.length
            : null;
        const avgHumidity = withSoil.length > 0
            ? withSoil.reduce((sum: number, p: any) => sum + (p.humidity ?? 0.5), 0) / withSoil.length
            : null;
        const region = displayParcels[0]?.region;
        const provinceLabel = region?.province ? Object.keys(region.province)[0] : null;
        const locationLabel = region
            ? [region.commune, region.county, provinceLabel].filter(Boolean).join(', ')
            : (county || null);
        // Plan 004 PR2: how many of those trees bear fruit now and how many are still young
        let matureTrees = 0;
        let youngTrees = 0;
        let yearsToFull = 0;
        for (const p of displayParcels) {
            if (!p?.plantedTrees || typeof p.size !== 'number') continue;
            const t = parcelTreeSummary(p, cohortsById?.[p.id] ?? [], seasonNumber);
            matureTrees += t.mature;
            youngTrees += t.young;
            yearsToFull = Math.max(yearsToFull, t.yearsToFull);
        }
        // The slowest converting parcel decides when the whole farm has certified organic stock
        let organicStatus: ReturnType<typeof organicConversionStatus> = null;
        for (const p of displayParcels) {
            if (typeof p?.size !== 'number') continue;
            const s = organicConversionStatus(p, seasonNumber);
            if (s && (!organicStatus || s.seasonsLeft > organicStatus.seasonsLeft)) organicStatus = s;
        }
        const certifiedParcels = displayParcels.filter((p) => p?.organicCertified).length;
        return { totalTrees, matureTrees, youngTrees, yearsToFull, organicStatus, certifiedParcels, avgFertility, avgHumidity, locationLabel };
    }, [displayParcels, county, cohortsById, seasonNumber]);

    const [selectedParcel, setSelectedParcel] = useState<{ id: string, screenX: number, screenY: number, parcel: any } | null>(null);
    const [selectedEntity, setSelectedEntity] = useState<any>(null);
    const [zoom, setZoom] = useState(1); // For future zoom functionality

    const handleBackgroundClick = () => {
        if (selectedParcel) setSelectedParcel(null);
        if (selectedEntity) setSelectedEntity(null);
    };

    const handleAction = (action: any) => {
        if (!selectedParcel) return;
        if (navigator.vibrate) navigator.vibrate(20);

        onAction(action, selectedParcel.parcel.id);
        setSelectedParcel(null);
    };

    // ECON-01 (plan 03-07): the fertilize radial entry opens a three-type
    // picker instead of dispatching directly. Mirrors handleAction's own
    // vibrate + dispatch + clear-selection shape exactly, so the selection
    // clears once a type is chosen rather than when the menu opens.
    const handleFertilizerSelect = (fertilizerType: FertilizerType) => {
        if (!selectedParcel) return;
        if (navigator.vibrate) navigator.vibrate(20);

        onAction('fertilize', selectedParcel.parcel.id, fertilizerType);
        setSelectedParcel(null);
    };

    // Calculate sectorsCount based directly on the number of parcels
    const sectorsCount = displayParcels.length;

    // World bounding box over the actual sector cells. The diamond layout grows
    // in both axes and sectors up-right of the first have negative offsets, so
    // the container can no longer be sized as one horizontal row.
    const layoutBounds = useMemo(() => {
        let minX = 0, maxX = 0, minY = 0, maxY = 0;
        for (let s = 0; s < sectorsCount; s++) {
            const o = sectorOrigin(s);
            minX = Math.min(minX, o.x);
            maxX = Math.max(maxX, o.x + SECTOR_W);
            minY = Math.min(minY, o.y);
            maxY = Math.max(maxY, o.y + SECTOR_H);
        }
        return { minX, minY, width: maxX - minX, height: maxY - minY };
    }, [sectorsCount]);

    // Calculate default auto-zoom so the whole world fits, keyed off the real
    // bounding box rather than the sector count (the layout is now 2D, so N
    // sectors no longer imply a width of N).
    const defaultZoom = useMemo(() => {
        const spread = Math.max(layoutBounds.width / SECTOR_W, layoutBounds.height / SECTOR_H);
        return Math.min(1.2, Math.max(0.4, 1.25 / (1 + spread * 0.25)));
    }, [layoutBounds]);

    // Initialize zoom to defaultZoom when sectorsCount changes
    useEffect(() => {
        setZoom(defaultZoom);
    }, [defaultZoom]);

    // Build list of valid tree positions for worker targeting
    const treePositions = useMemo(() => {
        const positions: { r: number, c: number, s: number }[] = [];
        for (let s = 0; s < sectorsCount; s++) {
            const parcel = displayParcels[s];
            if (!parcel) continue;
            const parcelSize = parcel.size ? Number(parcel.size) : 0.5;
            const maxTrees = Math.floor(parcelSize * 400);
            const planted = parcel.plantedTrees ? Number(parcel.plantedTrees) : 0;
            const scaleFactor = Math.max(1, Math.ceil(maxTrees / 25));
            const visualTreesCount = planted > 0 ? Math.min(25, Math.max(1, Math.ceil(Math.sqrt(planted / maxTrees) * 25))) : 0;
            const treeSlots = getDeterministicSlots(visualTreesCount, parcel.id);

            for (let idx = 0; idx < 25; idx++) {
                if (treeSlots.has(idx)) {
                    const r = Math.floor(idx / SECTOR_SIZE);
                    const c = idx % SECTOR_SIZE;
                    positions.push({ r, c, s });
                }
            }
        }
        return positions;
    }, [displayParcels, sectorsCount]);

    // Fixed Workers (NPCs) with Manhattan Movement and Seasonal Behavior
    const [workerPos, setWorkerPos] = useState({ r: 0, c: 0, s: 0, targetR: 2, targetC: 2, targetS: 0, pauseTicks: 0, onBridge: false, bridgeProgress: 0, hopS: -1, route: [] as RouteWaypoint[], routeDestR: -1, routeDestC: -1 });
    const [helperPos, setHelperPos] = useState({ r: 4, c: 4, s: 0, targetR: 1, targetC: 1, targetS: 0, pauseTicks: 0, onBridge: false, bridgeProgress: 0, hopS: -1, route: [] as RouteWaypoint[], routeDestR: -1, routeDestC: -1 });

    // Machine "walkers" — reuse the exact same NpcState shape/advanceNpc logic
    // as the worker/helper above, added 2026-08-03 to test whether machines can
    // use the path lattice/bridges at all (they hadn't moved before this; they
    // were parked in a static row and only drifted with a decorative sine-wave
    // patrol unrelated to the actual path network).
    const [tractorPos, setTractorPos] = useState({ r: 1, c: 1, s: 0, targetR: 3, targetC: 3, targetS: 0, pauseTicks: 0, onBridge: false, bridgeProgress: 0, hopS: -1, route: [] as RouteWaypoint[], routeDestR: -1, routeDestC: -1 });
    const [sprayerPos, setSprayerPos] = useState({ r: 3, c: 1, s: 0, targetR: 1, targetC: 3, targetS: 0, pauseTicks: 0, onBridge: false, bridgeProgress: 0, hopS: -1, route: [] as RouteWaypoint[], routeDestR: -1, routeDestC: -1 });
    const [shakerPos, setShakerPos] = useState({ r: 0, c: 4, s: 0, targetR: 4, targetC: 0, targetS: 0, pauseTicks: 0, onBridge: false, bridgeProgress: 0, hopS: -1, route: [] as RouteWaypoint[], routeDestR: -1, routeDestC: -1 });
    const [prunerPos, setPrunerPos] = useState({ r: 4, c: 0, s: 0, targetR: 0, targetC: 4, targetS: 0, pauseTicks: 0, onBridge: false, bridgeProgress: 0, hopS: -1, route: [] as RouteWaypoint[], routeDestR: -1, routeDestC: -1 });

    const hasHelper = !!(hiredLabor && hiredLabor.length > 0);

    useEffect(() => {
        const interval = setInterval(() => {
            // 1. Update Owner Worker
            setWorkerPos(prev => advanceNpc(prev, {
                phase: seasonStyles.phase, sectorsCount, treePositions,
                pauseHarvest: 50, pauseSpring: 25, pauseDormancy: 120,
                shelterA: { r: 0, c: 0 }, shelterB: { r: 4, c: 4 }
            }));

            // 2. Update Helper Worker (if present)
            if (hasHelper) {
                setHelperPos(prev => advanceNpc(prev, {
                    phase: seasonStyles.phase, sectorsCount, treePositions,
                    pauseHarvest: 40, pauseSpring: 20, pauseDormancy: 100,
                    shelterA: { r: 0, c: SECTOR_SIZE - 1 }, shelterB: { r: 4, c: 0 }
                }));
            }

            // 3. Update active machine walkers — each only ticks while its
            // automationConfig flag is on, so an idle/unowned machine doesn't
            // silently drift in the background.
            if (automationConfig?.hasTractor) {
                setTractorPos(prev => advanceNpc(prev, {
                    phase: seasonStyles.phase, sectorsCount, treePositions,
                    pauseHarvest: 30, pauseSpring: 30, pauseDormancy: 60,
                    shelterA: { r: 0, c: 0 }, shelterB: { r: 4, c: 4 }
                }));
            }
            if (automationConfig?.hasSprayer) {
                setSprayerPos(prev => advanceNpc(prev, {
                    phase: seasonStyles.phase, sectorsCount, treePositions,
                    pauseHarvest: 30, pauseSpring: 30, pauseDormancy: 60,
                    shelterA: { r: 4, c: 0 }, shelterB: { r: 0, c: 4 }
                }));
            }
            if (automationConfig?.hasHarvesters) {
                setShakerPos(prev => advanceNpc(prev, {
                    phase: seasonStyles.phase, sectorsCount, treePositions,
                    pauseHarvest: 30, pauseSpring: 30, pauseDormancy: 60,
                    shelterA: { r: 0, c: 4 }, shelterB: { r: 4, c: 0 }
                }));
            }
            if (automationConfig?.hasPruner) {
                setPrunerPos(prev => advanceNpc(prev, {
                    phase: seasonStyles.phase, sectorsCount, treePositions,
                    pauseHarvest: 30, pauseSpring: 30, pauseDormancy: 60,
                    shelterA: { r: 4, c: 4 }, shelterB: { r: 0, c: 0 }
                }));
            }
        }, 30);
        return () => clearInterval(interval);
    }, [sectorsCount, treePositions, seasonStyles.phase, hasHelper, automationConfig]);

    // Static entities (soil/tree/perimeter/bridge) — split out from the NPC/machine
    // entities below so this memo depends ONLY on parcel data, not on the 30ms NPC
    // tick. Before this split, soil/tree/perimeter/bridge divs were all recreated
    // (new entity objects, new inline style objects) on every single NPC tick even
    // though none of their values ever change from that — wasted work, and a likely
    // contributor to an intermittent unclipped-rectangle flash reported on the
    // Perimeter div (clip-path + transform elements can drop a frame of clipping
    // when their compositing layer is torn down and rebuilt this often).
    const staticEntities = useMemo(() => {
        const entities: any[] = [];

        for (let s = 0; s < sectorsCount; s++) {
            const parcel = displayParcels[s];
            if (!parcel) continue;

            const parcelSize = parcel.size ? Number(parcel.size) : 0.5;
            const maxTrees = Math.floor(parcelSize * 400);
            const planted = parcel.plantedTrees ? Number(parcel.plantedTrees) : 0;
            const scaleFactor = Math.max(1, Math.ceil(maxTrees / 25));
            const visualTreesCount = planted > 0 ? Math.min(25, Math.max(1, Math.ceil(Math.sqrt(planted / maxTrees) * 25))) : 0;
            const treeSlots = getDeterministicSlots(visualTreesCount, parcel.id);

            for (let idx = 0; idx < 25; idx++) {
                const r = Math.floor(idx / SECTOR_SIZE);
                const c = idx % SECTOR_SIZE;
                const { x, y } = projectToIso(r, c, s);

                // 1. Soil Plane
                // Every tile draws its slice of the sector's path lattice: the lanes run
                // along the tile BOUNDARIES in both isometric axes (reviewed red-line
                // sketch, 2026-07-31), so trees sit in the cells and workers/machines
                // travel between the tree rows. Drawn per-tile so each lane slice
                // inherits its tile's own depth key (see zIndex note below).
                entities.push({
                    type: 'soil',
                    key: `soil-${idx}-${s}`,
                    parcelId: parcel.id,
                    parcel,
                    x, y, r, c, s,
                    tileRow: r,
                    tileCol: c,
                    // Depth is keyed off the continuous projected y (not the coarse (r+c)
                    // tile bucket) so painter's-algorithm order matches actual screen
                    // position — trees and NPCs share this same depth key below, which is
                    // required since MechanicalTree's canopy/shadow footprint spans several
                    // tile-rows of vertical overhang and would otherwise out- or under-rank
                    // NPCs at a nearby but not identical row.
                    zIndex: s * 100000 + Math.round(y * 10)
                });

                // 2. Tree (only if this slot is selected)
                if (treeSlots.has(idx)) {
                    entities.push({
                        type: 'tree',
                        key: `tree-${idx}-${s}`,
                        parcel,
                        x, y,
                        seed: (s * 100) + idx,
                        delay: (idx % 7) * -0.8,
                        zIndex: depthKey(s, y, TREE_Z_OFFSET)
                    });
                }
            }

            // 4. Brass Perimeter (The Platform Border)
            const center = projectToIso(2, 2, s);
            entities.push({
                type: 'perimeter',
                key: `perimeter-${s}`,
                x: center.x,
                y: center.y,
                s,
                zIndex: s * 100000 - 50000
            });

            // 5. Visual Bridge
            //
            // Anchored on the SAME segment the NPC crossing interpolates over (see the
            // onBridge branch below): from the exit tile's centre in the middle of this
            // sector's shared edge to the entry tile's centre opposite. Derived from
            // projectToIso rather than hard-coded, so it follows tile size, SECTOR_GAP
            // and the sector layout. It used to be a 92px HORIZONTAL bar at the exit
            // tile's y, covering about a quarter of the span, off the walked line.
            // One bridge per shared edge. With the diamond layout a sector can have
            // up to four neighbours, and consecutive INDICES are not necessarily
            // adjacent (parcels 0 and 3 sit diagonally, sharing no edge), so this
            // pairs by super-grid adjacency instead of by `s + 1`. Only `t > s` is
            // considered, so each edge yields exactly one bridge.
            for (let t = s + 1; t < sectorsCount; t++) {
                const span = getBridgeGeometry(s, t);
                if (!span) continue;
                entities.push({
                    type: 'bridge',
                    key: `bridge-${s}-${t}`,
                    x: span.midX,
                    y: span.midY,
                    length: span.deckLength,
                    angleDeg: span.angleDeg,
                    // Unit vectors of the two isometric diagonals, so the deck can be
                    // laid out as a parallelogram IN the iso plane. A plain rotate()
                    // keeps the cross axis at 90 degrees to travel, which in isometric
                    // reads as a slab standing up out of the ground.
                    dirX: (span.to.x - span.from.x) / span.length,
                    dirY: (span.to.y - span.from.y) / span.length,
                    s,
                    // ABOVE the fields. The deck runs from one parcel's edge tile,
                    // across the gap, into the neighbour's edge tile, so roughly half of
                    // its 94px length lies over a field; at zIndex -1 that half hid under
                    // the tiles and the bridge read as a stub in the gap with its other
                    // half missing (reported from a screenshot with the missing part
                    // drawn in). A plank resting on both fields' edges is the intended
                    // look. 40 clears the tiles — GroundParcel renders with Tailwind
                    // `z-0`, ignoring the y-based zIndex computed for soil entities — and
                    // stays far below trees and NPCs, which use `s * 100000 + ...`.
                    zIndex: 40
                });
            }
        }

        // 7. Aprons (UX-16): lawn + road on every OUTER edge, the spur into the orchard beside it. Pushed
        // with their own depth keys (far below / just above soil) and never touching any other entity's.
        if (showAprons) {
            const slotTiles = BUILDING_SLOTS.map((k) => BUILDING_SLOT_TILES[k]);
            const ground = orchardGround(sectorsCount, sectorCell, slotTiles);
            // The road network is ONE entity, drawn in one pass: turns, junctions and the spurs to the doors of
            // the OWNED buildings (like the buildings themselves, nothing for an unowned slot).
            const owned: Record<string, TilePoint> = {};
            for (const k of BUILDING_SLOTS) if (buildingsConfig?.[k]?.owned) owned[k] = BUILDING_SLOT_TILES[k];
            entities.push({ type: 'roads', key: 'roads', pieces: roadPieces(ground, owned), zIndex: -900_000, buildings: Object.keys(owned) });
            for (const g of ground) {
                for (const apron of g.aprons) {
                    entities.push({ type: 'apron', key: `apron-${g.sector}-${apron.edge}`, apron, kind: 'lawn', zIndex: -1_000_000 + g.sector });
                    // Sorted just after the soil tile the drive enters (the tile on the middle of this edge).
                    const tile = { NW: [2, 0], NE: [0, 2], SE: [2, 4], SW: [4, 2] }[apron.edge];
                    const mid = projectToIso(tile[0], tile[1], g.sector);
                    entities.push({ type: 'apron', key: `apron-spur-${g.sector}-${apron.edge}`, apron, kind: 'spur', zIndex: g.sector * 100000 + Math.round(mid.y * 10) + 1 });
                }
            }
        }

        // 6. Owned buildings (UX-14). Pushed ONCE, for sector 0 only: infrastructure is
        // farm-level state in Types.PlayerFarm, not a per-parcel property, so repeating the
        // buildings on every sector would misrepresent what the player owns. Slots, depth key
        // and the sprite path all come from config/buildingSlots.ts and the shared resolver.
        if (displayParcels[0] && sectorsCount > 0) {
            entities.push(...buildBuildingEntities(buildingsConfig, season, projectToIso, 0));
        }

        return entities;
    }, [displayParcels, sectorsCount, buildingsConfig, season, showAprons]);

    // Resolves an NpcState's world position, handling the on-bridge interpolation
    // the same way for workers, the helper, and (as of 2026-08-03) machines —
    // shared so machines walk the exact lattice/bridge geometry already proven
    // for the worker NPCs, instead of a separate ad-hoc motion.
    const npcWorldPos = (pos: { r: number; c: number; s: number; onBridge: boolean; bridgeProgress: number; hopS: number }) => {
        if (pos.onBridge) {
            const span = getBridgeGeometry(pos.s, pos.hopS);
            const here = projectToIso(pos.r, pos.c, pos.s);
            const posA = span ? span.from : here;
            const posB = span ? span.to : here;
            return {
                x: posA.x + (posB.x - posA.x) * pos.bridgeProgress,
                y: posA.y + (posB.y - posA.y) * pos.bridgeProgress
            };
        }
        return projectToIso(pos.r, pos.c, pos.s);
    };

    // NPC + machine entities — split from staticEntities above so parcel-only
    // changes don't touch these, and vice versa the 30ms movement tick doesn't
    // touch soil/tree/perimeter/bridge.
    const dynamicEntities = useMemo(() => {
        const entities: any[] = [];

        // 3. Owner Worker NPC
        const wPos = npcWorldPos(workerPos);
        entities.push({
            type: 'npc',
            key: 'npc-worker-1',
            x: wPos.x,
            y: wPos.y,
            role: 'owner',
            zIndex: workerPos.s * 100000 + Math.round(wPos.y * 10) + 5
        });

        // 3b. Helper Worker NPC (if active)
        if (hasHelper) {
            const hPos = npcWorldPos(helperPos);
            entities.push({
                type: 'npc',
                key: 'npc-helper-1',
                x: hPos.x,
                y: hPos.y,
                role: 'helper',
                zIndex: helperPos.s * 100000 + Math.round(hPos.y * 10) + 5
            });
        }

        // 4. Machines — walk the SAME lattice/bridge route the worker NPCs use
        // (see the shared tick effect above), so this doubles as a test of
        // whether machines can use the path network at all. Gated per-machine
        // by automationConfig so nothing new appears unless a caller opts in.
        // Where a parked/idle machine ends up when not "working" is explicitly
        // undecided — this is movement-capability validation only.
        const machineWalkers: { flag: boolean | undefined; type: string; pos: typeof workerPos }[] = [
            { flag: automationConfig?.hasTractor, type: 'tractor', pos: tractorPos },
            { flag: automationConfig?.hasSprayer, type: 'sprayer', pos: sprayerPos },
            { flag: automationConfig?.hasHarvesters, type: 'shaker', pos: shakerPos },
            { flag: automationConfig?.hasPruner, type: 'pruner', pos: prunerPos },
        ];
        machineWalkers.forEach(({ flag, type, pos }) => {
            if (!flag) return;
            const mPos = npcWorldPos(pos);
            entities.push({
                type: 'machine',
                key: `machine-${type}`,
                machineType: type,
                x: mPos.x,
                y: mPos.y,
                zIndex: pos.s * 100000 + Math.round(mPos.y * 10) + 4
            });
        });

        return entities;
    }, [workerPos, helperPos, hasHelper, tractorPos, sprayerPos, shakerPos, prunerPos, automationConfig]);

    const worldEntities = useMemo(
        () => [...staticEntities, ...dynamicEntities].sort((a, b) => a.zIndex - b.zIndex),
        [staticEntities, dynamicEntities]
    );

    return (
        <div
            className={cn("w-full h-full relative overflow-visible rounded-t-[2rem] border-b-4 shadow-[inset_0_20px_50px_rgba(0,0,0,0.8)] touch-none transition-colors duration-1000", countyStyles.bg)}
            style={{ borderColor: 'var(--brass-primary)' }}
            onClick={handleBackgroundClick}
        >
            {/* Global Ambient Lighting */}
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(255,215,0,0.15)_0%,transparent_60%)] pointer-events-none z-0"></div>
            <div className="absolute inset-0" style={{ backgroundImage: countyStyles.overlay }}></div>
            {countyStyles.mist && <div className={cn("absolute bottom-0 w-full h-1/2 pointer-events-none z-10", countyStyles.mist)}></div>}

            {/* Tilt-Shift Overlay */}
            <div
                className="absolute inset-0 pointer-events-none z-50 backdrop-blur-[4px]"
                style={{
                    WebkitMaskImage: 'linear-gradient(to bottom, black 0%, transparent 15%, transparent 85%, black 100%)',
                    maskImage: 'linear-gradient(to bottom, black 0%, transparent 15%, transparent 85%, black 100%)'
                }}
            />

            {/* Camera Viewport (Isometric Perspective setup) */}
            <div
                className="w-full h-full flex items-center justify-center p-4 transition-all duration-700 overflow-visible"
                style={{ perspective: '1200px' }}
            >
                {/* Viewport: No main rotation, pure 2D space with mathematical projection */}
                <div
                    className="relative overflow-hidden cursor-default bg-transparent w-full h-full"
                >
                    {/* Mechanical Zoom Controls */}
                    <div className="absolute bottom-6 left-6 z-20 flex flex-col gap-1 bg-slate-950/80 backdrop-blur-md border border-[var(--brass-primary)]/40 p-1 rounded-lg shadow-lg pointer-events-auto">
                        <button
                            onClick={() => setZoom(z => Math.min(2.0, z + 0.1))}
                            className="w-6 h-6 flex items-center justify-center rounded bg-gradient-to-b from-[#d4af37] to-[#8a5a00] hover:from-[#f5d08a] hover:to-[#d4af37] text-slate-950 font-bold border border-[#ffdf99] shadow active:scale-90 transition-all text-xs"
                            title="Zoom In"
                        >
                            <Plus className="h-3.5 w-3.5" strokeWidth={3} />
                        </button>
                        <button
                            onClick={() => setZoom(z => Math.max(0.4, z - 0.1))}
                            className="w-6 h-6 flex items-center justify-center rounded bg-gradient-to-b from-[#d4af37] to-[#8a5a00] hover:from-[#f5d08a] hover:to-[#d4af37] text-slate-950 font-bold border border-[#ffdf99] shadow active:scale-90 transition-all text-xs"
                            title="Zoom Out"
                        >
                            <Minus className="h-3.5 w-3.5" strokeWidth={3} />
                        </button>
                        <button
                            onClick={() => setZoom(defaultZoom)}
                            className="w-6 h-6 flex items-center justify-center rounded bg-slate-900 border border-slate-700 hover:bg-slate-800 text-slate-300 font-mono text-[8px] active:scale-90 transition-all"
                            title="Reset Zoom"
                        >
                            RST
                        </button>
                    </div>
                    {/* 2D Isometric World */}
                    <div
                        className="absolute inset-0 flex items-center justify-center pointer-events-auto"
                        style={{ transform: `scale(${zoom})` }}
                    >
                        <SeasonalVFX season={seasonStyles.phase} />
                        <div
                            className="relative"
                            style={{
                                // Exact algebraic size of the isometric world. With the
                                // diamond sector layout it spreads in BOTH axes, so it is
                                // measured from the actual sector cells rather than assuming
                                // a single horizontal row of sectors.
                                width: `${layoutBounds.width}px`,
                                height: `${layoutBounds.height}px`
                            }}
                        >
                            {/* Sectors placed up-right of the first have negative world x/y;
                                this shifts the whole world so nothing is clipped, keeping
                                projectToIso itself free of layout padding. */}
                            <div
                                className="absolute"
                                style={{ left: `${-layoutBounds.minX}px`, top: `${-layoutBounds.minY}px` }}
                            >
                            {worldEntities.map((entity) => {
                                if (entity.type === 'soil') {
                                    return (
                                        <GroundParcel
                                            key={entity.key}
                                            x={entity.x}
                                            y={entity.y}
                                            styles={seasonStyles}
                                            parcelId={entity.parcelId}
                                            parcel={entity.parcel}
                                            tileRow={entity.tileRow}
                                            tileCol={entity.tileCol}
                                            isSelected={selectedParcel?.id === entity.parcelId}
                                            onClick={(e: any) => {
                                                e.stopPropagation();
                                                const p = displayParcels.find(p => p.id === entity.parcelId);
                                                if (p) {
                                                    if (navigator.vibrate) navigator.vibrate(20);
                                                    setSelectedParcel({ id: p.id, screenX: e.clientX, screenY: e.clientY, parcel: p });
                                                }
                                            }}
                                        />
                                    );
                                }

                                if (entity.type === 'roads') {
                                    return (
                                        <RoadsCanvas key={entity.key} pieces={entity.pieces} buildings={entity.buildings} phase={seasonStyles.phase} />
                                    );
                                }

                                if (entity.type === 'apron') {
                                    return (
                                        <ApronCanvas
                                            key={entity.key}
                                            apron={entity.apron}
                                            kind={entity.kind}
                                            phase={seasonStyles.phase}
                                            seed={entity.apron.sector * 131 + entity.apron.edge.charCodeAt(0) * 17 + entity.apron.edge.charCodeAt(1)}
                                        />
                                    );
                                }

                                if (entity.type === 'tree') {
                                    return (
                                        <div key={entity.key} style={{ zIndex: entity.zIndex, position: 'absolute' }}>
                                            <MechanicalTree
                                                x={entity.x}
                                                y={entity.y}
                                                parcel={entity.parcel}
                                                styles={seasonStyles}
                                                delay={entity.delay}
                                                seed={entity.seed}
                                                isSelected={selectedParcel?.id === entity.parcel.id}
                                                isHarvested={entity.parcel.lastHarvest === BigInt(seasonNumber)}
                                                onClick={() => {
                                                    if (navigator.vibrate) navigator.vibrate(20);
                                                    const element = document.querySelector(`[data-parcel-id="${entity.parcel.id}"]`);
                                                    const rect = element?.getBoundingClientRect() || { x: window.innerWidth / 2, y: window.innerHeight / 2, width: 0, height: 0 };
                                                    setSelectedParcel({ id: entity.parcel.id, screenX: rect.x + rect.width / 2, screenY: rect.y + rect.height / 2, parcel: entity.parcel });
                                                    setSelectedEntity({ id: entity.key, type: 'tree' });
                                                }}
                                            />
                                        </div>
                                    );
                                }

                                if (entity.type === 'npc') {
                                    return (
                                        <div key={entity.key} style={{ zIndex: entity.zIndex, position: 'absolute' }}>
                                            <WorkerNPC
                                                x={entity.x}
                                                y={entity.y}
                                                phase={seasonStyles.phase}
                                                role={entity.role}
                                                isSelected={selectedEntity?.id === entity.key}
                                                onClick={() => {
                                                    if (navigator.vibrate) navigator.vibrate(20);
                                                    setSelectedEntity({ id: entity.key, type: 'worker' });
                                                }}
                                            />
                                        </div>
                                    );
                                }

                                if (entity.type === 'machine') {
                                    return (
                                        <div key={entity.key} style={{ zIndex: entity.zIndex, position: 'absolute' }}>
                                            <MachineSprite
                                                x={entity.x}
                                                y={entity.y}
                                                machineType={entity.machineType}
                                                seed={entity.machineType.length * 7}
                                            />
                                        </div>
                                    );
                                }

                                if (entity.type === 'building') {
                                    // A raster <img>, not a canvas: e2e selects it by data-building.
                                    // Anchored bottom-centre on its slot tile. pointer-events-none: click
                                    // behaviour is plan 09-10's scope, and a dead click target is the
                                    // defect class this phase removes.
                                    return (
                                        <img
                                            key={entity.key}
                                            data-building={entity.buildingType}
                                            src={entity.src}
                                            alt=""
                                            draggable={false}
                                            className="absolute pointer-events-none select-none"
                                            style={{
                                                left: `${entity.x}px`,
                                                top: `${entity.y + BUILDING_Y_OFFSET}px`,
                                                width: `${BUILDING_WIDTH_IN_TILES * TILE_W}px`,
                                                height: 'auto',
                                                maxWidth: 'none', // the world wrapper is 0px wide; a global img max-width:100% would collapse the sprite to 0x0
                                                transform: 'translate(-50%, -100%)',
                                                zIndex: entity.zIndex,
                                            }}
                                        />
                                    );
                                }

                                if (entity.type === 'perimeter') {
                                    return (
                                        <div
                                            key={entity.key}
                                            className="absolute pointer-events-none border-[3.5px] border-[#C9A84C]/50"
                                            style={{
                                                left: `${entity.x}px`,
                                                top: `${entity.y}px`,
                                                width: `${SECTOR_SIZE * TILE_W + 16}px`, // Slight padding
                                                height: `${SECTOR_SIZE * TILE_H + 8}px`,
                                                transform: 'translate(-50%, -50%)', // Center on sector center
                                                clipPath: 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)',
                                                zIndex: entity.zIndex,
                                                boxShadow: '0 30px 60px rgba(0,0,0,0.8), inset 0 0 30px rgba(201,168,76,0.2)',
                                                background: 'rgba(201, 168, 76, 0.03)'
                                            }}
                                        />
                                    );
                                }

                                if (entity.type === 'bridge') {
                                    return (
                                        <div
                                            key={entity.key}
                                            className="absolute pointer-events-none"
                                            style={{
                                                left: `${entity.x}px`,
                                                top: `${entity.y}px`,
                                                width: `${entity.length}px`,
                                                height: `${BRIDGE_DECK}px`,
                                                background: 'linear-gradient(to bottom, #8C7853, #C9A84C, #8C7853)',
                                                // matrix maps the deck's local x onto the travel
                                                // diagonal and its local y onto the other iso
                                                // diagonal (the mirrored one).
                                                //
                                                // ORDER MATTERS: the centring translate must come
                                                // FIRST so it happens in unsheared space. Written
                                                // the other way round the -50% is measured in the
                                                // sheared frame, which displaced every deck by
                                                // M*(-w/2,-h/2)+(w/2,h/2) — (-7.2, +21.6) for the
                                                // u-axis crossings, i.e. half a tile down off the
                                                // gap, so half the plank fell outside it.
                                                transform: `translate(-50%, -50%) matrix(${entity.dirX}, ${entity.dirY}, ${entity.dirX}, ${-entity.dirY}, 0, 0)`,
                                                zIndex: entity.zIndex,
                                                boxShadow: '0 5px 10px rgba(0,0,0,0.6)',
                                                borderRadius: '2px'
                                            }}
                                        >
                                            <div className="absolute inset-x-0 top-1/2 h-[1px] bg-black/50" />
                                        </div>
                                    );
                                }

                                return null;
                            })}
                            </div>
                        </div>
                    </div>
                </div>

                {/* Storage Silo (Fixed UI Overlay) */}
                <div className="absolute top-8 left-8 z-20 flex items-end gap-3 pointer-events-none">
                    <div className="flex flex-col items-center">
                        <div className="w-12 h-32 brass-rim bg-[var(--charcoal)] rounded-t-full relative overflow-hidden flex items-end shadow-[0_0_30px_rgba(0,0,0,0.8)] border-2 border-[var(--brass-primary)]">
                            <div className="w-full bg-[var(--emerald-glow)] shadow-[0_0_20px_var(--emerald-glow)] transition-all duration-1000 origin-bottom" style={{ height: `${maxCapacity > 0 ? Math.min(100, (totalCherries / maxCapacity) * 100) : 0}%` }}>
                                <div className="w-full h-full bg-gradient-to-t from-transparent to-white/30 animate-pulse"></div>
                            </div>
                            <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_30%,rgba(255,255,255,0.2)_0%,transparent_50%)]"></div>
                        </div>
                        <span className="text-[10px] font-mono text-[var(--brass-primary)] mt-3 uppercase tracking-widest font-bold drop-shadow-[0_0_5px_rgba(0,0,0,1)]">Storage</span>
                        <span className="text-[8px] font-mono text-slate-400 mt-1 drop-shadow-[0_0_3px_rgba(0,0,0,1)]">{totalCherries.toLocaleString()} / {maxCapacity.toLocaleString()} kg</span>
                    </div>

                    {/* Orchard Info (total trees / location / soil) — previously nowhere in the UI */}
                    <div className="flex flex-col gap-1 max-w-[250px] bg-black/50 border border-[var(--brass-primary)]/40 rounded-lg px-3 py-2 backdrop-blur-sm" data-orchard-info>
                        <div className="flex items-center gap-2 text-[10px] font-mono">
                            <Trees className="h-3 w-3 text-[var(--brass-primary)] flex-shrink-0" />
                            <span className="text-slate-300">{orchardSummary.totalTrees.toLocaleString()} trees</span>
                        </div>
                        {orchardSummary.totalTrees > 0 && orchardSummary.youngTrees > 0 && (
                            <div className="flex items-start gap-2 text-[10px] font-mono" data-orchard-trees>
                                <Sprout className="h-3 w-3 text-[var(--emerald-glow)] flex-shrink-0" />
                                <span className="text-slate-300">
                                    {orchardSummary.matureTrees.toLocaleString()} mature · {orchardSummary.youngTrees.toLocaleString()} young (full crop in {orchardSummary.yearsToFull} {orchardSummary.yearsToFull === 1 ? 'yr' : 'yrs'})
                                </span>
                            </div>
                        )}
                        {orchardSummary.organicStatus && (
                            <div className="flex items-start gap-2 text-[10px] font-mono" data-orchard-organic>
                                <Leaf className="h-3 w-3 text-[var(--emerald-glow)] flex-shrink-0" />
                                <span className="text-slate-300">
                                    Organic: conversion season {orchardSummary.organicStatus.seasonOfEight} of 8, certified in {orchardSummary.organicStatus.seasonsLeft} {orchardSummary.organicStatus.seasonsLeft === 1 ? 'season' : 'seasons'} · first organic harvest: Summer, year {orchardSummary.organicStatus.firstOrganicHarvestYear}
                                </span>
                            </div>
                        )}
                        {!orchardSummary.organicStatus && orchardSummary.certifiedParcels > 0 && (
                            <div className="flex items-start gap-2 text-[10px] font-mono" data-orchard-organic>
                                <Leaf className="h-3 w-3 text-[var(--emerald-glow)] flex-shrink-0" />
                                <span className="text-slate-300">Organic: certified</span>
                            </div>
                        )}
                        {supplies && (
                            <div className="flex items-start gap-2 text-[10px] font-mono" data-orchard-supplies>
                                <FlaskConical className="h-3 w-3 mt-px text-[var(--brass-primary)] flex-shrink-0" />
                                <span className="text-slate-300">
                                    Fertilizer {supplies.fertilizers.toLocaleString('en-US')} · Organic treatment {supplies.organicTreatments.toLocaleString('en-US')} · Pesticide {supplies.pesticides.toLocaleString('en-US')}
                                </span>
                            </div>
                        )}
                        {orchardSummary.locationLabel && (
                            <div className="flex items-center gap-2 text-[10px] font-mono">
                                <MapPin className="h-3 w-3 text-[var(--brass-primary)] flex-shrink-0" />
                                <span className="text-slate-300">{orchardSummary.locationLabel}</span>
                            </div>
                        )}
                        {(orchardSummary.avgFertility !== null || orchardSummary.avgHumidity !== null) && (
                            <div className="flex items-center gap-2 text-[10px] font-mono">
                                <Sprout className="h-3 w-3 text-[var(--brass-primary)] flex-shrink-0" />
                                <span className="text-slate-300">
                                    {orchardSummary.avgFertility !== null && `Fertility ${Math.round(orchardSummary.avgFertility * 100)}%`}
                                    {orchardSummary.avgFertility !== null && orchardSummary.avgHumidity !== null && ' · '}
                                    {orchardSummary.avgHumidity !== null && `Humidity ${Math.round(orchardSummary.avgHumidity * 100)}%`}
                                </span>
                            </div>
                        )}
                    </div>
                </div>

                {/* Radial Menu Overlay (HTML Space, mapped from screenX/screenY) */}
                {selectedParcel && (
                    <div className="fixed inset-0 z-50 pointer-events-none">
                        <div className="absolute w-0 h-0 pointer-events-auto" style={{ left: selectedParcel.screenX, top: selectedParcel.screenY }}>
                            <div className="relative">
                                {/* Background Blur Circle */}
                                <div className="absolute inset-0 -m-24 bg-black/60 backdrop-blur-md rounded-full animate-in zoom-in-50 duration-200 border border-[var(--brass-primary)]/30 shadow-[0_0_50px_rgba(0,0,0,0.8)]" />

                                {[
                                    { id: 'water', Icon: Droplets, label: 'Irrigate', angle: -135, color: 'bg-blue-900', shadow: 'rgba(30,58,138,0.8)' },
                                    { id: 'prune', Icon: Scissors, label: 'Prune', angle: -45, color: 'bg-slate-800', shadow: 'rgba(30,41,59,0.8)' },
                                    { id: 'fertilize', Icon: Leaf, label: 'Fertilize', angle: 135, color: 'bg-emerald-900', shadow: 'rgba(6,78,59,0.8)' },
                                    { id: 'harvest', Icon: Cherry, label: 'Harvest', angle: 45, color: 'bg-rose-900', shadow: 'rgba(136,19,55,0.8)' },
                                    { id: 'plant', Icon: Sprout, label: 'Plant', angle: 180, color: 'bg-emerald-700', shadow: 'rgba(4,120,87,0.8)' },
                                    { id: 'organic', Icon: ScrollText, label: 'Organic', angle: 0, color: 'bg-green-800', shadow: 'rgba(22,101,52,0.8)' }
                                ].map((action, i) => {
                                    const rad = (action.angle * Math.PI) / 180;
                                    const radius = 70;
                                    const tx = Math.cos(rad) * radius;
                                    const ty = Math.sin(rad) * radius;

                                    const isAlreadyHarvested = action.id === 'harvest' &&
                                        (selectedParcel.parcel.lastHarvest === BigInt(seasonNumber));
                                    // UX-12: gate on the GAME phase via isActionAllowed (the table App.tsx and
                                    // phaseGateParity.test.ts already use). This used to compare a per-action
                                    // `phases` list with `seasonStyles.phase`, a VISUAL phase (Dormancy/Awakening/
                                    // Bloom/Harvest/Decay), so Plant and Organic (['Investment']) never enabled
                                    // and Fertilize was offered in phases the game refuses.
                                    const isDisabled = !isActionAllowed(currentPhase, action.id as GameAction) || isAlreadyHarvested;

                                    // ECON-01 (plan 03-07): the fertilize entry's angle,
                                    // color, icon, shadow and phases gating are all
                                    // unchanged — only its click behavior changes,
                                    // below, from "dispatch immediately" to "open
                                    // the three-type picker".
                                    const buttonEl = (
                                        <button
                                            disabled={isDisabled}
                                            onClick={action.id === 'fertilize'
                                                // Rule 1 fix (03-07 Task 3, caught on a real-browser run, not
                                                // in jsdom): the fertilize button is a DOM descendant of the
                                                // container that has `onClick={handleBackgroundClick}`
                                                // (line ~1362). Every other radial action's `handleAction`
                                                // dispatches AND clears `selectedParcel` synchronously, so
                                                // that bubbled backdrop click was always a harmless no-op
                                                // re-clear. Fertilize instead relies on Radix's
                                                // `DropdownMenuTrigger` to open the picker and leave
                                                // `selectedParcel` set so the menu stays anchored — without
                                                // stopping propagation here, the same click event that opens
                                                // the dropdown also bubbles to `handleBackgroundClick`,
                                                // which unconditionally clears `selectedParcel` and unmounts
                                                // the just-opened menu in the same tick. Only stop
                                                // propagation, not the default: Radix's own open/close
                                                // logic (and its portalled content's outside-click
                                                // handling) must keep working unchanged.
                                                ? (e: React.MouseEvent) => e.stopPropagation()
                                                : () => handleAction(action.id)}
                                            className={cn(
                                                "absolute flex items-center justify-center w-14 h-14 border-2 border-[var(--brass-primary)] rounded-full transition-all duration-300 group",
                                                action.color,
                                                isDisabled ? "opacity-30 grayscale pointer-events-none" : "hover:scale-110 animate-in zoom-in"
                                            )}
                                            style={{
                                                transform: `translate(calc(-50% + ${tx}px), calc(-50% + ${ty}px))`,
                                                boxShadow: isDisabled ? 'none' : `0 0 20px ${action.shadow}`,
                                                animationDelay: `${i * 50}ms`
                                            }}
                                        >
                                            <action.Icon className="h-5 w-5" />
                                            <span className={cn(
                                                "absolute text-[12px] font-mono font-bold uppercase opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap drop-shadow-md",
                                                ty < 0 ? "-top-8" : "-bottom-8",
                                                action.id === 'harvest' ? "text-rose-300" :
                                                    action.id === 'water' ? "text-blue-300" :
                                                        action.id === 'fertilize' ? "text-emerald-300" :
                                                            action.id === 'plant' ? "text-emerald-300" :
                                                                action.id === 'organic' ? "text-green-300" : "text-slate-300"
                                            )}>
                                                {action.label}
                                            </span>
                                        </button>
                                    );

                                    if (action.id === 'fertilize') {
                                        return (
                                            <DropdownMenu key={action.id}>
                                                <DropdownMenuTrigger asChild>{buttonEl}</DropdownMenuTrigger>
                                                <FertilizerTypeMenu
                                                    isOrganic={!!(selectedParcel?.parcel?.isOrganic || selectedParcel?.parcel?.organicCertified)}
                                                    fertilizedThisSeason={selectedParcel?.parcel?.lastFertilized === BigInt(seasonNumber)}
                                                    // No pending flag threaded from App.tsx for this
                                                    // entry point yet (out of this task's file list —
                                                    // ImperialOrchard's caller isn't touched here);
                                                    // the parcel-card entry point (Task 1) already
                                                    // covers the loading-disable behavior.
                                                    isPending={false}
                                                    onSelect={handleFertilizerSelect}
                                                />
                                            </DropdownMenu>
                                        );
                                    }

                                    return <React.Fragment key={action.id}>{buttonEl}</React.Fragment>;
                                })}

                                <button onClick={() => setSelectedParcel(null)} className="absolute -translate-x-1/2 -translate-y-1/2 w-12 h-12 bg-black/90 border border-[var(--ruby-harvest)] rounded-full flex items-center justify-center text-[10px] font-bold text-white shadow-[0_0_20px_var(--ruby-harvest)] animate-in fade-in zoom-in duration-300 hover:bg-red-900 transition-colors pointer-events-auto">
                                    <X className="h-5 w-5" strokeWidth={3} />
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* Season Indicator Pill */}
                <div className="absolute top-6 right-6 bg-[#0f1115]/80 border border-[var(--brass-primary)]/40 px-6 py-3 rounded-full shadow-[0_5px_20px_rgba(0,0,0,0.8)] flex items-center gap-4 backdrop-blur-md z-20 pointer-events-none">
                    <span className="w-3 h-3 rounded-full animate-pulse shadow-lg" style={{ backgroundColor: seasonStyles.trunk === 'var(--copper-dormant)' ? '#FFBF00' : (seasonStyles.leaves !== 'transparent' ? 'var(--emerald-glow)' : '#FFF'), boxShadow: `0 0 10px ${seasonStyles.leaves !== 'transparent' ? 'var(--emerald-glow)' : '#FFF'}` }}></span>
                    <span className="text-sm uppercase font-bold font-mono tracking-[0.2em] text-[var(--brass-primary)] drop-shadow-md">{seasonStyles.phase}</span>
                </div>

                <style>{`
                    @keyframes wind-sway {
                        0%, 100% { transform: rotate(-1deg); }
                        50% { transform: rotate(1deg); }
                    }
                    @keyframes puff {
                        0% { transform: translate(-50%, 0) scale(1); opacity: 0.8; }
                        100% { transform: translate(-50%, -30px) scale(3); opacity: 0; }
                    }
                    @keyframes leaf-fall {
                        0% { transform: translate(0, 0) rotate(0deg); opacity: 0; }
                        10% { opacity: 1; }
                        100% { transform: translate(-40px, 80px) rotate(360deg); opacity: 0; }
                    }
                    @keyframes petal-fall {
                        0% { transform: translate(0, -20px) rotate(0deg) scale(1); opacity: 0; }
                        10% { opacity: 0.8; }
                        100% { transform: translate(-60px, 150px) rotate(720deg) scale(0.6); opacity: 0; }
                    }
                    @keyframes snow-fall {
                        0% { transform: translate(0, -10px) translateY(0); opacity: 0; }
                        10% { opacity: 0.9; }
                        100% { transform: translate(-20px, 160px); opacity: 0; }
                    }
                    @keyframes frost {
                        0%, 100% { transform: translate(0, 0); opacity: 0.3; }
                        50% { transform: translate(20px, 20px); opacity: 0.6; }
                    }
                    @keyframes shine {
                        0% { background-position: 200% 0%; }
                        100% { background-position: -200% 0%; }
                    }
                `}</style>
            </div>
        </div>
    );
};
