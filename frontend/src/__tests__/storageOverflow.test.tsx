// ECON-25: a harvest only picks what fits in the storage. The canister decides (previewHarvest and
// harvestCherries); gameLogic.ts mirrors the rule for guests, and the dialog warns before cherries are lost.
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { StorageOverflowDialog } from '@/components/farm/modals/StorageOverflowDialog';
import { harvestOutcome, maxStorageCapacity } from '@/lib/gameLogic';

describe('harvestOutcome (mirrors harvestCherries in main.mo)', () => {
    // Replica-observed 2026-11-29, starter parcel producing 9,450 kg, capacity 10,000:
    it('empty storage takes everything', () => {
        expect(harvestOutcome(9450, 0, 10000)).toEqual({ taken: 9450, lost: 0, free: 10000, rejected: false });
    });
    it('8,000 stored: only the 2,000 that fit are picked and 7,450 are lost', () => {
        expect(harvestOutcome(9450, 8000, 10000)).toEqual({ taken: 2000, lost: 7450, free: 2000, rejected: false });
    });
    it('a full storage rejects the harvest', () => {
        expect(harvestOutcome(9450, 10000, 10000)).toEqual({ taken: 0, lost: 9450, free: 0, rejected: true });
        expect(harvestOutcome(9450, 11485, 10000).rejected).toBe(true); // over capacity counts as full, never a negative room
    });
    it('a bigger warehouse brings it all in (level 1: 20,000 kg)', () => {
        expect(maxStorageCapacity(1)).toBe(20000);
        expect(harvestOutcome(9450, 8000, maxStorageCapacity(1))).toEqual({ taken: 9450, lost: 0, free: 12000, rejected: false });
    });
});

describe('main.mo keeps the same rule', () => {
    const src = readFileSync(resolve(__dirname, '../../../backend/main.mo'), 'utf8');
    it('capacity is 10,000 kg plus 10,000 per Warehouse level, as maxStorageCapacity', () => {
        expect(src).toContain('(level + 1) * 10_000');
        expect(src).toContain('infra.infraType == #Warehouse');
    });
    it('harvest picks min(produced, free), rejects a full storage, and the market scale follows what was produced', () => {
        expect(src).toContain('let harvestedAmount : Nat = if (producedAmount > freeKg) { freeKg } else { producedAmount };');
        expect(src).toContain('if (freeKg == 0) {');
        expect(src).toContain('recordHarvest(caller, farm.seasonNumber, producedAmount);');
    });
});

describe('StorageOverflowDialog', () => {
    it('names the yield, the room and the loss, with going back first', () => {
        const back = vi.fn(); const go = vi.fn();
        render(<StorageOverflowDialog open yieldKg={9450} freeKg={2000} lostKg={7450} onGoBack={back} onHarvest={go} />);
        expect(document.querySelector('[data-overflow="yield"]')?.textContent).toBe('9,450 kg');
        expect(document.querySelector('[data-overflow="free"]')?.textContent).toBe('2,000 kg');
        expect(document.querySelector('[data-overflow="lost"]')?.textContent).toBe('7,450 kg');
        fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
        expect(back).toHaveBeenCalledTimes(1);
        expect(go).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Harvest anyway' }));
        expect(go).toHaveBeenCalledTimes(1);
    });
});

describe('App wiring', () => {
    const app = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');
    it('asks before a harvest that would lose cherries, and harvests only through doHarvest', () => {
        expect(app).toContain('backendActor.previewHarvest(parcelId)');
        expect(app).toContain("r.Ok.lostKg > 0n && r.Ok.freeKg > 0n");
        expect(app).toContain('void requestHarvest(parcelId);');
        expect((app.match(/harvest\.mutate\(/g) ?? []).length).toBe(1); // only inside doHarvest
    });
});
