// ECON-21 PR3 — the Market Board shows every number behind a price, from the same
// functions the canister uses, and says plainly whether it is exact or an estimate.
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MarketBoard, type MarketBoardProps } from '@/components/farm/modals/MarketBoard';
import {
    marginalMarketMultiplier,
    marketAISupplyBreakdown,
    marketAISupplyKg,
    marketBaselineKg,
    marketDemandKg,
    integratedMarketMultiplier,
    MARKET_K_INIT,
} from '@/lib/gameLogic';

const winter = { Winter: null } as never;
const summer = { Summer: null } as never;

// Winter, seasonNumber 4, a fresh farm (K = 7,000): demand 3,318, baseline 1,750, no AI.
// Replica-observed in the PR2 run: a 7 t quote averaged 0.74.
const base = 12.0; // PLN/kg before the market factor
const winterProps = (over: Partial<MarketBoardProps> = {}): MarketBoardProps => ({
    exact: true,
    season: 'Winter',
    quantityKg: 7000,
    soldThisSeasonKg: 0,
    marketScaleKg: MARKET_K_INIT,
    demandKg: marketDemandKg(winter, MARKET_K_INIT),
    baselineKg: marketBaselineKg(MARKET_K_INIT),
    aiKg: marketAISupplyBreakdown(winter, 4, MARKET_K_INIT),
    baseUnitPrice: base,
    averageMultiplier: integratedMarketMultiplier(0, 7000, 0, 1750, 3318),
    ...over,
});

const text = (container: HTMLElement, key: string) =>
    container.querySelector(`[data-board="${key}"]`)?.textContent ?? '';

describe('market multiplier helpers behind the board', () => {
    it('marginal multiplier is the curve itself, clamped to [0.5, 1.2]', () => {
        expect(marginalMarketMultiplier(0, 0, 1750, 3318)).toBeCloseTo(1.2, 10);
        expect(marginalMarketMultiplier(2000, 0, 1750, 3318)).toBeCloseTo(3318 / (1750 + 2000), 10);
        expect(marginalMarketMultiplier(7000, 0, 1750, 3318)).toBe(0.5); // 0.379 raw, floored
        expect(marginalMarketMultiplier(1e7, 0, 1750, 3318)).toBe(0.5);
    });

    it('the per-AI breakdown adds up to the AI supply the canister uses', () => {
        for (let n = 1; n <= 12; n++) {
            const season = ({ [['Spring', 'Summer', 'Autumn', 'Winter'][(n - 1) % 4]]: null }) as never;
            for (const k of [5_000, 7_000, 20_000]) {
                const b = marketAISupplyBreakdown(season, n, k);
                expect(b.marek + b.kasia + b.hans).toBe(marketAISupplyKg(season, n, k));
            }
        }
    });
});

describe('MarketBoard', () => {
    it('shows demand, baseline, the AI split and what the player already sold', () => {
        const { container } = render(<MarketBoard {...winterProps({ soldThisSeasonKg: 600 })} />);
        expect(text(container, 'demand')).toBe('3,318 kg');
        expect(text(container, 'baseline')).toBe('1,750 kg');
        expect(text(container, 'sold')).toBe('600 kg');
        expect(text(container, 'scale')).toBe('7,000 kg');
        // Winter: the AIs do not produce.
        for (const ai of ['marek', 'kasia', 'hans']) expect(text(container, `ai-${ai}`)).toBe('0 kg');
    });

    it('shows each AI in a producing season, and the three add up to the canister total', () => {
        const ai = marketAISupplyBreakdown(summer, 2, MARKET_K_INIT);
        const { container } = render(<MarketBoard {...winterProps({ season: 'Summer', aiKg: ai })} />);
        const shown = ['marek', 'kasia', 'hans'].map((n) => Number(text(container, `ai-${n}`).replace(/[^0-9]/g, '')));
        expect(shown.reduce((a, b) => a + b, 0)).toBe(5242); // the replica's Summer 2 supply
        expect(shown.every((v) => v > 0)).toBe(true);
    });

    it('prices the first kg, the average and the next kg from the same curve', () => {
        const { container } = render(<MarketBoard {...winterProps()} />);
        // 7 t at s = 0: first kg is capped at 1.2 x 12 = 14.40, the average is the integrated 0.74 x 12.
        expect(text(container, 'first-kg')).toBe('14.40 PLN/kg');
        expect(text(container, 'average')).toBe(`${(base * 0.74).toFixed(2)} PLN/kg`);
        // After 7 t the marginal multiplier is 3318 / (1750 + 7000) = 0.379, floored at 0.5.
        expect(text(container, 'next-kg')).toBe(`${(base * 0.5).toFixed(2)} PLN/kg`);
        expect(text(container, 'market-factor')).toBe('x0.74');
    });

    it('moves the first-kg price down when the player already sold part of the season', () => {
        const fresh = render(<MarketBoard {...winterProps({ quantityKg: 100 })} />).container;
        const sold = render(<MarketBoard {...winterProps({ quantityKg: 100, soldThisSeasonKg: 5000 })} />).container;
        const num = (c: HTMLElement) => Number(text(c, 'first-kg').replace(/[^0-9.]/g, ''));
        expect(num(sold)).toBeLessThan(num(fresh));
    });

    it('says whether the numbers are exact or an estimate', () => {
        const exact = render(<MarketBoard {...winterProps({ exact: true })} />).container;
        const est = render(<MarketBoard {...winterProps({ exact: false })} />).container;
        expect(exact.querySelector('[data-board-source]')?.textContent).toMatch(/Exact quote/);
        expect(est.querySelector('[data-board-source]')?.textContent).toBe('Estimate');
        expect(exact.querySelector('[data-market-board]')?.getAttribute('data-exact')).toBe('true');
        expect(est.querySelector('[data-market-board]')?.getAttribute('data-exact')).toBe('false');
    });

    it('draws a curve and the region being sold', () => {
        const { container } = render(<MarketBoard {...winterProps()} />);
        expect(container.querySelector('svg polyline')?.getAttribute('points')?.split(' ').length).toBe(41);
        expect(container.querySelector('svg rect')).not.toBeNull();
    });
});

describe('Sell modal wiring', () => {
    const src = readFileSync(resolve(__dirname, '../components/farm/modals/SellModal.tsx'), 'utf8');

    it('renders the board and feeds it the canister quote when there is one', () => {
        expect(src).toContain("import { MarketBoard } from './MarketBoard';");
        expect(src).toContain('<MarketBoard {...boardProps} />');
        expect(src).toContain('exact: !!quote');
        expect(src).toContain('Number(quote.soldThisSeasonKg)');
        expect(src).toContain('Number(quote.marketScaleKg)');
    });

    it('no longer hardcodes an AI supply', () => {
        expect(src).not.toMatch(/133000|106400|aiSupplyKg = \d/);
    });
});
