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

    it('every slot is on the free north-west border: outside the planted grid, behind and left of the tile beside it', () => {
        // Plan 09-09 said NE edge and "smaller Y than every planted tile". The NE edge is taken by
        // parcel 2 (see BUILDING_SLOT_TILES), and no border edge that slopes can satisfy the second
        // clause, so the invariants are: column < 0 (no tree can stand there) and strictly above and
        // to the left of the planted tile (row, 0) beside it.
        for (const type of BUILDING_SLOTS) {
            const { row, col } = BUILDING_SLOT_TILES[type];
            expect(col).toBeLessThan(0);
            const slot = projectToIso(row, col, 0);
            const beside = projectToIso(row, 0, 0);
            expect(slot.y).toBeLessThan(beside.y);
            expect(slot.x).toBeLessThan(beside.x);
        }
    });

    it('no slot lies inside the area a neighbouring parcel can occupy', () => {
        // Parcels only grow up-right (+u) and down-right (+v), so every neighbour sits at col >= 0 or
        // row < 0 relative to parcel 1. A slot with col < 0 and row >= 0 is never inside one.
        for (const type of BUILDING_SLOTS) {
            const { row, col } = BUILDING_SLOT_TILES[type];
            expect(col < 0 && row >= 0).toBe(true);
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
