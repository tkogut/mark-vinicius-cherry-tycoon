// The owner could not see how much fertilizer (and which) they held. The stock is shown in the orchard
// info box and on each Procurement card, from the canister's inventory.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

describe('supplies are visible', () => {
    it('the Procurement cards show what is in stock for each supply', () => {
        const modal = read('../components/ProcurementModal.tsx');
        expect(modal).toContain('owned: Number(farm.inventory.fertilizers)');
        expect(modal).toContain('owned: Number(farm.inventory.pesticides)');
        expect(modal).toContain('owned: Number(farm.inventory.organicTreatments)');
        expect(modal).toContain('In stock: {supply.owned.toLocaleString');
    });

    it('the orchard info box lists the three stocks and App passes the inventory', () => {
        const orchard = read('../components/farm/ImperialOrchard.tsx');
        expect(orchard).toContain('Fertilizer {supplies.fertilizers.toLocaleString');
        expect(orchard).toContain('Organic treatment {supplies.organicTreatments.toLocaleString');
        expect(orchard).toContain('Pesticide {supplies.pesticides.toLocaleString');
        const app = read('../App.tsx');
        expect(app).toContain('fertilizers: Number(farm.inventory.fertilizers), pesticides: Number(farm.inventory.pesticides), organicTreatments: Number(farm.inventory.organicTreatments)');
    });

    it('the info box is capped in width so it never covers the orchard', () => {
        expect(read('../components/farm/ImperialOrchard.tsx')).toContain('max-w-[250px]');
    });
});
