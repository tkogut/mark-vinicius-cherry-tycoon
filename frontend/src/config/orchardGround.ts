// Lawns and access roads on the OUTER edges of every parcel (UX-16).
//
// Pure geometry, no JSX and no canvas: given how many parcels the farm owns, say which edge of each
// sector has no neighbour (an OUTER edge) and where the lawn strip, the access road and the spur
// into the orchard lie, in the (row, col) tile coordinates `projectToIso` uses. The drawing lives in
// components/farm/orchardGroundArt.ts, the placement in ImperialOrchard.tsx.
//
// Frame: a sector's planted grid is rows/cols 0..4, i.e. the continuous box [-0.5, 4.5]. Tile
// centres sit on integers, so every number here that ends in .5 is a tile BOUNDARY.
//
// Screen geometry, for the edge names (verified against projectToIso, see orchardGround.test.ts):
//   +col is down-right, +row is down-left, so
//   NW edge = col -0.5  (neighbour v-1)      NE edge = row -0.5 (neighbour u+1)
//   SE edge = col  4.5  (neighbour v+1)      SW edge = row  4.5 (neighbour u-1)
//
// Rules:
//   * An edge is OUTER when the adjacent super-grid cell holds none of the farm's parcels. Only
//     outer edges get an apron; shared edges keep their bridges and paths exactly as before.
//   * Adding a parcel never moves an existing one (sectorCell fills shells), so an apron on a
//     formerly outer edge disappears and the new parcel's outer edges gain one.
//   * Where two outer edges meet at a corner the strips overlap and form an L; where a neighbour
//     exists along the strip's end, the strip stops half a gap past the grid so that it meets the
//     neighbour's strip in the middle of the gap (the strips and roads run on as one line).

export type ApronEdge = 'NW' | 'NE' | 'SE' | 'SW';
export const APRON_EDGES: readonly ApronEdge[] = ['NW', 'NE', 'SE', 'SW'];

export interface SectorCellLike { u: number; v: number }
export interface TileRect { r0: number; r1: number; c0: number; c1: number }
export interface TilePoint { row: number; col: number }

/** Planted grid is SECTOR_SIZE (5) tiles wide: continuous box [-0.5, 4.5]. */
export const GRID_MIN = -0.5;
export const GRID_MAX = 4.5;
/** SECTOR_GAP (72px) over TILE_W (96px): the lane between two shared sectors, in tiles. Pinned against projectToIso in the test. */
export const SECTOR_GAP_TILES = 0.75;
/** Minimum lawn depth, in tiles, measured from the grid edge outward. */
export const LAWN_DEPTH = 2;
/** The road lane, as distance outward from the grid edge: [near, far]. Its centre line is 0.45 tiles out. */
export const ROAD_NEAR = 0.2;
export const ROAD_FAR = 0.7;
/** Half width of the spur (the drive into the orchard) and how far it reaches inside the grid: to the middle of the crossing tile. */
export const SPUR_HALF_WIDTH = 0.4;
export const SPUR_INSIDE = 0.5;
/** The tile the bridges cross at, in both axes (ImperialOrchard's BRIDGE_ROW / BRIDGE_COL). */
export const SPUR_TILE = 2;
/** Gravel overlap where two collinear road segments meet across a gap. */
export const ROAD_OVERLAP = 0.03;

interface EdgeDef {
    /** 'col' edges (NW, SE) have a constant col and run along the rows; 'row' edges the other way round. */
    axis: 'col' | 'row';
    /** -1: the lawn lies at lower coordinates than the grid; +1: at higher. */
    dir: -1 | 1;
    edge: number;
    /** Super-grid neighbour. */
    du: number; dv: number;
    /** Edges at the start / end of the strip (low / high along-coordinate) and the neighbours there. */
    startEdge: ApronEdge; endEdge: ApronEdge;
}

const EDGE_DEFS: Record<ApronEdge, EdgeDef> = {
    NW: { axis: 'col', dir: -1, edge: GRID_MIN, du: 0, dv: -1, startEdge: 'NE', endEdge: 'SW' },
    SE: { axis: 'col', dir: 1, edge: GRID_MAX, du: 0, dv: 1, startEdge: 'NE', endEdge: 'SW' },
    NE: { axis: 'row', dir: -1, edge: GRID_MIN, du: 1, dv: 0, startEdge: 'NW', endEdge: 'SE' },
    SW: { axis: 'row', dir: 1, edge: GRID_MAX, du: -1, dv: 0, startEdge: 'NW', endEdge: 'SE' },
};

/**
 * What lies beyond one end of an edge's strip:
 *  - 'corner':    the adjacent edge of this sector is outer too, so the road TURNS into it (convex corner);
 *  - 'collinear': a neighbour continues this edge, so the road runs on across the gap;
 *  - 'concave':   a neighbour exists but ITS edge is shared (the pocket of an L), so the road turns the
 *                 other way, into the outer edge of the neighbour's neighbour.
 */
export type EndKind = 'corner' | 'collinear' | 'concave';

export interface Apron {
    sector: number;
    edge: ApronEdge;
    /** What the road does at the low (start) and high (end) along-coordinate of this edge. */
    ends: { start: EndKind; end: EndKind };
    /** Lawn depth in tiles (at least LAWN_DEPTH; more where a building slot lies further out). */
    depth: number;
    lawn: TileRect;
    road: TileRect;
    /** The drive from the road into the orchard, at the crossing tile of the edge's middle. */
    spur: TileRect;
    /** Slot tiles (from the `slots` argument) that stand on this lawn. */
    slotsCovered: TilePoint[];
}

export interface SectorGround {
    sector: number;
    cell: SectorCellLike;
    /** Outer edges, in NW, NE, SE, SW order. */
    outer: ApronEdge[];
    aprons: Apron[];
}

const key = (c: SectorCellLike) => `${c.u},${c.v}`;

/** Which of a sector's four edges have no neighbouring parcel. */
export function outerEdges(cell: SectorCellLike, occupied: ReadonlySet<string>): ApronEdge[] {
    return APRON_EDGES.filter((e) => {
        const d = EDGE_DEFS[e];
        return !occupied.has(key({ u: cell.u + d.du, v: cell.v + d.dv }));
    });
}

/** The rectangle between two outward distances of an edge, spanning [a0, a1] along it. */
function band(d: EdgeDef, near: number, far: number, a0: number, a1: number): TileRect {
    const lo = d.dir < 0 ? d.edge - far : d.edge + near;
    const hi = d.dir < 0 ? d.edge - near : d.edge + far;
    return d.axis === 'col' ? { r0: a0, r1: a1, c0: lo, c1: hi } : { r0: lo, r1: hi, c0: a0, c1: a1 };
}

/** Depth the lawn needs so that every slot tile on this edge's side stands on grass (never below LAWN_DEPTH). */
export function requiredDepth(edge: ApronEdge, slots: readonly TilePoint[]): number {
    const d = EDGE_DEFS[edge];
    let depth = LAWN_DEPTH;
    for (const s of slots) {
        const across = d.axis === 'col' ? s.col : s.row;
        const outward = d.dir < 0 ? d.edge - across : across - d.edge;
        // The slot is a tile centre: the lawn must reach the far boundary of its tile.
        if (outward > 0) depth = Math.max(depth, Math.ceil(outward + 0.5));
    }
    return depth;
}

/**
 * Aprons for a farm of `count` parcels.
 *
 * @param cellOf  super-grid cell of the i-th parcel (ImperialOrchard's `sectorCell`)
 * @param slots   building slot tiles; they are given to `slotSector` only (buildings are drawn once, on sector 0)
 */
export function orchardGround(
    count: number,
    cellOf: (i: number) => SectorCellLike,
    slots: readonly TilePoint[] = [],
    slotSector = 0,
): SectorGround[] {
    const cells = Array.from({ length: count }, (_, i) => cellOf(i));
    const occupied = new Set(cells.map(key));
    const half = SECTOR_GAP_TILES / 2;

    return cells.map((cell, sector) => {
        const outer = outerEdges(cell, occupied);
        const own = sector === slotSector ? slots : [];
        const depthOf = (e: ApronEdge) => requiredDepth(e, own);

        const aprons = outer.map((edge): Apron => {
            const d = EDGE_DEFS[edge];
            const depth = depthOf(edge);
            // How far the strip runs past the grid at each end (see EndKind): the lawn closes a corner with
            // the adjacent lawn's depth, meets a continuing neighbour in the middle of the gap, and in a
            // concave pocket reaches the far side of the neighbour's own lawn. The road is the same story.
            const endKind = (e: ApronEdge): EndKind => {
                const nd = EDGE_DEFS[e];
                const n = { u: cell.u + nd.du, v: cell.v + nd.dv };
                if (!occupied.has(key(n))) return 'corner';
                return occupied.has(key({ u: n.u + d.du, v: n.v + d.dv })) ? 'concave' : 'collinear';
            };
            const ends = { start: endKind(d.startEdge), end: endKind(d.endEdge) };
            const lawnOver = (k: EndKind, e: ApronEdge) =>
                k === 'corner' ? depthOf(e) : k === 'collinear' ? half : SECTOR_GAP_TILES;
            // 'collinear' overlaps its neighbour a hair so two gravel rects never leave a seam.
            const roadOver = (k: EndKind) =>
                k === 'corner' ? ROAD_FAR : k === 'collinear' ? half + ROAD_OVERLAP : SECTOR_GAP_TILES - ROAD_NEAR;
            const lawn = band(
                d, 0, depth,
                GRID_MIN - lawnOver(ends.start, d.startEdge),
                GRID_MAX + lawnOver(ends.end, d.endEdge),
            );
            const road = band(
                d, ROAD_NEAR, ROAD_FAR,
                GRID_MIN - roadOver(ends.start),
                GRID_MAX + roadOver(ends.end),
            );
            const spur = band(d, -SPUR_INSIDE, ROAD_FAR, SPUR_TILE - SPUR_HALF_WIDTH, SPUR_TILE + SPUR_HALF_WIDTH);
            const slotsCovered = own.filter((s) =>
                s.row >= lawn.r0 && s.row <= lawn.r1 && s.col >= lawn.c0 && s.col <= lawn.c1);
            return { sector, edge, ends, depth, lawn, road, spur, slotsCovered };
        });

        return { sector, cell, outer, aprons };
    });
}

/** The four corners of a rect, in drawing order (the polygon the canvas fills, after projection). */
export const rectCorners = (r: TileRect): TilePoint[] => [
    { row: r.r0, col: r.c0 }, { row: r.r0, col: r.c1 }, { row: r.r1, col: r.c1 }, { row: r.r1, col: r.c0 },
];

export const rectContains = (r: TileRect, p: TilePoint) =>
    p.row >= r.r0 && p.row <= r.r1 && p.col >= r.c0 && p.col <= r.c1;

// ---- The road network (UX-16, owner feedback: roads must turn and connect) --------------------------

/** Offset of a sector's frame in tile units, in the frame of sector 0 (+u is up-right = -row, +v is down-right = +col). */
export const sectorOffsetTiles = (cell: SectorCellLike) => ({
    row: -cell.u * (GRID_MAX - GRID_MIN + SECTOR_GAP_TILES),
    col: cell.v * (GRID_MAX - GRID_MIN + SECTOR_GAP_TILES),
});

export interface RoadPiece {
    /** 'road': a straight edge road; 'corner': the square where two outer edges turn into each other; 'junction':
     *  the square joining two roads around a concave pocket; 'building': a spur to a building's door. */
    kind: 'road' | 'corner' | 'junction' | 'building';
    sector: number;
    rect: TileRect;
    /** Direction of travel for 'road' and 'building'. */
    axis?: 'row' | 'col';
    /** For 'road' and 'building': where the centre line and ruts are drawn (`across` = the fixed coordinate). */
    line?: { across: number; from: number; to: number };
    /** For 'building': which slot it serves. */
    building?: string;
}

const laneMid = (a: Apron) => {
    const d = EDGE_DEFS[a.edge];
    return d.edge + d.dir * (ROAD_NEAR + ROAD_FAR) / 2;
};

/** The squares at turns: every convex corner (two adjacent outer edges) and every concave junction. */
function turnPieces(ground: readonly SectorGround[]): RoadPiece[] {
    const out: RoadPiece[] = [];
    const seen = new Set<string>();
    const lane = ROAD_FAR - ROAD_NEAR;
    for (const g of ground) {
        for (const a of g.aprons) {
            const d = EDGE_DEFS[a.edge];
            for (const which of ['start', 'end'] as const) {
                const kind = a.ends[which];
                if (kind === 'collinear') continue;
                if (kind === 'corner') {
                    const adjEdge = which === 'start' ? d.startEdge : d.endEdge;
                    const id = [a.edge, adjEdge].sort().join('');
                    if (seen.has(`${g.sector}:${id}`)) continue;
                    seen.add(`${g.sector}:${id}`);
                    const other = g.aprons.find((x) => x.edge === adjEdge)!;
                    // the lanes cross: columns from the col-edge lane, rows from the row-edge lane
                    const colLane = d.axis === 'col' ? a : other, rowLane = d.axis === 'col' ? other : a;
                    out.push({
                        sector: g.sector, kind: 'corner',
                        rect: { r0: rowLane.road.r0, r1: rowLane.road.r1, c0: colLane.road.c0, c1: colLane.road.c1 },
                    });
                } else {
                    // Concave: this road ends one lane short of the far side of the gap, where it meets the road
                    // of the neighbour's neighbour. The junction square is this lane crossed with that one.
                    const lo = which === 'start' ? GRID_MIN - SECTOR_GAP_TILES + ROAD_NEAR : GRID_MAX + SECTOR_GAP_TILES - ROAD_FAR;
                    out.push({
                        sector: g.sector, kind: 'junction',
                        rect: d.axis === 'col'
                            ? { r0: lo, r1: lo + lane, c0: a.road.c0, c1: a.road.c1 }
                            : { r0: a.road.r0, r1: a.road.r1, c0: lo, c1: lo + lane },
                    });
                }
            }
        }
    }
    return out;
}

/** Half width of a spur to a building, in tiles. */
export const BUILDING_SPUR_HALF = 0.2;

/**
 * The spur to a building: the SHORTEST straight link from the nearest road (the one on the orchard side) to the
 * building's base. It leaves the road at a right angle, runs along the single axis between road and slot, and
 * STOPS at the anchor (the bottom centre of the sprite, which is drawn over it): nothing behind, beside or beyond
 * the building. Its length is the distance from the road's centre line to the anchor.
 */
function buildingSpurPieces(
    ground: readonly SectorGround[], slots: Readonly<Record<string, TilePoint>>, sector: number,
): RoadPiece[] {
    const g = ground.find((x) => x.sector === sector);
    if (!g) return [];
    const out: RoadPiece[] = [];
    const h = BUILDING_SPUR_HALF;
    for (const [name, s] of Object.entries(slots)) {
        // the nearest road: of the aprons whose lawn holds the slot, the one with the closest lane
        let best: Apron | null = null, bestDist = Infinity;
        for (const a of g.aprons) {
            if (!rectContains(a.lawn, s)) continue;
            // the spur leaves the road at a right angle, so the slot must lie within the road's own length
            const along = EDGE_DEFS[a.edge].axis === 'col' ? s.row : s.col;
            const [lo, hi] = EDGE_DEFS[a.edge].axis === 'col' ? [a.road.r0, a.road.r1] : [a.road.c0, a.road.c1];
            if (along < lo || along > hi) continue;
            const dist = Math.abs((EDGE_DEFS[a.edge].axis === 'col' ? s.col : s.row) - laneMid(a));
            if (dist < bestDist) { best = a; bestDist = dist; }
        }
        if (!best) continue;
        const lane = laneMid(best);
        if (EDGE_DEFS[best.edge].axis === 'col') {
            // the road runs along the rows: the spur runs along the cols, from the lane to the anchor
            out.push({ kind: 'building', sector, building: name, axis: 'col',
                rect: { r0: s.row - h, r1: s.row + h, c0: Math.min(lane, s.col), c1: Math.max(lane, s.col) },
                line: { across: s.row, from: Math.min(lane, s.col), to: Math.max(lane, s.col) } });
        } else {
            // the road runs along the cols: the spur runs along the rows, from the lane to the anchor
            out.push({ kind: 'building', sector, building: name, axis: 'row',
                rect: { r0: Math.min(lane, s.row), r1: Math.max(lane, s.row), c0: s.col - h, c1: s.col + h },
                line: { across: s.col, from: Math.min(lane, s.row), to: Math.max(lane, s.row) } });
        }
    }
    return out;
}
/**
 * Every piece of the road network: the straight roads, the squares where they turn, and, for the slots passed
 * in (the caller restricts them to OWNED buildings), the spurs to the doors.
 */
export function roadPieces(
    ground: readonly SectorGround[],
    ownedSlots: Readonly<Record<string, TilePoint>> = {},
    slotSector = 0,
): RoadPiece[] {
    const pieces: RoadPiece[] = [];
    const mid = (ROAD_NEAR + ROAD_FAR) / 2;
    for (const g of ground) {
        for (const a of g.aprons) {
            const d = EDGE_DEFS[a.edge];
            // The centre line and ruts turn with the road: they stop at the lane centre of a turn instead of
            // running out to the kerb, and run through at collinear and concave ends.
            const from = a.ends.start === 'corner' ? GRID_MIN - mid : d.axis === 'col' ? a.road.r0 : a.road.c0;
            const to = a.ends.end === 'corner' ? GRID_MAX + mid : d.axis === 'col' ? a.road.r1 : a.road.c1;
            pieces.push({ kind: 'road', sector: g.sector, rect: a.road, axis: d.axis === 'col' ? 'row' : 'col',
                line: { across: laneMid(a), from, to } });
        }
    }
    pieces.push(...turnPieces(ground));
    pieces.push(...buildingSpurPieces(ground, ownedSlots, slotSector));
    return pieces;
}

/** A piece's rect in the frame of sector 0 (the frame connectivity is judged in). */
export function absoluteRect(p: { sector: number; rect: TileRect }, cells: readonly SectorCellLike[]): TileRect {
    const o = sectorOffsetTiles(cells[p.sector]);
    return { r0: p.rect.r0 + o.row, r1: p.rect.r1 + o.row, c0: p.rect.c0 + o.col, c1: p.rect.c1 + o.col };
}

// ---- Buildings must not stand on the road (UX-16, owner: "the buildings slightly overlap the roads") ----

/** A point in world pixels (the plane `projectToIso` returns, before any zoom). */
export interface Pt { x: number; y: number }

/** The sprite is BUILDING_WIDTH_IN_TILES (1.4) tiles wide; TILE_W is 96 (pinned in the test). */
export const SPRITE_WIDTH_PX = 134.4;
/**
 * The part of a sprite that reads as its base: the lowest half of the art (hedges, plinth, conveyor), about 66 px of the
 * 126 to 138 px tall sprites. The sprite rises above the anchor, so it is the lower part that sits on the ground. Checked
 * against the pixels of the real sprites (e2e: no opaque pixel of the lower half comes within 6 px of the ring road).
 */
export const BUILDING_BASE_BAND_PX = 66;
/** Lawn that must stay visible between a sprite's base and the road's kerb, in world px. */
export const ROAD_CLEARANCE_PX = 6;
/** The kerb is drawn 0.07 tile outside the gravel. */
export const KERB_TILES = 0.07;

/** The screen footprint of a sprite standing at `anchor` (bottom centre): its full width by its base band. */
export const buildingFootprint = (anchor: Pt): Pt[] => [
    { x: anchor.x - SPRITE_WIDTH_PX / 2, y: anchor.y - BUILDING_BASE_BAND_PX },
    { x: anchor.x + SPRITE_WIDTH_PX / 2, y: anchor.y - BUILDING_BASE_BAND_PX },
    { x: anchor.x + SPRITE_WIDTH_PX / 2, y: anchor.y },
    { x: anchor.x - SPRITE_WIDTH_PX / 2, y: anchor.y },
];

/** The road band, as screen polygons: every road, corner and junction piece (not the building spurs) plus its kerb. */
export function roadBandPolygons(pieces: readonly RoadPiece[], project: (sector: number, p: TilePoint) => Pt): Pt[][] {
    return pieces.filter((p) => p.kind !== 'building').map((p) => rectCorners({
        r0: p.rect.r0 - KERB_TILES, r1: p.rect.r1 + KERB_TILES, c0: p.rect.c0 - KERB_TILES, c1: p.rect.c1 + KERB_TILES,
    }).map((q) => project(p.sector, q)));
}

/** Separation of two convex polygons: the largest gap along any edge normal (negative: they overlap). A lower bound on their distance. */
export function polygonGap(a: readonly Pt[], b: readonly Pt[]): number {
    let best = -Infinity;
    for (const poly of [a, b]) {
        for (let i = 0; i < poly.length; i++) {
            const p = poly[i], q = poly[(i + 1) % poly.length];
            const len = Math.hypot(q.x - p.x, q.y - p.y);
            const nx = -(q.y - p.y) / len, ny = (q.x - p.x) / len;
            const range = (pts: readonly Pt[]) => {
                const v = pts.map((t) => t.x * nx + t.y * ny);
                return [Math.min(...v), Math.max(...v)];
            };
            const [a0, a1] = range(a), [b0, b1] = range(b);
            best = Math.max(best, Math.max(b0 - a1, a0 - b1));
        }
    }
    return best;
}

/** How much lawn lies between a building's base and the nearest road piece, in world px (>= ROAD_CLEARANCE_PX is the rule). */
export const footprintClearance = (anchor: Pt, band: readonly (readonly Pt[])[]): number =>
    Math.min(...band.map((poly) => polygonGap(buildingFootprint(anchor), poly)));
