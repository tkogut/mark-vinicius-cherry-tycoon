// The Next Phase warning when a harvest would be lost. A harvest can only be collected in the
// Harvest phase, so pressing Next Phase there with an unharvested, yielding parcel loses it.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SkipHarvestDialog } from '@/components/farm/modals/SkipHarvestDialog';
import { countUnharvestedParcels } from '@/lib/gameLogic';
import type { CherryParcel } from '@/declarations/backend.did';

function parcel(over: Partial<CherryParcel> = {}): CherryParcel {
    return {
        id: 'p', pH: 6.5, lastFertilized: 0n, soilType: { SandyClay: null }, organicConversionSeason: 0n,
        isOrganic: false, ownerId: 'o', waterLevel: 0.5, fertility: 0.7, quality: 60n, permeability: 0.8,
        size: 0.5, lastHarvest: 0n, organicCertified: false, plantedTrees: 50n, treeAge: 5n, humidity: 0.6,
        region: {
            laborCostMultiplier: 1, marketSize: 0.8, province: { Opolskie: null }, commune: 'Opole',
            communeType: { Mixed: null }, county: 'Opole', population: 120000n,
        },
        ...over,
    } as CherryParcel;
}

describe('countUnharvestedParcels', () => {
    it('counts a planted parcel that yields and was not harvested this season', () => {
        expect(countUnharvestedParcels([parcel()], [], 3n)).toBe(1);
    });
    it('does not count a parcel already harvested this season', () => {
        expect(countUnharvestedParcels([parcel({ lastHarvest: 3n })], [], 3n)).toBe(0);
    });
    it('counts a parcel harvested in an earlier season again', () => {
        expect(countUnharvestedParcels([parcel({ lastHarvest: 2n })], [], 3n)).toBe(1);
    });
    it('ignores a parcel with no trees', () => {
        expect(countUnharvestedParcels([parcel({ plantedTrees: 0n })], [], 3n)).toBe(0);
    });
    it('counts each unharvested parcel', () => {
        expect(countUnharvestedParcels([parcel({ id: 'a' }), parcel({ id: 'b' }), parcel({ id: 'c', lastHarvest: 3n })], [], 3n)).toBe(2);
    });
});

describe('SkipHarvestDialog', () => {
    it('names the count and says the harvest is lost, with the safe choice first', () => {
        const goBack = vi.fn(); const skip = vi.fn();
        render(<SkipHarvestDialog open parcelCount={2} onGoBack={goBack} onSkip={skip} />);
        expect(screen.getByText('Harvest not collected')).toBeInTheDocument();
        expect(screen.getByText(/2 parcels have not been harvested this season/)).toBeInTheDocument();
        expect(screen.getByText(/is lost/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Go back and harvest' }));
        expect(goBack).toHaveBeenCalledTimes(1);
        expect(skip).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Skip the harvest' }));
        expect(skip).toHaveBeenCalledTimes(1);
    });
    it('uses the singular for one parcel', () => {
        render(<SkipHarvestDialog open parcelCount={1} onGoBack={() => {}} onSkip={() => {}} />);
        expect(screen.getByText(/1 parcel has not been harvested this season/)).toBeInTheDocument();
    });
    it('closing the dialog counts as going back', () => {
        const goBack = vi.fn();
        render(<SkipHarvestDialog open parcelCount={1} onGoBack={goBack} onSkip={() => {}} />);
        fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
        expect(goBack).toHaveBeenCalled();
    });
});

describe('App wiring', () => {
    const app = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');
    it('asks before advancing out of the Harvest phase', () => {
        expect(app).toContain("currentPhase === 'Harvest'");
        expect(app).toContain('countUnharvestedParcels(farm.parcels, farm.infrastructure, farm.seasonNumber, cohortsById)');
        expect(app).toContain('onClick={handleNextPhase}');
        expect(app).toContain('if (unharvestedParcelCount > 0) setSkipHarvestOpen(true);');
        // the only direct advance left is the dialog's "Skip the harvest" and the else branch
        expect((app.match(/advancePhase\.mutate\(\)/g) ?? []).length).toBe(2);
    });
});
