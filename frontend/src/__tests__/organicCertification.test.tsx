// Organic: the application window before the conversion, the certificate window after the first
// certified harvest, and the numbers both show (they come from the same gameLogic.ts functions).
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { OrganicApplicationDialog } from '@/components/farm/modals/OrganicApplicationDialog';
import { OrganicCertificateDialog } from '@/components/farm/modals/OrganicCertificateDialog';
import { organicExtraAnnualCost, organicCertificationOverhead, ORGANIC_APPLICATION_FEE } from '@/lib/gameLogic';

const base = { open: true, parcelId: 'parcel_starter_x', parcelSizeHa: 0.5, totalAreaHa: 0.5, farmAlreadyOrganic: false, cash: 50_000 };
const val = (key: string) => document.querySelector(`[data-application="${key}"]`)?.textContent ?? '';

describe('organic application numbers', () => {
    it('extra yearly cost: inputs per hectare plus the certification overhead once per farm', () => {
        // game_logic.mo calculateVariableCosts: fertilizer 3000 vs 1500 and protection 2000 vs 1000 per ha,
        // plus 1,500 / 1,800 / 2,090 / 2,500 PLN by total area, only when the farm has no organic parcel yet.
        expect(organicExtraAnnualCost(0.5, 0.5, false)).toBe(750 + 500 + 1500);
        expect(organicExtraAnnualCost(0.5, 0.5, true)).toBe(750 + 500);
        expect(organicExtraAnnualCost(4, 25, false)).toBe(6000 + 4000 + 2090);
        expect([4.9, 5, 19.9, 20, 49.9, 50, 200].map(organicCertificationOverhead)).toEqual([1500, 1800, 1800, 2090, 2090, 2500, 2500]);
        expect(ORGANIC_APPLICATION_FEE).toBe(5000);
    });
    it('the fee and the overhead tiers match main.mo / game_logic.mo on disk', () => {
        const main = readFileSync(resolve(__dirname, '../../../backend/main.mo'), 'utf8');
        const logic = readFileSync(resolve(__dirname, '../../../backend/game_logic.mo'), 'utf8');
        expect(main).toContain('let conversionCost = 5000;');
        for (const n of ['1500', '1800', '2090', '2500']) expect(logic).toContain(`operations += ${n} }`);
        expect(logic).toContain('parcel.size * 3000.0');
        expect(logic).toContain('parcel.size * 2000.0');
    });
});

describe('OrganicApplicationDialog', () => {
    it('states the fee, the two years, the yield loss, the extra cost and the cash left', () => {
        render(<OrganicApplicationDialog {...base} onSubmit={() => {}} onCancel={() => {}} />);
        expect(screen.getByText('Application for organic certification')).toBeInTheDocument();
        expect(val('fee')).toBe('5,000 PLN');
        expect(val('period')).toBe('2 years (8 seasons)');
        expect(val('yield')).toBe('−20%');
        expect(val('extra')).toContain('2,750 PLN');
        expect(val('cash')).toBe('45,000 PLN');
        expect(screen.getByText(/third harvest is the first organic one/)).toBeInTheDocument();
        expect(screen.getByText(/without/)).toBeInTheDocument();
    });
    it('submits only on the button, and "Not now" cancels', () => {
        const submit = vi.fn(); const cancel = vi.fn();
        render(<OrganicApplicationDialog {...base} onSubmit={submit} onCancel={cancel} />);
        fireEvent.click(screen.getByRole('button', { name: /Not now/ }));
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(submit).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: /Submit application/ }));
        expect(submit).toHaveBeenCalledTimes(1);
    });
    it('cannot be submitted without the fee in cash', () => {
        render(<OrganicApplicationDialog {...base} cash={4_999} onSubmit={() => {}} onCancel={() => {}} />);
        expect(screen.getByRole('button', { name: /Submit application/ })).toBeDisabled();
    });
});

describe('OrganicCertificateDialog', () => {
    it('shows the organic kg of the first certified harvest', () => {
        const close = vi.fn();
        render(<OrganicCertificateDialog open parcelId="parcel_starter_x" parcelSizeHa={0.5} organicKg={4762} seasonNumber={10} onClose={close} />);
        expect(screen.getByText('Certificate of organic production')).toBeInTheDocument();
        expect(document.querySelector('[data-certificate="kg"]')?.textContent).toBe('4,762 kg');
        fireEvent.click(screen.getByRole('button', { name: /Accept the certificate/ }));
        expect(close).toHaveBeenCalledTimes(1);
    });
});

describe('App wiring', () => {
    const app = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');
    it('pressing Organic opens the application instead of starting the conversion', () => {
        expect(app).toContain('setOrganicApplicationParcelId(parcelId);');
        // the only direct start of a conversion is the dialog's submit
        expect((app.match(/startOrganicConversion\.mutate\(/g) ?? []).length).toBe(1);
        expect(app).toContain('onSubmit={() => { startOrganicConversion.mutate(parcel.id); setOrganicApplicationParcelId(null); }}');
    });
    it('opens the certificate once per parcel after a harvest of a certified parcel', () => {
        expect(app).toContain('showCertificateOnce(parcelId, Number(amount))');
        expect(app).toContain('if (!farm || !parcel || !parcel.organicCertified || kg <= 0) return;');
        expect(app).toContain('organicCertificateShown:${parcelId}');
    });
});
