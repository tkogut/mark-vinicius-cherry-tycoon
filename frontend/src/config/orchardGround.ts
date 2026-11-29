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

export interface Apron {
    sector: number;
    edge: ApronEdge;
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
            // How far the strip runs past the grid at each end: half a gap when a neighbour continues
            // it, otherwise far enough to close the corner with the adjacent outer edge.
            const neighbourAt = (e: ApronEdge) => {
                const nd = EDGE_DEFS[e];
                return occupied.has(key({ u: cell.u + nd.du, v: cell.v + nd.dv }));
            };
            const over = (e: ApronEdge, free: number) => (neighbourAt(e) ? half : free);
            const lawn = band(
                d, 0, depth,
                GRID_MIN - over(d.startEdge, depthOf(d.startEdge)),
                GRID_MAX + over(d.endEdge, depthOf(d.endEdge)),
            );
            const road = band(
                d, ROAD_NEAR, ROAD_FAR,
                GRID_MIN - over(d.startEdge, ROAD_FAR),
                GRID_MAX + over(d.endEdge, ROAD_FAR),
            );
            const spur = band(d, -SPUR_INSIDE, ROAD_FAR, SPUR_TILE - SPUR_HALF_WIDTH, SPUR_TILE + SPUR_HALF_WIDTH);
            const slotsCovered = own.filter((s) =>
                s.row >= lawn.r0 && s.row <= lawn.r1 && s.col >= lawn.c0 && s.col <= lawn.c1);
            return { sector, edge, depth, lawn, road, spur, slotsCovered };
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
