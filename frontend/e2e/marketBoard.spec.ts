// L4 E2E — the Market Board (ECON-21 PR3) in a real browser: every number is on screen,
// nothing is clipped at a phone width, the curve is drawn. Deterministic harness, no canister.
import { test, expect, type Page } from '@playwright/test';

const url = (params: Record<string, string | number> = {}) =>
    `/market-board-harness.html?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`;

async function open(page: Page, params: Record<string, string | number> = {}) {
    await page.goto(url(params));
    await expect(page.getByText(/^harness —/)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Market Board' })).toBeVisible();
}

test.describe('Market Board (ECON-21 PR3)', () => {
    test('shows demand, the three AIs, baseline, what was sold and the three prices', async ({ page }) => {
        await open(page, { season: 'Summer', seasonNumber: 2, q: 7000, sold: 600 });
        const board = page.getByRole('region', { name: 'Market Board' });
        for (const label of ['Season demand', 'Marek (AI)', 'Kasia (AI)', 'Hans (AI)', 'Local baseline',
            'You, already sold this season', 'Your market scale', 'First kg of this sale',
            'Average for this sale', 'Price of the next kg after it']) {
            await expect(board.getByText(label, { exact: true })).toBeVisible();
        }
        await expect(board.locator('[data-board="sold"]')).toHaveText('600 kg');
        await expect(board.locator('[data-board="scale"]')).toHaveText('7,000 kg');
        await expect(board.locator('svg polyline')).toBeVisible();
    });

    test('Winter has no AI tonnage and says exact or estimate', async ({ page }) => {
        await open(page, { season: 'Winter', seasonNumber: 4, q: 7000, exact: 'false' });
        const board = page.getByRole('region', { name: 'Market Board' });
        await expect(board.locator('[data-board="ai-marek"]')).toHaveText('0 kg');
        await expect(board.locator('[data-board-source]')).toHaveText('Estimate');
    });

    test('fits a 375 px phone without horizontal scroll or clipped rows', async ({ page }) => {
        await page.setViewportSize({ width: 375, height: 800 });
        await open(page, { season: 'Autumn', seasonNumber: 3, q: 7000, sold: 600 });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(0);
        const clipped = await page.evaluate(() =>
            Array.from(document.querySelectorAll('[data-board]')).filter((el) => (el as HTMLElement).scrollWidth > (el as HTMLElement).clientWidth + 1).length);
        expect(clipped).toBe(0);
    });
});
