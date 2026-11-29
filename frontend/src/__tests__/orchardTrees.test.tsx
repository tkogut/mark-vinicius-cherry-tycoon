// Plan 004 PR2: what the orchard UI says about trees (bearing / young, the planting preview), the
// guest's cohort store, and the wiring in App / ImperialOrchard / the guest hook.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PlantingModal } from '@/components/farm/modals/PlantingModal';
import { organicConversionStatus, parcelTreeSummary, plantingPreview, countUnharvestedParcels, calculateYieldBreakdown, maxPlantableTrees } from '@/lib/gameLogic';
import { addGuestCohort, getGuestCohorts, resetGuestCohorts } from '@/lib/guestCohorts';

vi.mock('@/hooks/useFarm', () => ({ useStability: () => ({ data: undefined }) }));
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

// The starter parcel of the plan's table: 0.5 ha, fertility 0.7, county Opole, water 0.5 (modifier 1.0).
function parcel(over: Record<string, unknown> = {}) {
    return {
        id: 'p1', pH: 6.5, soilType: { SandyClay: null }, fertility: 0.7, waterLevel: 0.5, size: 0.5,
        plantedTrees: 50n, treeAge: 5n, isOrganic: false, organicCertified: false, organicConversionSeason: 0n,
        lastHarvest: 0n, lastFertilized: 0n, humidity: 0.6, permeability: 0.8, quality: 60n, ownerId: 'o',
        region: { county: 'Opole', laborCostMultiplier: 1, marketSize: 0.8, province: { Opolskie: null }, commune: 'x', communeType: { Mixed: null }, population: 1n },
        ...over,
    } as never;
}

describe('parcelTreeSummary', () => {
    it('splits legacy and cohort trees into bearing and young, and says when the youngest reaches a full crop', () => {
        // season 6 = Summer of year 1; 150 trees planted in year 0 are 1 year old (a third of a crop)
        const s = parcelTreeSummary(parcel({ plantedTrees: 200n }), [[0, 150]], 6);
        expect(s.total).toBe(200);
        expect(s.bearing).toBe(200); // 50 mature + 150 at age 1
        expect(s.mature).toBe(50);
        expect(s.young).toBe(150);
        expect(s.mature + s.young).toBe(s.total); // nothing is counted twice
        expect(s.yearsToFull).toBe(2);
        expect(s.meq).toBeCloseTo(50 + 150 * 0.33, 9);
    });
    it('a tree planted this year does not bear yet', () => {
        const s = parcelTreeSummary(parcel({ plantedTrees: 200n }), [[0, 150]], 2);
        expect(s.bearing).toBe(50);
        expect(s.young).toBe(150);
        expect(s.yearsToFull).toBe(3);
    });
    it('a fully mature parcel has nothing young', () => {
        const s = parcelTreeSummary(parcel({ plantedTrees: 200n }), [[0, 150]], 14);
        expect(s.young).toBe(0);
        expect(s.yearsToFull).toBe(0);
        expect(s.bearing).toBe(200);
    });
    it('without cohorts every planted tree is a legacy tree', () => {
        expect(parcelTreeSummary(parcel(), [], 2).bearing).toBe(50);
    });
});

describe('plantingPreview (the plan table)', () => {
    it('starter + 150 trees: 9,450 / 11,009 / 12,569 / 14,175 kg this summer and the next three', () => {
        const rows = plantingPreview(parcel(), [], 1, 150);
        expect(rows.map((r) => r.kg)).toEqual([9450, 11009, 12568, 14175]);
    });
    it('planting nothing shows the parcel as it is', () => {
        expect(plantingPreview(parcel(), [], 1, 0).map((r) => r.kg)).toEqual([9450, 9450, 9450, 9450]);
    });
    it('a new 1 ha orchard of 400 trees: 0 then 19.9 / 24.1 / 28.4 t', () => {
        const rows = plantingPreview(parcel({ plantedTrees: 0n, treeAge: 0n, size: 1 }), [], 1, 400);
        expect(rows[0].kg).toBe(0);
        [19.9, 24.1, 28.4].forEach((t, i) => expect(rows[i + 1].kg / 1000).toBeCloseTo(t, 1));
    });
    it('merges with a cohort planted this year', () => {
        const rows = plantingPreview(parcel({ plantedTrees: 250n }), [[0, 200]], 1, 50);
        expect(rows.map((r) => r.kg)).toEqual(plantingPreview(parcel({ plantedTrees: 300n }), [[0, 250]], 1, 0).map((r) => r.kg)); // 50 legacy + 250 in the cohort either way
    });
});

describe('PlantingModal preview', () => {
    const val = (key: string) => document.querySelector(`[data-preview="${key}"]`)?.textContent ?? '';
    it('shows the density after planting and the four expected harvests', () => {
        render(<PlantingModal isOpen onClose={() => {}} onConfirm={async () => {}} maxTrees={200} userCash={100000n} parcel={parcel()} cohorts={[]} seasonNumber={1} infrastructure={[]} />);
        const input = document.getElementById('trees') as HTMLInputElement;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(input, '150');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        expect(val('density')).toBe('400 / ha');
        expect(val('year-0')).toBe('9,450 kg');
        expect(val('year-1')).toBe('11,009 kg');
        expect(val('year-3')).toBe('14,175 kg');
    });
});

describe('countUnharvestedParcels with cohorts', () => {
    it('a parcel whose only trees were planted this year is not an unharvested crop', () => {
        const young = parcel({ plantedTrees: 100n, treeAge: 0n });
        expect(countUnharvestedParcels([young], [], 2n, { p1: [[0, 100]] })).toBe(0);
        expect(countUnharvestedParcels([parcel()], [], 2n, {})).toBe(1);
    });
});

describe('guest cohort store', () => {
    beforeEach(() => resetGuestCohorts());
    it('merges plantings of the same year and keeps different years apart', () => {
        addGuestCohort('p1', 0, 50); addGuestCohort('p1', 0, 25); addGuestCohort('p1', 2, 10);
        expect(getGuestCohorts('p1')).toEqual([[0, 75], [2, 10]]);
        expect(getGuestCohorts('other')).toEqual([]);
    });
});

describe('wiring', () => {
    const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
    it('App feeds the cohorts to the orchard, the planting modal and the yield estimates', () => {
        const app = read('../App.tsx');
        expect(app).toContain('const cohortsById = useParcelCohortsMap(farm?.parcels ?? []);');
        expect(app).toContain('cohortsById={cohortsById}');
        expect(app).toContain('cohorts={selectedParcelId ? cohortsById[selectedParcelId] : undefined}');
        expect(app).toContain('cohortsById[parcel.id] ?? []');
        expect(app).toContain('countUnharvestedParcels(farm.parcels, farm.infrastructure, farm.seasonNumber, cohortsById)');
    });
    it('the orchard summary tells bearing from young trees', () => {
        const orchard = read('../components/farm/ImperialOrchard.tsx');
        expect(orchard).toContain('parcelTreeSummary(p, cohortsById?.[p.id] ?? [], seasonNumber)');
        expect(orchard).toContain('mature · ');
        expect(orchard).toContain('organicConversionStatus(p, seasonNumber)');
    });
    it('the guest plants cohorts and rejects a harvest with no bearing tree', () => {
        const guest = read('../hooks/useGuestFarm.ts');
        expect(guest).toContain('addGuestCohort(parcelId, Math.floor(Number(f0.seasonNumber) / 4), amount)');
        expect(guest).toContain('if (preview.parcelYield <= 0) throw new Error("No bearing trees');
    });
    it('a guest harvest of cohort-only young trees yields 0 in the mirror', () => {
        expect(calculateYieldBreakdown(parcel({ plantedTrees: 100n, treeAge: 0n }), [], null, null, 1.0, [[0, 100]], 2).parcelYield).toBe(0);
    });
});

describe('how many trees can be planted (the modal said 50 PLN and a fixed 200)', () => {
    it('is the parcel capacity minus the trees there, limited by cash at 150 PLN a tree', () => {
        // 0.5 ha holds 200 trees (400 per hectare); 50 are planted, so 150 more fit
        expect(maxPlantableTrees(parcel() as never, 1_000_000n)).toBe(150);
        expect(maxPlantableTrees(parcel() as never, 3_000n)).toBe(20); // 3,000 / 150
        expect(maxPlantableTrees(parcel() as never, 149n)).toBe(0);
        expect(maxPlantableTrees(parcel({ plantedTrees: 200n }) as never, 1_000_000n)).toBe(0); // full
        expect(maxPlantableTrees(parcel({ plantedTrees: 250n }) as never, 1_000_000n)).toBe(0); // never negative
        expect(maxPlantableTrees(parcel({ size: 2, plantedTrees: 0n }) as never, 1_000_000n)).toBe(800);
    });
    it('the planting modal states the real price and the room left, and the App uses the helper', () => {
        render(<PlantingModal isOpen onClose={() => {}} onConfirm={async () => {}} maxTrees={150} userCash={100000n} parcel={parcel()} cohorts={[]} seasonNumber={1} infrastructure={[]} />);
        expect(document.body.textContent).toContain('Each tree costs 150 PLN. You can plant up to 150 more trees here.');
        expect(document.body.textContent).not.toContain('50 cash');
        const app = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');
        expect(app).toContain('maxPlantableTrees(plantingParcel, stats.cash)');
        expect(app).not.toContain('stats.cash / 50n');
    });
});

describe('organic conversion status (the orchard info box)', () => {
    const converting = (conv: number) => parcel({ isOrganic: true, organicCertified: false, organicConversionSeason: BigInt(conv) });
    it('matches the replica timeline: applied in season 1, certified when season 9 begins, first organic harvest in season 10 (year 3)', () => {
        const s = organicConversionStatus(converting(1), 1)!;
        expect(s).toEqual({ seasonOfEight: 1, seasonsLeft: 8, firstOrganicHarvestSeason: 10, firstOrganicHarvestYear: 3 });
        expect(organicConversionStatus(converting(1), 3)).toMatchObject({ seasonOfEight: 3, seasonsLeft: 6 });
        expect(organicConversionStatus(converting(1), 8)).toMatchObject({ seasonOfEight: 8, seasonsLeft: 1 });
    });
    it('moves with the season of the application', () => {
        expect(organicConversionStatus(converting(5), 5)).toMatchObject({ firstOrganicHarvestSeason: 14, firstOrganicHarvestYear: 4 });
        expect(organicConversionStatus(converting(9), 12)).toMatchObject({ seasonOfEight: 4, firstOrganicHarvestSeason: 18, firstOrganicHarvestYear: 5 });
        expect(organicConversionStatus(converting(2), 2)).toMatchObject({ firstOrganicHarvestSeason: 10 }); // applied in a Summer
    });
    it('is null for a conventional or an already certified parcel', () => {
        expect(organicConversionStatus(parcel(), 4)).toBeNull();
        expect(organicConversionStatus(parcel({ isOrganic: true, organicCertified: true }), 12)).toBeNull();
    });
});
