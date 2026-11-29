// UX-14 (plan 09-09): owned buildings in the orchard, pure geometry and composition.
// The rendering itself is covered by e2e/orchard.spec.ts.

import { describe, it, expect } from 'vitest';
import {
    BUILDING_SLOTS,
    BUILDING_SLOT_TILES,
    BUILDING_Z_OFFSET,
    TREE_Z_OFFSET,
    buildBuildingEntities,
    depthKey,
    parseBuildingsParam,
    type OrchardBuildingsConfig,
} from '@/config/buildingSlots';
import { projectToIso } from '@/components/farm/ImperialOrchard';
import { buildingSpriteSrc } from '@/lib/buildingSprites';

const none = (): OrchardBuildingsConfig => ({
    warehouse: { owned: false, level: 0 },
    coldStorage: { owned: false, level: 0 },
    processingPlant: { owned: false, level: 0 },
    socialFacilities: { owned: false, level: 0 },
});
const summer = { Summer: null };
const build = (c: Partial<OrchardBuildingsConfig> | undefined, season: unknown = summer) =>
    buildBuildingEntities(c, season, projectToIso);

describe('owned buildings in the orchard (UX-14)', () => {
    it('renders nothing when nothing is owned (no vacant-lot placeholder)', () => {
        expect(build(none())).toHaveLength(0);
        expect(build(undefined)).toHaveLength(0);
    });

    it('one owned warehouse yields exactly one entity keyed by type', () => {
        const e = build({ ...none(), warehouse: { owned: true, level: 1 } });
        expect(e).toHaveLength(1);
        expect(e[0].key).toBe('building-warehouse');
    });

    it('a level-up swaps the sprite in place: same single entity, same key, different src', () => {
        const l1 = build({ ...none(), warehouse: { owned: true, level: 1 } });
        const l2 = build({ ...none(), warehouse: { owned: true, level: 2 } });
        expect(l2).toHaveLength(1);
        expect(l2[0].key).toBe(l1[0].key);
        expect(l2[0].src).not.toBe(l1[0].src);
        expect({ ...l2[0], src: '' }).toEqual({ ...l1[0], src: '' });
    });

    it('every slot stands on a free border: outside the planted grid, on the north-west or the south-west edge', () => {
        // Plan 09-09 said NE edge. The NE edge is taken by parcel 2 (see BUILDING_SLOT_TILES). The owner
        // then asked for the south-west edge as well, to spread the buildings. Parcels only grow
        // up-right (-row) and down-right (+col), so col < 0 with row >= 0 (north-west) and row > 4 with
        // col < 5 (south-west) are never inside a parcel, whatever their number.
        const NW = ['warehouse', 'coldStorage'] as const;
        const SW = ['processingPlant', 'socialFacilities'] as const;
        for (const type of NW) {
            const { row, col } = BUILDING_SLOT_TILES[type];
            expect(col, type).toBeLessThan(0);
            expect(row, type).toBeGreaterThanOrEqual(0);
        }
        for (const type of SW) {
            const { row, col } = BUILDING_SLOT_TILES[type];
            expect(row, type).toBeGreaterThan(4);
            expect(col, type).toBeLessThan(5);
        }
    });

    it('no slot lies inside the area a neighbouring parcel can occupy', () => {
        // Neighbours sit at row < 0 (up-right) or col >= 5 (down-right) relative to parcel 1.
        for (const type of BUILDING_SLOTS) {
            const { row, col } = BUILDING_SLOT_TILES[type];
            const insideGrid = row >= 0 && row <= 4 && col >= 0 && col <= 4;
            const insideNeighbour = row < 0 || col >= 5;
            expect(insideGrid || insideNeighbour, type).toBe(false);
        }
    });

    it('the buildings do not touch: at least a sprite width (134 px) between any two anchors', () => {
        // The owner asked for bigger gaps between the buildings by using a second edge.
        for (let a = 0; a < BUILDING_SLOTS.length; a++) {
            for (let b = a + 1; b < BUILDING_SLOTS.length; b++) {
                const A = BUILDING_SLOT_TILES[BUILDING_SLOTS[a]];
                const B = BUILDING_SLOT_TILES[BUILDING_SLOTS[b]];
                const pa = projectToIso(A.row, A.col, 0);
                const pb = projectToIso(B.row, B.col, 0);
                expect(Math.hypot(pa.x - pb.x, pa.y - pb.y), `${BUILDING_SLOTS[a]} / ${BUILDING_SLOTS[b]}`).toBeGreaterThanOrEqual(134);
            }
        }
    });

    it('depth key is sector*100000 + round(y*10) + 1, and a tree at the same y outranks it', () => {
        const [e] = build({ ...none(), socialFacilities: { owned: true, level: 1 } });
        expect(e.zIndex).toBe(0 * 100000 + Math.round(e.y * 10) + 1);
        expect(BUILDING_Z_OFFSET).toBe(1);
        expect(depthKey(0, e.y, TREE_Z_OFFSET)).toBeGreaterThan(e.zIndex);
        expect(depthKey(1, e.y, 0)).toBeGreaterThan(depthKey(0, e.y, TREE_Z_OFFSET));
    });

    it('all four owned: four entities in fixed slot order, Y increasing (down the edge, northmost first)', () => {
        const all: OrchardBuildingsConfig = {
            warehouse: { owned: true, level: 1 },
            coldStorage: { owned: true, level: 1 },
            processingPlant: { owned: true, level: 1 },
            socialFacilities: { owned: true, level: 1 },
        };
        const e = build(all);
        expect(e.map((x) => x.buildingType)).toEqual([...BUILDING_SLOTS]);
        for (let i = 1; i < e.length; i++) expect(e[i].y).toBeGreaterThan(e[i - 1].y);
    });

    it('one owned type stands in its OWN slot, not slot 1', () => {
        const [social] = build({ ...none(), socialFacilities: { owned: true, level: 1 } });
        const [wh] = build({ ...none(), warehouse: { owned: true, level: 1 } });
        expect(social.y).toBeGreaterThan(wh.y);
        expect({ x: social.x, y: social.y }).toEqual(projectToIso(
            BUILDING_SLOT_TILES.socialFacilities.row, BUILDING_SLOT_TILES.socialFacilities.col, 0));
    });

    it('purchase order does not change slot assignment (D-13)', () => {
        const a = { ...none(), warehouse: { owned: true, level: 1 }, socialFacilities: { owned: true, level: 1 } };
        const b = { socialFacilities: { owned: true, level: 1 }, warehouse: { owned: true, level: 1 },
            coldStorage: { owned: false, level: 0 }, processingPlant: { owned: false, level: 0 } } as OrchardBuildingsConfig;
        expect(build(a)).toEqual(build(b));
    });

    it('changing only the season changes only the sprite path', () => {
        const all: OrchardBuildingsConfig = {
            warehouse: { owned: true, level: 1 },
            coldStorage: { owned: true, level: 1 },
            processingPlant: { owned: true, level: 1 },
            socialFacilities: { owned: true, level: 1 },
        };
        const sm = build(all, { Summer: null });
        const wi = build(all, { Winter: null });
        expect(sm.map((e) => e.src)).not.toEqual(wi.map((e) => e.src));
        sm.forEach((e, i) => {
            expect(e.src).not.toBe(wi[i].src);
            expect({ ...e, src: '' }).toEqual({ ...wi[i], src: '' });
        });
    });

    it('level tiers: cold storage L2 gets the upgraded art, social facilities L2 its single tier', () => {
        const [cold1] = build({ ...none(), coldStorage: { owned: true, level: 1 } });
        const [cold2] = build({ ...none(), coldStorage: { owned: true, level: 2 } });
        expect(cold2.src).toBe(buildingSpriteSrc('coldStorage', summer, 2));
        expect(cold2.src).not.toBe(cold1.src);
        const s1 = build({ ...none(), socialFacilities: { owned: true, level: 1 } });
        const s2 = build({ ...none(), socialFacilities: { owned: true, level: 2 } });
        expect(s2).toHaveLength(1);
        expect(s2[0].src).toBe(s1[0].src);
    });

    it('parses the harness buildings parameter and ignores unknown types', () => {
        expect(parseBuildingsParam(null)).toEqual({});
        expect(parseBuildingsParam('warehouse:2,bogus:3,socialFacilities')).toEqual({
            warehouse: { owned: true, level: 2 },
            socialFacilities: { owned: true, level: 1 },
        });
    });
});
