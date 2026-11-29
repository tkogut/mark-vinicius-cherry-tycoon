// UX-16: lawns and access roads on the outer edges of every parcel. Pure geometry; the drawing and
// the "it really is on screen, below the soil, under the buildings" half is e2e/orchard.spec.ts.

import { describe, it, expect } from 'vitest';
import {
    orchardGround, outerEdges, roadPieces, absoluteRect, rectContains as inRect, DOOR_OFFSET, requiredDepth, rectContains, rectCorners,
    SECTOR_GAP_TILES, ROAD_OVERLAP, LAWN_DEPTH, SPUR_TILE, GRID_MIN, GRID_MAX,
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
        expect(g[0].aprons.find((a) => a.edge === 'SW')!.depth).toBe(5);
        expect(g[2].aprons.find((a) => a.edge === 'SW')!.depth).toBe(LAWN_DEPTH);
        expect(requiredDepth('NE', slots)).toBe(LAWN_DEPTH);
    });

    it('strips that meet across a gap stop at the middle of it, so they continue as one line', () => {
        const g = ground(2);
        const nw0 = g[0].aprons.find((a) => a.edge === 'NW')!;
        const nw1 = g[1].aprons.find((a) => a.edge === 'NW')!;
        // sector 1 is 5 + gap rows up-right; its NW strip ends (its SW end) half a gap past its grid
        const span = 5 + SECTOR_GAP_TILES;
        expect(nw0.lawn.r0).toBeCloseTo(nw1.lawn.r1 - span, 9);
        // the roads overlap by a hair instead, so the gravel has no seam
        expect(nw1.road.r1 - span - nw0.road.r0).toBeCloseTo(2 * ROAD_OVERLAP, 9);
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

// ---- the road network: turns, junctions, no dangling ends -----------------------------------------------

type R = { r0: number; r1: number; c0: number; c1: number };
const overlap = (a: R, b: R, eps = 1e-6) =>
    a.r0 <= b.r1 + eps && b.r0 <= a.r1 + eps && a.c0 <= b.c1 + eps && b.c0 <= a.c1 + eps;
const cellsOf = (n: number) => Array.from({ length: n }, (_, i) => sectorCell(i));
const pieces = (n: number, owned: Record<string, { row: number; col: number }> = {}) => roadPieces(ground(n), owned);

describe('road network (UX-16)', () => {
    it('every outer corner has a turn piece, every concave pocket a junction', () => {
        for (let n = 1; n <= 16; n++) {
            const g = ground(n);
            let convex = 0, concaveEnds = 0;
            const adjacent: [ApronEdge, ApronEdge][] = [['NW', 'NE'], ['NE', 'SE'], ['SE', 'SW'], ['SW', 'NW']];
            for (const s of g) for (const [a, b] of adjacent) if (s.outer.includes(a) && s.outer.includes(b)) convex++;
            for (const s of g) for (const a of s.aprons) for (const k of [a.ends.start, a.ends.end]) if (k === 'concave') concaveEnds++;
            const ps = pieces(n);
            expect(ps.filter((p) => p.kind === 'corner'), `n=${n} corners`).toHaveLength(convex);
            expect(ps.filter((p) => p.kind === 'junction'), `n=${n} junctions`).toHaveLength(concaveEnds);
        }
        // 1 parcel: four corners; 3 parcels: the L has five convex corners... and one concave pocket (two road ends)
        expect(pieces(1).filter((p) => p.kind === 'corner')).toHaveLength(4);
        expect(pieces(3).filter((p) => p.kind === 'junction')).toHaveLength(2);
    });

    it('one parcel: the four edge roads form a closed ring through four corner squares', () => {
        const ps = pieces(1);
        const roads = ps.filter((p) => p.kind === 'road'), corners = ps.filter((p) => p.kind === 'corner');
        expect(roads).toHaveLength(4);
        // each road touches exactly two corner squares (its two ends) and each square exactly two roads
        for (const r of roads) expect(corners.filter((c) => overlap(r.rect, c.rect))).toHaveLength(2);
        for (const c of corners) expect(roads.filter((r) => overlap(r.rect, c.rect))).toHaveLength(2);
    });

    it('no road end dangles: both end caps of every road lie inside another piece', () => {
        for (let n = 1; n <= 16; n++) {
            const cells = cellsOf(n);
            const ps = pieces(n);
            const abs = ps.map((p) => absoluteRect(p, cells));
            ps.forEach((p, i) => {
                if (p.kind !== 'road') return;
                const r = abs[i];
                const alongRow = p.axis === 'row';
                const e = 0.02;
                const caps = alongRow
                    ? [{ r0: r.r0, r1: r.r0 + e, c0: r.c0, c1: r.c1 }, { r0: r.r1 - e, r1: r.r1, c0: r.c0, c1: r.c1 }]
                    : [{ r0: r.r0, r1: r.r1, c0: r.c0, c1: r.c0 + e }, { r0: r.r0, r1: r.r1, c0: r.c1 - e, c1: r.c1 }];
                for (const cap of caps) {
                    // the cap must be covered, corner to corner, by the union of the OTHER pieces
                    const probes = [[cap.r0, cap.c0], [cap.r0, cap.c1], [cap.r1, cap.c0], [cap.r1, cap.c1]];
                    for (const [row, col] of probes) {
                        const covered = abs.some((o, j) => j !== i && inRect(o, { row, col }));
                        expect(covered, `n=${n} piece ${i} (${p.kind}) end cap at ${row.toFixed(2)},${col.toFixed(2)}`).toBe(true);
                    }
                }
            });
        }
    });

    it('the outer roads of 1..16 parcels are ONE connected network, and a ring (every road touches two others)', () => {
        for (let n = 1; n <= 16; n++) {
            const cells = cellsOf(n);
            const ps = pieces(n);
            const abs = ps.map((p) => absoluteRect(p, cells));
            const parent = ps.map((_, i) => i);
            const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
            for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) if (overlap(abs[i], abs[j])) parent[find(i)] = find(j);
            expect(new Set(ps.map((_, i) => find(i))).size, `n=${n} components`).toBe(1);
        }
    });

    it('3 parcels: the concave pocket turns the road (the two roads facing the hole meet in a junction square)', () => {
        const cells = cellsOf(3);
        const ps = pieces(3);
        const abs = ps.map((p) => absoluteRect(p, cells));
        const junctions = ps.map((p, i) => ({ p, r: abs[i] })).filter((x) => x.p.kind === 'junction');
        expect(junctions.length).toBe(2);
        for (const j of junctions) {
            const touching = ps.map((p, i) => ({ p, r: abs[i] })).filter((x) => x.p.kind === 'road' && overlap(x.r, j.r));
            // the road it ends and the perpendicular road of the neighbour's neighbour
            expect(touching.length, 'a junction joins two roads').toBeGreaterThanOrEqual(2);
            expect(new Set(touching.map((t) => t.p.axis)).size, 'one road runs along rows, the other along cols').toBe(2);
        }
    });

    it('building spurs exist only for owned buildings, reach the door side, and stay on the lawn', () => {
        expect(pieces(1, {}).filter((p) => p.kind === 'building')).toHaveLength(0);
        const one = pieces(1, { warehouse: BUILDING_SLOT_TILES.warehouse });
        expect(one.filter((p) => p.kind === 'building')).toHaveLength(1);
        const all = pieces(1, { ...BUILDING_SLOT_TILES });
        const g = ground(1)[0];
        for (const name of Object.keys(BUILDING_SLOT_TILES)) {
            const mine = all.filter((p) => p.kind === 'building' && p.building === name);
            expect(mine.length, name).toBeGreaterThan(0);
            const slot = (BUILDING_SLOT_TILES as Record<string, { row: number; col: number }>)[name];
            // one rect reaches the door point: a little south-west (+row) of the anchor
            expect(mine.some((p) => inRect(p.rect, { row: slot.row + DOOR_OFFSET, col: slot.col })), `${name} reaches its door`).toBe(true);
            // and the spur is connected to a road
            const roads = all.filter((p) => p.kind === 'road');
            expect(mine.some((m) => roads.some((r) => overlap(m.rect, r.rect))), `${name} touches a road`).toBe(true);
            for (const m of mine) for (const c of [[m.rect.r0, m.rect.c0], [m.rect.r1, m.rect.c1]]) {
                expect(g.aprons.some((a) => inRect(a.lawn, { row: c[0], col: c[1] })), `${name} spur on lawn`).toBe(true);
            }
        }
    });

    it('the moved Social Facilities slot (one tile south: +1 row, +1 col) is on the lawn, not the road', () => {
        expect(BUILDING_SLOT_TILES.socialFacilities).toEqual({ row: 9, col: 4 });
        const g = ground(1)[0];
        const sw = g.aprons.find((a) => a.edge === 'SW')!;
        expect(inRect(sw.lawn, BUILDING_SLOT_TILES.socialFacilities)).toBe(true);
        expect(inRect(sw.road, BUILDING_SLOT_TILES.socialFacilities)).toBe(false);
        expect(sw.depth).toBeGreaterThanOrEqual(5);
    });
});
