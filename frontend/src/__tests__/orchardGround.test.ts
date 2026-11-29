// UX-16: lawns and access roads on the outer edges of every parcel. Pure geometry; the drawing and
// the "it really is on screen, below the soil, under the buildings" half is e2e/orchard.spec.ts.

import { describe, it, expect } from 'vitest';
import {
    orchardGround, outerEdges, requiredDepth, rectContains, rectCorners,
    SECTOR_GAP_TILES, LAWN_DEPTH, SPUR_TILE, GRID_MIN, GRID_MAX,
    type ApronEdge,
} from '@/config/orchardGround';
import { BUILDING_SLOT_TILES } from '@/config/buildingSlots';
import { sectorCell, projectToIso, BRIDGE_ROW, BRIDGE_COL } from '@/components/farm/ImperialOrchard';

const slots = Object.values(BUILDING_SLOT_TILES);
const ground = (n: number) => orchardGround(n, sectorCell, slots);
const edgesOf = (n: number) => ground(n).map((g) => g.outer.join(','));

describe('outer edges (UX-16)', () => {
    it('one parcel: all four edges are outer', () => {
        expect(ground(1)[0].outer).toEqual(['NW', 'NE', 'SE', 'SW']);
    });

    it('edge names match the screen: +col is down-right, +row is down-left', () => {
        // NW edge is col -0.5: its outward direction is up-left on screen.
        const out = projectToIso(2, -1, 0), mid = projectToIso(2, 0, 0);
        expect(out.x).toBeLessThan(mid.x);
        expect(out.y).toBeLessThan(mid.y);
        // SW edge is row 4.5: outward is down-left.
        const sw = projectToIso(5, 2, 0), swMid = projectToIso(4, 2, 0);
        expect(sw.x).toBeLessThan(swMid.x);
        expect(sw.y).toBeGreaterThan(swMid.y);
    });

    it('a neighbour removes the apron from the shared edge on BOTH parcels', () => {
        // sector 1 sits up-right of sector 0: it shares sector 0's NE edge and its own SW edge.
        expect(edgesOf(2)).toEqual(['NW,SE,SW', 'NW,NE,SE']);
    });

    it('2, 3 and 4 parcels', () => {
        expect(edgesOf(3)).toEqual(['NW,SW', 'NW,NE,SE', 'NE,SE,SW']);
        expect(edgesOf(4)).toEqual(['NW,SW', 'NW,NE', 'SE,SW', 'NE,SE']);
    });

    it('adding a parcel never gives an existing parcel a new apron, only takes shared ones away', () => {
        for (let n = 1; n < 30; n++) {
            const before = ground(n), after = ground(n + 1);
            before.forEach((g, i) => {
                for (const e of after[i].outer) expect(g.outer, `n=${n} sector ${i} ${e}`).toContain(e);
            });
        }
    });

    it('is symmetric: an edge is shared exactly when the neighbouring cell holds a parcel', () => {
        for (const n of [5, 9, 13]) {
            const cells = Array.from({ length: n }, (_, i) => sectorCell(i));
            const occ = new Set(cells.map((c) => `${c.u},${c.v}`));
            const d: Record<ApronEdge, [number, number]> = { NW: [0, -1], NE: [1, 0], SE: [0, 1], SW: [-1, 0] };
            for (const c of cells) {
                for (const e of outerEdges(c, occ)) {
                    expect(occ.has(`${c.u + d[e][0]},${c.v + d[e][1]}`)).toBe(false);
                }
            }
        }
    });
});

describe('apron geometry (UX-16)', () => {
    it('the half-gap constant is the real gap between sectors', () => {
        const a = projectToIso(0, 0, 0), b = projectToIso(-(5 + SECTOR_GAP_TILES), 0, 0);
        const next = projectToIso(0, 0, 1); // sector 1 is one step up-right
        expect(next.x - a.x).toBeCloseTo(b.x - a.x, 6);
        expect(next.y - a.y).toBeCloseTo(b.y - a.y, 6);
    });

    it('every outer edge has a lawn at least LAWN_DEPTH deep, flush against the grid', () => {
        for (const g of ground(4)) {
            for (const a of g.aprons) {
                expect(a.depth).toBeGreaterThanOrEqual(LAWN_DEPTH);
                const across = a.edge === 'NW' ? [a.lawn.c0, a.lawn.c1]
                    : a.edge === 'SE' ? [a.lawn.c0, a.lawn.c1]
                        : [a.lawn.r0, a.lawn.r1];
                const edge = a.edge === 'NW' || a.edge === 'NE' ? GRID_MIN : GRID_MAX;
                expect(across).toContain(edge);
                expect(Math.abs(across[1] - across[0])).toBeCloseTo(a.depth, 6);
            }
        }
    });

    it('the spur enters at the tile the bridges use as the crossing, and reaches the road', () => {
        expect(SPUR_TILE).toBe(BRIDGE_ROW);
        expect(SPUR_TILE).toBe(BRIDGE_COL);
        for (const a of ground(1)[0].aprons) {
            const mid = a.edge === 'NW' || a.edge === 'SE'
                ? { row: SPUR_TILE, col: (a.spur.c0 + a.spur.c1) / 2 }
                : { row: (a.spur.r0 + a.spur.r1) / 2, col: SPUR_TILE };
            expect(rectContains(a.spur, mid)).toBe(true);
            // the spur spans from inside the grid out across the whole road lane
            const lo = a.edge === 'NW' || a.edge === 'SE' ? [a.spur.c0, a.spur.c1, a.road.c0, a.road.c1] : [a.spur.r0, a.spur.r1, a.road.r0, a.road.r1];
            expect(Math.min(lo[0], lo[1])).toBeLessThanOrEqual(Math.min(lo[2], lo[3]));
            expect(Math.max(lo[0], lo[1])).toBeGreaterThanOrEqual(Math.max(lo[2], lo[3]));
        }
    });

    it('the lawns cover every building slot, and no slot is moved to make that work', () => {
        const g = ground(1)[0];
        for (const s of slots) {
            expect(g.aprons.some((a) => rectContains(a.lawn, s)), `slot ${JSON.stringify(s)}`).toBe(true);
        }
        // slot positions are the UX-14 ones
        expect(BUILDING_SLOT_TILES.warehouse).toEqual({ row: 0.5, col: -1.5 });
        expect(BUILDING_SLOT_TILES.processingPlant).toEqual({ row: 8, col: -0.5 });
    });

    it('the road never runs under a building slot', () => {
        const g = ground(1)[0];
        for (const s of slots) for (const a of g.aprons) expect(rectContains(a.road, s)).toBe(false);
    });

    it('slots only deepen the lawn of the sector that draws the buildings', () => {
        const g = ground(4);
        expect(g[0].aprons.find((a) => a.edge === 'SW')!.depth).toBe(4);
        expect(g[2].aprons.find((a) => a.edge === 'SW')!.depth).toBe(LAWN_DEPTH);
        expect(requiredDepth('NE', slots)).toBe(LAWN_DEPTH);
    });

    it('strips that meet across a gap stop at the middle of it, so they continue as one line', () => {
        const g = ground(2);
        const nw0 = g[0].aprons.find((a) => a.edge === 'NW')!;
        const nw1 = g[1].aprons.find((a) => a.edge === 'NW')!;
        // sector 1 is 5 + gap rows up-right; its NW strip ends (its SW end) half a gap past its grid
        const startOf0 = nw0.road.r0; // NE end of sector 0 (neighbour: sector 1)
        const endOf1 = nw1.road.r1 - (5 + SECTOR_GAP_TILES);
        expect(startOf0).toBeCloseTo(endOf1, 9);
    });

    it('draws nothing for zero parcels', () => {
        expect(ground(0)).toEqual([]);
    });

    it('rect corners follow the rect', () => {
        const [a, , c] = rectCorners({ r0: 1, r1: 2, c0: 3, c1: 4 });
        expect(a).toEqual({ row: 1, col: 3 });
        expect(c).toEqual({ row: 2, col: 4 });
    });
});
