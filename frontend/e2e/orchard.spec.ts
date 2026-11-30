// L4 E2E — the isometric orchard, driven through the deterministic dev harness.
//
// ImperialOrchard is entirely prop-driven (sectorsCount === parcels.length), so
// the harness can exercise multi-sector layouts, seasons and tree densities with
// no backend. Several of the assertions here lock in fixes made earlier in the
// UX work that previously had no automated cover at all:
//
//   * tree slots scale with plantedTrees (sqrt-scaled, capped at 25/sector)
//   * bridges only exist between spatially adjacent sectors — on the diamond
//     layout, sector INDEX adjacency is not spatial adjacency (parcels 0 and 3
//     touch only at a corner and therefore have no bridge)
//   * workers and machines share one y-based depth key with the trees, so
//     nothing renders on top of a canopy or vanishes behind a trunk
//
// Canvas sizes are used as selectors because each entity type draws at a fixed
// resolution: tiles 96x48, trees 110x120, workers 120x200, machines 200x200.

import { test, expect, type Page } from '@playwright/test';
import { PHASE_ACTION_GATING, type GameAction, type SeasonPhase } from '../src/config/phaseConstants';

const TILES_PER_SECTOR = 25; // SECTOR_SIZE 5 x 5

function harnessUrl(params: Record<string, string | number> = {}) {
    const qs = new URLSearchParams(
        Object.entries(params).map(([k, v]) => [k, String(v)])
    ).toString();
    return `/harness.html${qs ? `?${qs}` : ''}`;
}

async function openOrchard(page: Page, params: Record<string, string | number> = {}) {
    await page.goto(harnessUrl(params));
    await expect(page.getByText(/^harness —/)).toBeVisible();
    // The tile canvases are drawn in an effect; wait for the first one.
    await expect(page.locator('canvas[width="96"][height="48"]').first()).toBeAttached();
}

const tiles = (page: Page) => page.locator('canvas[width="96"][height="48"]');

/**
 * Open the radial menu by clicking a tile, and retry until the menu is really there.
 *
 * `locator.click` on a tile canvas flaked in CI-mode runs (retries on, 1 worker): in 2 of 5 full
 * runs one picker spec failed with "Element is not visible" on `nth(12)`, even straight after
 * `expect(tile).toBeVisible()` had passed. The orchard re-renders its tile canvases shortly
 * after mount, so the element Playwright resolved was replaced between the check and the click.
 * This clicks the tile's CURRENT centre by coordinates (what `force` did anyway; the canvases
 * sit under overlays) and repeats until the ring's Irrigate button shows. A repeat click on a
 * tile whose ring is already open just re-selects the same parcel.
 */
async function openRingOnTile(page: Page, index = 12) {
    await expect(async () => {
        const box = await tiles(page).nth(index).boundingBox();
        expect(box, `tile ${index} has no layout box yet`).not.toBeNull();
        await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
        await expect(page.getByRole('button', { name: 'Irrigate', exact: true })).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 15_000 });
}
const trees = (page: Page) => page.locator('canvas[width="110"][height="120"]');
const workers = (page: Page) => page.locator('canvas[width="120"][height="200"]');

test.describe('sector layout', () => {
    for (const sectors of [1, 2, 4] as const) {
        test(`renders ${sectors} sector(s) as ${sectors * TILES_PER_SECTOR} ground tiles`, async ({ page }) => {
            await openOrchard(page, { sectors, trees: 0 });
            await expect(tiles(page)).toHaveCount(sectors * TILES_PER_SECTOR);
        });
    }

    test('the harness banner reflects the requested parameters', async ({ page }) => {
        await openOrchard(page, { sectors: 3, trees: 40, season: 'Winter' });
        await expect(page.getByText(/sectors: 3/)).toBeVisible();
        await expect(page.getByText(/season: Winter/)).toBeVisible();
        await expect(page.getByText(/trees\/parcel: 40/)).toBeVisible();
    });
});

test.describe('tree density', () => {
    test('an empty parcel draws no trees', async ({ page }) => {
        await openOrchard(page, { sectors: 2, trees: 0 });
        await expect(trees(page)).toHaveCount(0);
        // ...but the ground is still there.
        await expect(tiles(page)).toHaveCount(2 * TILES_PER_SECTOR);
    });

    test('a planted parcel draws trees, capped at one per tile slot', async ({ page }) => {
        await openOrchard(page, { sectors: 1, trees: 140 });
        const count = await trees(page).count();
        expect(count).toBeGreaterThan(0);
        expect(count).toBeLessThanOrEqual(TILES_PER_SECTOR);
    });

    test('more planted trees never render fewer tree slots (monotonic density)', async ({ page }) => {
        await openOrchard(page, { sectors: 1, trees: 20 });
        const low = await trees(page).count();
        await openOrchard(page, { sectors: 1, trees: 200 });
        const high = await trees(page).count();
        expect(high).toBeGreaterThanOrEqual(low);
    });

    test('tree placement is deterministic across reloads', async ({ page }) => {
        // getDeterministicSlots seeds off the parcel id, so the same parcel must
        // never reshuffle its trees between renders.
        await openOrchard(page, { sectors: 1, trees: 90 });
        const first = await trees(page).evaluateAll((els) =>
            els.map((e) => (e.parentElement as HTMLElement)?.style.left ?? '').sort()
        );
        await page.reload();
        await expect(tiles(page).first()).toBeAttached();
        const second = await trees(page).evaluateAll((els) =>
            els.map((e) => (e.parentElement as HTMLElement)?.style.left ?? '').sort()
        );
        expect(second).toEqual(first);
    });
});

test.describe('seasons', () => {
    for (const season of ['Winter', 'Spring', 'Summer', 'Autumn'] as const) {
        test(`renders in ${season} without error`, async ({ page }) => {
            const errors: string[] = [];
            page.on('pageerror', (e) => errors.push(String(e)));
            await openOrchard(page, { sectors: 2, trees: 60, season });
            await expect(trees(page).first()).toBeAttached();
            expect(errors).toEqual([]);
        });
    }

    test('winter still draws a full canopy (not bare branches)', async ({ page }) => {
        // Locked decision from sketch 001 rev 7: winter reuses autumn's faceted
        // canopy recoloured to a snow palette. A tree canvas must therefore have
        // non-transparent pixels well above the trunk base.
        await openOrchard(page, { sectors: 1, trees: 140, season: 'Winter' });
        const canopyPixels = await trees(page).first().evaluate((el: HTMLCanvasElement) => {
            const ctx = el.getContext('2d')!;
            // Sample the upper half, where only a canopy can be.
            const { data } = ctx.getImageData(0, 0, el.width, Math.floor(el.height / 2));
            let opaque = 0;
            for (let i = 3; i < data.length; i += 4) if (data[i] > 20) opaque++;
            return opaque;
        });
        expect(canopyPixels).toBeGreaterThan(200);
    });
});

test.describe('workers', () => {
    test('the owner plus a hired helper are both drawn', async ({ page }) => {
        // orchardHarness always passes one hiredLabor entry, so hasHelper is true.
        await openOrchard(page, { sectors: 1, trees: 60 });
        await expect(workers(page)).toHaveCount(2);
    });

    test('workers move over time', async ({ page }) => {
        await openOrchard(page, { sectors: 2, trees: 60, season: 'Summer' });
        const read = () =>
            workers(page).evaluateAll((els) =>
                els.map((e) => (e.parentElement as HTMLElement)?.style.left ?? '')
            );
        const before = await read();
        await page.waitForTimeout(2500);
        const after = await read();
        expect(after).not.toEqual(before);
    });

    // Regression cover for the depth-ordering fix: soil, trees, workers and
    // machines all derive zIndex from the same continuous projected y. Before
    // that, workers rendered inside canopies or disappeared behind trunk bases.
    test('every entity has a numeric z-index from the shared depth key', async ({ page }) => {
        await openOrchard(page, { sectors: 2, trees: 140 });
        const zIndexes = await page
            .locator('div[style*="z-index"]')
            .evaluateAll((els) =>
                els
                    .map((e) => (e as HTMLElement).style.zIndex)
                    .filter((z) => z !== '')
                    .map(Number)
            );
        expect(zIndexes.length).toBeGreaterThan(10);
        expect(zIndexes.every((z) => Number.isFinite(z))).toBe(true);
    });
});

test.describe('inter-sector bridges', () => {
    test('a single sector has no bridges', async ({ page }) => {
        await openOrchard(page, { sectors: 1, trees: 0 });
        // Bridges are the only entities rendered at the fixed zIndex 40.
        await expect(page.locator('div[style*="z-index: 40"]')).toHaveCount(0);
    });

    test('multiple sectors produce bridges only between adjacent ones', async ({ page }) => {
        await openOrchard(page, { sectors: 4, trees: 0 });
        const bridges = await page.locator('div[style*="z-index: 40"]').count();
        // On the diamond super-grid, 4 parcels form a rhombus: 4 shared edges.
        // Parcels 0 and 3 sit diagonally and share only a corner, so a naive
        // "bridge between consecutive indices" implementation would give 3 and
        // a fully-connected one would give 6.
        expect(bridges).toBe(4);
    });
});

test.describe('interaction', () => {
    test('clicking a tile opens the radial action menu', async ({ page }) => {
        await openOrchard(page, { sectors: 1, trees: 60, season: 'Summer' });
        await openRingOnTile(page);
        // The menu renders its actions as buttons with emoji + label.
        await expect(page.getByText('Harvest').first()).toBeVisible();
    });
});

// ECON-01 (plan 03-07) Task 3 — the fertilizer-type picker on the orchard's
// radial-menu entry point, driven end-to-end in a real browser rather than
// jsdom. This is the layer that caught a real bug during this task: the
// fertilize button is a DOM descendant of the container that clears
// `selectedParcel` on any click (`handleBackgroundClick`), so opening the
// Radix dropdown without stopping propagation closed it again on the same
// click. Fixed in ImperialOrchard.tsx; these specs guard the fix.
//
// The radial menu gates on the GAME phase (UX-12), not on the season's visual
// phase. The harness defaults to game phase 'Growth', where fertilize is allowed;
// `season` only drives the visuals.
test.describe('fertilizer-type picker (ECON-01, plan 03-07)', () => {
    async function openPicker(page: Page, params: Record<string, string | number> = {}) {
        await openOrchard(page, { sectors: 1, trees: 60, season: 'Spring', ...params });
        await openRingOnTile(page);
        await page.getByRole('button', { name: 'Fertilize' }).click();
        await expect(page.getByRole('menu')).toBeVisible();
    }

    test('opens with three labelled options, each with a one-line tradeoff caption', async ({ page }) => {
        await openPicker(page);

        const items = page.getByRole('menuitemradio');
        await expect(items).toHaveCount(3);
        await expect(page.getByText('Fertilize with Organic-Compatible')).toBeVisible();
        await expect(page.getByText('Fertilize with Synthetic-Standard')).toBeVisible();
        await expect(page.getByText('Fertilize with Synthetic-Intensive')).toBeVisible();
        await expect(page.getByText('No yield bonus, organic-safe')).toBeVisible();
        await expect(page.getByText('Baseline yield')).toBeVisible();
        await expect(page.getByText('+5% yield, not organic-safe')).toBeVisible();
    });

    // ECON-REBALANCE: synthetic types are refused on organic parcels (reverses D-02's
    // display-only warning), so they render disabled with the reason.
    test('disables both synthetic types on an organic parcel and keeps Organic-Compatible enabled', async ({ page }) => {
        await openPicker(page, { organic: 'true' });

        for (const name of ['Synthetic-Standard', 'Synthetic-Intensive']) {
            const item = page.getByRole('menuitemradio').filter({ hasText: name });
            await expect(item).toHaveAttribute('aria-disabled', 'true');
            await expect(item).toContainText('Not allowed on organic parcels');
        }

        // An enabled item is clickable and closes the menu; asserting only the ARIA
        // attribute would pass a picker that merely looked right.
        const organicItem = page.getByRole('menuitemradio').filter({ hasText: 'Organic-Compatible' });
        await expect(organicItem).not.toHaveAttribute('aria-disabled', 'true');
        await organicItem.click();
        await expect(page.getByRole('menu')).not.toBeVisible();
    });

    test('shows each type\'s price', async ({ page }) => {
        await openPicker(page);

        await expect(page.getByRole('menuitemradio').filter({ hasText: 'Organic-Compatible' })).toContainText('650 PLN');
        await expect(page.getByRole('menuitemradio').filter({ hasText: 'Synthetic-Standard' })).toContainText('500 PLN');
        await expect(page.getByRole('menuitemradio').filter({ hasText: 'Synthetic-Intensive' })).toContainText('800 PLN');
    });

    test('when the parcel is not organic, all three items show their normal captions', async ({ page }) => {
        await openPicker(page, { organic: 'false' });

        await expect(page.getByText('+5% yield, not organic-safe')).toBeVisible();
        await expect(page.getByText('Not allowed on organic parcels')).toHaveCount(0);
    });

    test('long-text backstop: labels fit on one line and captions truncate with ellipsis rather than wrap', async ({ page }) => {
        // Organic case exercises the longest string in the set (the warning
        // caption), per the UI contract's backstop item.
        await openPicker(page, { organic: 'true' });

        const items = page.getByRole('menuitemradio');
        const count = await items.count();
        expect(count).toBe(3);

        for (let i = 0; i < count; i++) {
            const measurements = await items.nth(i).evaluate((el) => {
                const spans = el.querySelectorAll('span');
                const labelEl = spans[1] as HTMLElement;
                const captionEl = spans[2] as HTMLElement;
                const captionStyle = getComputedStyle(captionEl);
                return {
                    label: labelEl.textContent,
                    // A wrapped label would render taller than one line.
                    labelLineCount: Math.round(
                        labelEl.getBoundingClientRect().height / parseFloat(getComputedStyle(labelEl).lineHeight)
                    ),
                    caption: captionEl.textContent,
                    captionScrollWidth: captionEl.scrollWidth,
                    captionClientWidth: captionEl.clientWidth,
                    captionWhiteSpace: captionStyle.whiteSpace,
                    captionTextOverflow: captionStyle.textOverflow,
                };
            });

            expect(measurements.labelLineCount, `label "${measurements.label}" wrapped`).toBe(1);
            // Ellipsis truncation, not wrapping, is the mechanism — assert the
            // CSS that makes that true rather than just eyeballing a screenshot.
            expect(measurements.captionWhiteSpace).toBe('nowrap');
            expect(measurements.captionTextOverflow).toBe('ellipsis');
        }

        // DropdownMenuContent has a fixed width (w-64) so a long caption cannot
        // stretch it — confirmed by measurement, not assumed.
        const contentBox = await page.getByRole('menu').boundingBox();
        // Still a growth guard, not a size spec: w-72 is 288px outer (QUAL-12 widened it from 256
        // so the 14px label fits on one line in wide fallback fonts).
        expect(contentBox?.width).toBeLessThan(300);
    });
});

// UX-12 — the radial menu gates its buttons on the GAME phase, through the same
// `isActionAllowed` table App.tsx uses before it dispatches. It used to compare a per-action
// list with the season's VISUAL phase (Dormancy/Awakening/Bloom/Harvest/Decay), found on the
// deployed Playground build: Plant and Organic (['Investment']) never enabled, and Fertilize was
// enabled in game phase Hiring, where App.tsx then refused it with "Action Restricted".
test.describe('radial menu gates on the game phase (UX-12)', () => {
    const RING: Array<[label: string, action: GameAction]> = [
        ['Irrigate', 'water'],
        ['Prune', 'prune'],
        ['Fertilize', 'fertilize'],
        ['Harvest', 'harvest'],
        ['Plant', 'plant'],
        ['Organic', 'organic'],
    ];
    const PHASES = Object.keys(PHASE_ACTION_GATING) as SeasonPhase[];

    async function openRing(page: Page, params: Record<string, string | number>) {
        await openOrchard(page, { sectors: 1, trees: 60, ...params });
        await openRingOnTile(page);
        await expect(page.getByRole('button', { name: 'Irrigate', exact: true })).toBeVisible();
    }

    for (const phase of PHASES) {
        test(`every ring button matches PHASE_ACTION_GATING in game phase ${phase}`, async ({ page }) => {
            await openRing(page, { season: 'Spring', phase });
            for (const [label, action] of RING) {
                const button = page.getByRole('button', { name: label, exact: true });
                if (PHASE_ACTION_GATING[phase].includes(action)) {
                    await expect(button, `${label} should be enabled in ${phase}`).toBeEnabled();
                } else {
                    await expect(button, `${label} should be disabled in ${phase}`).toBeDisabled();
                }
            }
        });
    }

    test('Plant and Organic enable in Investment whatever the season looks like', async ({ page }) => {
        for (const season of ['Spring', 'Summer', 'Autumn', 'Winter']) {
            await openRing(page, { season, phase: 'Investment' });
            await expect(page.getByRole('button', { name: 'Plant', exact: true }), `Plant in ${season}`).toBeEnabled();
            await expect(page.getByRole('button', { name: 'Organic', exact: true }), `Organic in ${season}`).toBeEnabled();
        }
    });

    test('Fertilize is disabled in Hiring even though the season looks like Awakening', async ({ page }) => {
        await openRing(page, { season: 'Spring', phase: 'Hiring' });
        await expect(page.getByRole('button', { name: 'Fertilize', exact: true })).toBeDisabled();
    });
});

// Plan 004 PR2: the orchard info box tells bearing trees from young ones.
test.describe('orchard info: bearing and young trees (plan 004)', () => {
    test('says how many trees bear fruit now and how many are young, with the years to a full crop', async ({ page }) => {
        await openOrchard(page, { sectors: 2, trees: 200, young: 150 });
        // two parcels of 200 trees, 150 planted this year each: 100 bearing, 300 young, a full crop in 3 years
        await expect(page.locator('[data-orchard-trees]')).toHaveText('100 mature · 300 young (full crop in 3 yrs)');
    });

    test('shows how far the organic conversion is and when the first organic harvest comes', async ({ page }) => {
        await openOrchard(page, { sectors: 1, trees: 100, organic: 'true' });
        // applied in season 1, now season 3: certified at the start of season 9, first organic Summer is season 10 (year 3)
        await expect(page.locator('[data-orchard-organic]')).toHaveText('Organic: conversion season 3 of 8, certified in 6 seasons · first organic harvest: Summer, year 3');
    });

    test('shows no organic line for a conventional orchard', async ({ page }) => {
        await openOrchard(page, { sectors: 1, trees: 100 });
        await expect(page.locator('[data-orchard-organic]')).toHaveCount(0);
    });

    test('shows no young-tree line when every tree is mature', async ({ page }) => {
        await openOrchard(page, { sectors: 2, trees: 200 });
        await expect(page.locator('[data-orchard-trees]')).toHaveCount(0);
        await expect(page.getByText('400 trees')).toBeVisible();
    });
});

// The info box shows what is in stock and stays narrow enough not to cover the orchard.
test.describe('orchard info box: supplies and width', () => {
    test('lists fertilizer, organic treatment and pesticide in stock', async ({ page }) => {
        await openOrchard(page, { sectors: 2, trees: 100 });
        await expect(page.locator('[data-orchard-supplies]')).toHaveText('Fertilizer 10 · Organic treatment 8 · Pesticide 5');
    });

    test('is at most 250 px wide even with the organic and young-tree lines', async ({ page }) => {
        await openOrchard(page, { sectors: 2, trees: 200, young: 150, organic: 'true' });
        const box = await page.locator('[data-orchard-info]').boundingBox();
        expect(box).not.toBeNull();
        expect(box!.width).toBeLessThanOrEqual(251);
    });
});

// UX-14 (plan 09-09): owned buildings on the orchard's north-west border.
// Buildings are raster <img> elements, NOT canvases, so the canvas-dimension selector convention
// used everywhere above does not apply here: they are selected by their data-building attribute.
// The harness `buildings` parameter defaults to none, so none of the specs above see them.
test.describe('owned buildings (UX-14)', () => {
    const ALL = 'warehouse:1,coldStorage:1,processingPlant:1,socialFacilities:1';
    const ORDER = ['warehouse', 'coldStorage', 'processingPlant', 'socialFacilities'];
    const buildings = (page: Page) => page.locator('img[data-building]');
    const open = async (page: Page, params: Record<string, string | number> = {}) => {
        await openOrchard(page, { sectors: 1, trees: 60, ...params });
        await expect(page.getByText(/buildings: /)).toBeVisible();
    };

    test('owning nothing draws no building and no placeholder', async ({ page }) => {
        await open(page);
        await expect(buildings(page)).toHaveCount(0);
    });

    test('one owned building draws exactly one, of that type', async ({ page }) => {
        await open(page, { buildings: 'socialFacilities:1' });
        await expect(buildings(page)).toHaveCount(1);
        await expect(buildings(page).first()).toHaveAttribute('data-building', 'socialFacilities');
    });

    test('all four draw, actually rendered (non-zero size) and loaded', async ({ page }) => {
        await open(page, { buildings: ALL });
        await expect(buildings(page)).toHaveCount(4);
        await expect.poll(() => buildings(page).evaluateAll((els) => els.every((e) => (e as HTMLImageElement).complete))).toBe(true);
        const sizes = await buildings(page).evaluateAll((els) =>
            els.map((e) => {
                const i = e as HTMLImageElement;
                const r = i.getBoundingClientRect();
                return { w: r.width, h: r.height, loaded: i.naturalWidth > 0 };
            })
        );
        for (const s of sizes) {
            expect(s.w).toBeGreaterThan(40);
            expect(s.h).toBeGreaterThan(40);
            expect(s.loaded).toBe(true);
        }
    });

    test('fixed slot order, independent of the order they are listed in', async ({ page }) => {
        const positions = async () => {
            const rows = await buildings(page).evaluateAll((els) =>
                els.map((e) => ({ t: (e as HTMLElement).dataset.building!, y: e.getBoundingClientRect().bottom }))
            );
            return rows.sort((a, b) => a.y - b.y).map((r) => r.t);
        };
        await open(page, { buildings: ALL });
        expect(await positions()).toEqual(ORDER);
        await open(page, { buildings: 'socialFacilities:1,processingPlant:1,coldStorage:1,warehouse:1' });
        expect(await positions()).toEqual(ORDER);
    });

    test('the art swaps with the season and nothing moves', async ({ page }) => {
        const srcs = new Set<string>();
        let layout: string | null = null;
        for (const season of ['Winter', 'Spring', 'Summer', 'Autumn']) {
            await open(page, { buildings: ALL, season });
            const snap = await buildings(page).evaluateAll((els) =>
                els.map((e) => {
                    const h = e as HTMLElement;
                    return `${h.dataset.building}@${h.style.left},${h.style.top},${h.style.zIndex}`;
                })
            );
            const here = JSON.stringify(snap);
            if (layout === null) layout = here;
            expect(here).toBe(layout);
            srcs.add((await buildings(page).first().getAttribute('src'))!);
        }
        expect(srcs.size).toBe(4);
    });

    test('depth uses the shared key at the building offset (+1, below trees at +2)', async ({ page }) => {
        await open(page, { buildings: ALL });
        const rows = await buildings(page).evaluateAll((els) =>
            els.map((e) => {
                const h = e as HTMLElement;
                return { top: parseFloat(h.style.top), z: Number(h.style.zIndex) };
            })
        );
        expect(rows).toHaveLength(4);
        // BUILDING_Y_OFFSET is 0, so `top` is the projected y. Literal +1 on purpose: this is the
        // guard, and it must not import the constant it guards.
        for (const r of rows) expect(r.z).toBe(Math.round(r.top * 10) + 1);
    });

    test('raising the level swaps the art in place and never adds a second element', async ({ page }) => {
        await open(page, { buildings: 'warehouse:1' });
        const before = await buildings(page).first().getAttribute('src');
        await open(page, { buildings: 'warehouse:2' });
        await expect(buildings(page)).toHaveCount(1);
        expect(await buildings(page).first().getAttribute('src')).not.toBe(before);
    });

    test('buildings are drawn once for the farm, not once per parcel', async ({ page }) => {
        await open(page, { sectors: 4, buildings: ALL });
        await expect(buildings(page)).toHaveCount(4);
    });

    test('a building never intercepts clicks meant for the orchard', async ({ page }) => {
        await open(page, { buildings: ALL });
        const pe = await buildings(page).evaluateAll((els) => els.map((e) => getComputedStyle(e).pointerEvents));
        expect(pe).toEqual(['none', 'none', 'none', 'none']);
    });
});

// UX-16: lawns and access roads on the OUTER edges of every parcel. Each apron is a canvas carrying
// data-apron (edge), data-apron-sector, data-apron-kind (lawn | spur) and data-apron-season; they
// are selected by those attributes, not by canvas size.
test.describe('orchard aprons: lawns and access roads (UX-16)', () => {
    const ALL = 'warehouse:1,coldStorage:1,processingPlant:1,socialFacilities:1';
    const lawns = (page: Page) => page.locator('canvas[data-apron-kind="lawn"]');
    const spurs = (page: Page) => page.locator('canvas[data-apron-kind="spur"]');
    const open = async (page: Page, params: Record<string, string | number> = {}) => {
        await openOrchard(page, { trees: 60, ...params });
        await expect(lawns(page).first()).toBeAttached();
    };
    const edgeSet = (page: Page, kind: 'lawn' | 'spur' = 'lawn') =>
        page.locator(`canvas[data-apron-kind="${kind}"]`).evaluateAll((els) =>
            els.map((e) => `${e.getAttribute('data-apron-sector')}:${e.getAttribute('data-apron')}`).sort());

    test('one parcel: all four edges get a lawn and a spur, none of it clickable', async ({ page }) => {
        await open(page, { sectors: 1 });
        expect(await edgeSet(page)).toEqual(['0:NE', '0:NW', '0:SE', '0:SW']);
        expect(await edgeSet(page, 'spur')).toEqual(['0:NE', '0:NW', '0:SE', '0:SW']);
        const pe = await page.locator('canvas[data-apron]').evaluateAll((els) => els.map((e) => getComputedStyle(e).pointerEvents));
        expect(pe).toEqual(Array(8).fill('none'));
    });

    test('only OUTER edges: a shared edge has no apron, on either parcel', async ({ page }) => {
        await open(page, { sectors: 2 });
        // sector 1 is up-right of sector 0: they share 0:NE and 1:SW
        expect(await edgeSet(page)).toEqual(['0:NW', '0:SE', '0:SW', '1:NE', '1:NW', '1:SE'].sort());
        await open(page, { sectors: 4 });
        expect(await edgeSet(page)).toEqual(['0:NW', '0:SW', '1:NE', '1:NW', '2:SE', '2:SW', '3:NE', '3:SE']);
        expect(await edgeSet(page, 'spur')).toEqual(await edgeSet(page));
    });

    test('adding a parcel takes the apron off the edge that is now shared', async ({ page }) => {
        await open(page, { sectors: 1 });
        expect(await edgeSet(page)).toContain('0:NE');
        await open(page, { sectors: 2 });
        expect(await edgeSet(page)).not.toContain('0:NE');
        expect(await edgeSet(page)).not.toContain('1:SW');
    });

    test('the lawns cover every building slot (grass under the anchor of all four buildings, at 4 parcels too)', async ({ page }) => {
        for (const sectors of [1, 4]) {
            await open(page, { sectors, buildings: ALL, season: 'Summer' });
            await expect.poll(() => page.locator('img[data-building]').evaluateAll((els) => els.every((e) => (e as HTMLImageElement).complete))).toBe(true);
            const probes = await page.evaluate(() => {
                const canvases = Array.from(document.querySelectorAll<HTMLCanvasElement>('canvas[data-apron-kind="lawn"]'));
                return Array.from(document.querySelectorAll<HTMLImageElement>('img[data-building]')).map((img) => {
                    const r = img.getBoundingClientRect();
                    const x = r.left + r.width / 2, y = r.bottom - 2; // the anchor: bottom centre, on the ground
                    for (const c of canvases) {
                        const b = c.getBoundingClientRect();
                        if (x < b.left || x > b.right || y < b.top || y > b.bottom) continue;
                        // the mean of a 9x9 patch, so a single grass tuft or flower under the anchor cannot decide it
                        const cx = Math.round((x - b.left) * c.width / b.width), cy = Math.round((y - b.top) * c.height / b.height);
                        const d = c.getContext('2d')!.getImageData(cx - 4, cy - 4, 9, 9).data;
                        const sum = [0, 0, 0]; let n = 0;
                        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { sum[0] += d[i]; sum[1] += d[i + 1]; sum[2] += d[i + 2]; n++; }
                        if (n > 60) return { building: img.dataset.building, rgb: sum.map((v) => v / n) };
                    }
                    return { building: img.dataset.building, rgb: null };
                });
            });
            expect(probes).toHaveLength(4);
            for (const p of probes) {
                expect(p.rgb, `${p.building} (${sectors} parcels) stands on no lawn`).not.toBeNull();
                const [r, g, b] = p.rgb!;
                expect(g, `${p.building}: lawn is green, not road`).toBeGreaterThan(r);
                expect(g).toBeGreaterThan(b);
            }
        }
    });

    test('each season has its own lawn: different between seasons, snow in winter', async ({ page }) => {
        const shots: Record<string, { data: string; light: number }> = {};
        for (const season of ['Spring', 'Summer', 'Autumn', 'Winter']) {
            await open(page, { sectors: 1, season });
            const sw = page.locator('canvas[data-apron-kind="lawn"][data-apron="SW"]');
            await expect(sw).toHaveCount(1);
            shots[season] = await sw.evaluate((c: HTMLCanvasElement) => {
                const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
                let sum = 0, n = 0;
                for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { sum += d[i] + d[i + 1] + d[i + 2]; n++; }
                return { data: c.toDataURL(), light: sum / n / 3 };
            });
        }
        expect(new Set(Object.values(shots).map((s) => s.data)).size).toBe(4);
        expect(shots.Winter.light).toBeGreaterThan(shots.Summer.light + 60); // snow
        await open(page, { sectors: 1, season: 'Spring' });
        await expect(lawns(page).first()).toHaveAttribute('data-apron-season', 'Awakening');
        await open(page, { sectors: 1, season: 'Winter' });
        await expect(lawns(page).first()).toHaveAttribute('data-apron-season', 'Dormancy');
    });

    test('aprons are ground: below the soil tiles, below the buildings, and never change any other z-order', async ({ page }) => {
        const snapshot = () => page.evaluate(() => {
            const z = (e: Element) => getComputedStyle(e).zIndex;
            return {
                tiles: Array.from(document.querySelectorAll('canvas[width="96"][height="48"]')).map((c) => z(c.parentElement!)),
                // the depth key lives on the wrapper div the entity loop puts around each tree
                trees: Array.from(document.querySelectorAll('canvas[width="110"][height="120"]')).map((c) => (c.closest('div[style*="z-index"]') as HTMLElement | null)?.style.zIndex ?? 'none'),
                buildings: Array.from(document.querySelectorAll('img[data-building]')).map((e) => `${(e as HTMLElement).dataset.building}:${z(e)}`),
                // DOM order of everything that is not an apron, to catch a re-sort
                order: Array.from(document.querySelectorAll('[data-parcel-id], img[data-building], canvas[width="110"]')).map((e) => e.tagName + (e.getAttribute('data-parcel-id') ?? e.getAttribute('data-building') ?? '')),
            };
        });
        const world = { sectors: 2, trees: 60, buildings: ALL };
        await openOrchard(page, { ...world, aprons: 'off' });
        await expect(page.locator('canvas[data-apron]')).toHaveCount(0);
        const without = await snapshot();
        expect(without.trees.length).toBeGreaterThan(0);
        expect(without.trees.every((t) => t !== 'none' && t !== '')).toBe(true);
        await open(page, world);
        const withAprons = await snapshot();
        expect(withAprons).toEqual(without);

        const lawnZ = await lawns(page).evaluateAll((els) => els.map((e) => Number(getComputedStyle(e).zIndex)));
        expect(lawnZ.length).toBeGreaterThan(0);
        for (const z of lawnZ) expect(z).toBe(-1_000_003); // GROUND_Z.lawn: below every entity, including buildings with a negative y
        for (const t of withAprons.tiles) expect(Number(t)).toBe(0);
        // the spur lies over the soil it enters, but under every tree and building
        const spurZ = await spurs(page).evaluateAll((els) => els.map((e) => Number(getComputedStyle(e).zIndex)));
        for (const z of spurZ) expect(z).toBe(-1_000_001); // GROUND_Z.spur
    });

    test('an apron never intercepts a click: nothing at a point inside a lawn resolves to the apron, and tiles still select', async ({ page }) => {
        await open(page, { sectors: 1, buildings: ALL });
        const hit = await lawns(page).evaluateAll((els) => els.map((c) => {
            const b = c.getBoundingClientRect();
            const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
            return !!top && (top as HTMLElement).hasAttribute('data-apron');
        }));
        expect(hit.every((h) => h === false)).toBe(true);
        await openRingOnTile(page, 12);
    });

    test('the spur sits in the middle of the edge: it covers the tile the bridges cross at', async ({ page }) => {
        await open(page, { sectors: 1 });
        // Tile (row 2, col 0) is the NW crossing tile. Tiles are in depth order in the DOM, not row-major, so
        // find it geometrically: tile (0,0) is the topmost, and (2,0) lies two tile-rows down-left of it.
        const boxes = (await tiles(page).evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })));
        const top = boxes.reduce((a, b) => (b.y < a.y ? b : a));
        const tile = boxes.find((b) => Math.abs(b.x - (top.x - top.width)) < 2 && Math.abs(b.y - (top.y + top.height)) < 2) ?? null;
        const spur = await page.locator('canvas[data-apron-kind="spur"][data-apron="NW"]').boundingBox();
        expect(tile).not.toBeNull();
        expect(spur).not.toBeNull();
        const tx = tile!.x + tile!.width / 2, ty = tile!.y + tile!.height / 2;
        expect(tx).toBeGreaterThan(spur!.x);
        expect(tx).toBeLessThan(spur!.x + spur!.width);
        expect(ty).toBeGreaterThan(spur!.y);
        expect(ty).toBeLessThan(spur!.y + spur!.height);
    });
    // ---- owner feedback: the roads turn, connect, and lead to the buildings --------------------------------

    const roads = (page: Page) => page.locator('canvas[data-roads]');
    const pieceCounts = async (page: Page) => {
        const kinds = ((await roads(page).getAttribute('data-road-pieces')) ?? '').split(',').filter(Boolean);
        const count = (k: string) => kinds.filter((x) => x === k).length;
        return { road: count('road'), corner: count('corner'), junction: count('junction'), building: count('building') };
    };

    test('the roads are one network: a turn piece at every outer corner, a junction at every concave pocket', async ({ page }) => {
        // [parcels, outer edges (= straight roads), convex corners, concave junction squares]
        for (const [sectors, edges, corner, junction] of [[1, 4, 4, 0], [2, 6, 4, 0], [3, 8, 5, 2], [4, 8, 4, 0]]) {
            await open(page, { sectors, season: 'Summer' });
            await expect(roads(page)).toHaveCount(1);
            expect(await pieceCounts(page), `${sectors} parcels`).toEqual({ road: edges, corner, junction, building: 0 });
        }
    });

    test('one parcel: gravel runs round all four corners, so the four roads close into a ring', async ({ page }) => {
        await open(page, { sectors: 1, season: 'Summer' });
        const probes = await page.evaluate(() => {
            const tiles = Array.from(document.querySelectorAll<HTMLCanvasElement>('canvas[width="96"][height="48"]')).map((c) => c.getBoundingClientRect());
            const z = tiles[0].width / 96;
            const top = tiles.reduce((a, b) => (b.top < a.top ? b : a)), bottom = tiles.reduce((a, b) => (b.bottom > a.bottom ? b : a));
            const left = tiles.reduce((a, b) => (b.left < a.left ? b : a)), right = tiles.reduce((a, b) => (b.right > a.right ? b : a));
            // the grid's four vertices; the corner of the road lies 0.45 tile beyond each, in both axes
            const pts = {
                north: { x: top.left + top.width / 2, y: top.top - 0.9 * 24 * z },
                east: { x: right.right + 0.9 * 48 * z, y: right.top + right.height / 2 },
                south: { x: bottom.left + bottom.width / 2, y: bottom.bottom + 0.9 * 24 * z },
                west: { x: left.left - 0.9 * 48 * z, y: left.top + left.height / 2 },
            };
            const c = document.querySelector<HTMLCanvasElement>('canvas[data-roads]')!;
            const b = c.getBoundingClientRect();
            const out: Record<string, number[] | null> = {};
            for (const [name, p] of Object.entries(pts)) {
                const d = c.getContext('2d')!.getImageData(Math.round((p.x - b.left) * c.width / b.width), Math.round((p.y - b.top) * c.height / b.height), 1, 1).data;
                out[name] = d[3] > 200 ? [d[0], d[1], d[2]] : null;
            }
            return out;
        });
        for (const [corner, rgb] of Object.entries(probes)) {
            expect(rgb, `no road at the ${corner} corner`).not.toBeNull();
            expect(rgb![0], `${corner} corner is gravel, not grass`).toBeGreaterThan(rgb![1]);
        }
    });

    test('spurs lead to OWNED buildings only, straight from the orchard-side road to the base of each sprite', async ({ page }) => {
        await open(page, { sectors: 1, season: 'Summer' });
        expect(await roads(page).getAttribute('data-road-buildings')).toBe('');
        expect((await pieceCounts(page)).building).toBe(0);

        await open(page, { sectors: 1, season: 'Summer', buildings: 'coldStorage:1' });
        expect(await roads(page).getAttribute('data-road-buildings')).toBe('coldStorage');

        await open(page, { sectors: 1, season: 'Summer', buildings: ALL });
        await expect(page.locator('img[data-building]')).toHaveCount(4);
        expect(await roads(page).getAttribute('data-road-buildings')).toBe('warehouse,coldStorage,processingPlant,socialFacilities');
        // Each spur runs from the road on the ORCHARD side to the building's base and stops at its anchor
        // (bottom centre of the sprite): gravel just on the road side of the anchor, nothing just beyond it.
        const probes = await page.evaluate(() => {
            const c = document.querySelector<HTMLCanvasElement>('canvas[data-roads]')!;
            const b = c.getBoundingClientRect();
            const px = (x: number, y: number) => {
                const d = c.getContext('2d')!.getImageData(Math.round((x - b.left) * c.width / b.width), Math.round((y - b.top) * c.height / b.height), 1, 1).data;
                return d[3] > 200 ? [d[0], d[1], d[2]] : null;
            };
            return Array.from(document.querySelectorAll<HTMLImageElement>('img[data-building]')).map((img) => {
                const r = img.getBoundingClientRect();
                const z = r.width / 134.4; // the sprite is 1.4 tiles wide
                const ax = r.left + r.width / 2, ay = r.bottom;
                // north-west buildings are reached from the +col side, south-west ones from the -row side
                const nw = img.dataset.building === 'warehouse' || img.dataset.building === 'coldStorage';
                const dir = nw ? { x: 48 * z, y: 24 * z } : { x: 48 * z, y: -24 * z };
                return {
                    building: img.dataset.building,
                    toward: px(ax + 0.35 * dir.x, ay + 0.35 * dir.y),
                    beyond: px(ax - 0.5 * dir.x, ay - 0.5 * dir.y),
                };
            });
        });
        for (const d of probes) {
            expect(d.toward, `no gravel between ${d.building} and the road`).not.toBeNull();
            expect(d.toward![0], `${d.building}: the link is gravel`).toBeGreaterThan(d.toward![1]);
            expect(d.beyond, `${d.building}: the spur runs past the building`).toBeNull();
        }
    });

    test('roads and building spurs are ground too: below everything, pointer-events none', async ({ page }) => {
        await open(page, { sectors: 3, buildings: ALL });
        const info = await roads(page).evaluate((e) => ({ z: Number(getComputedStyle(e).zIndex), pe: getComputedStyle(e).pointerEvents }));
        expect(info.z).toBe(-1_000_002); // GROUND_Z.roads
        expect(info.pe).toBe('none');
        const lawnZ = await lawns(page).evaluateAll((els) => els.map((e) => Number(getComputedStyle(e).zIndex)));
        for (const z of lawnZ) expect(z, 'the roads lie above the lawns').toBeLessThan(info.z);
    });
    // The clearance and visibility of the buildings are MEASURED ON RENDERED PIXELS, in one page and one
    // viewport. Two earlier gates were wrong: a geometric footprint model said 6 px of clearance at row 7.5
    // while the sprites sat on the road (0 px), and a pixel check mixed two pages with different layouts.
    //   A = buildings + aprons      B = aprons only (the ring road alone: spurs exist only for owned buildings)
    //   C = buildings, no aprons    D = nothing
    // sprite pixels = |C - D|; hidden = sprite pixels where A looks like B (the lawn or road is painted over
    // the building); on-road = sprite pixels lying on a ring-road pixel of B; gap = nearest ring-road pixel.
    test('buildings stand on the lawn: none is painted over by the ground, none stands on the road', async ({ page }) => {
        test.setTimeout(120_000);
        const BUILDINGS = ['warehouse', 'coldStorage', 'processingPlant', 'socialFacilities'];
        for (const sectors of [1, 4]) {
            const grab = async (params: Record<string, string | number>) => {
                await openOrchard(page, { sectors, trees: 140, season: 'Summer', ...params });
                await expect.poll(() => page.locator('img[data-building]').evaluateAll((els) => els.every((e) => (e as HTMLImageElement).complete))).toBe(true);
                await page.waitForTimeout(1500);
                return (await page.screenshot()).toString('base64');
            };
            const A = await grab({ buildings: ALL });
            const rects = await page.locator('img[data-building]').evaluateAll((els) => els.map((e) => {
                const r = e.getBoundingClientRect();
                return { name: (e as HTMLElement).dataset.building!, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
            }));
            const B = await grab({});
            const C = await grab({ buildings: ALL, aprons: 'off' });
            const D = await grab({ aprons: 'off' });
            const metrics = await page.evaluate(async ({ A, B, C, D, rects }) => {
                const load = async (b64: string) => {
                    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
                    const bmp = await createImageBitmap(blob);
                    const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
                    const ctx = cv.getContext('2d')!; ctx.drawImage(bmp, 0, 0);
                    return { w: bmp.width, h: bmp.height, d: ctx.getImageData(0, 0, bmp.width, bmp.height).data };
                };
                const [a, b, c, d] = await Promise.all([A, B, C, D].map(load));
                const W = a.w, H = a.h;
                const isRoad = (i: number) => {
                    const r = b.d[i], g = b.d[i + 1], bl = b.d[i + 2];
                    return r > 165 && r < 215 && g > 145 && g < 195 && bl > 105 && bl < 165 && (r - bl) > 35 && (r - bl) < 75 && Math.abs(r - g) < 30;
                };
                return rects.map(({ name, x, y, w, h }) => {
                    const pad = 60;
                    const x0 = Math.max(0, x - pad), y0 = Math.max(0, y - pad), x1 = Math.min(W, x + w + pad), y1 = Math.min(H, y + h + pad);
                    const sprite: [number, number][] = [];
                    for (let yy = Math.max(0, y); yy < Math.min(H, y + h); yy++) for (let xx = Math.max(0, x); xx < Math.min(W, x + w); xx++) {
                        const i = (yy * W + xx) * 4;
                        if (Math.abs(c.d[i] - d.d[i]) + Math.abs(c.d[i + 1] - d.d[i + 1]) + Math.abs(c.d[i + 2] - d.d[i + 2]) > 90) sprite.push([xx, yy]);
                    }
                    let hidden = 0, onRoad = 0;
                    for (const [xx, yy] of sprite) {
                        const i = (yy * W + xx) * 4;
                        if (Math.abs(a.d[i] - b.d[i]) + Math.abs(a.d[i + 1] - b.d[i + 1]) + Math.abs(a.d[i + 2] - b.d[i + 2]) < 25) hidden++;
                        if (isRoad(i)) onRoad++;
                    }
                    // distance transform (two-pass chamfer, 3-4) over the padded window: nearest ring-road pixel
                    const ww = x1 - x0, hh = y1 - y0, INF = 1e9, dist = new Float32Array(ww * hh).fill(INF);
                    for (let yy = 0; yy < hh; yy++) for (let xx = 0; xx < ww; xx++) if (isRoad(((y0 + yy) * W + (x0 + xx)) * 4)) dist[yy * ww + xx] = 0;
                    for (let yy = 0; yy < hh; yy++) for (let xx = 0; xx < ww; xx++) {
                        const k = yy * ww + xx; let v = dist[k];
                        if (xx > 0) v = Math.min(v, dist[k - 1] + 1);
                        if (yy > 0) v = Math.min(v, dist[k - ww] + 1);
                        if (xx > 0 && yy > 0) v = Math.min(v, dist[k - ww - 1] + 1.41);
                        if (xx < ww - 1 && yy > 0) v = Math.min(v, dist[k - ww + 1] + 1.41);
                        dist[k] = v;
                    }
                    for (let yy = hh - 1; yy >= 0; yy--) for (let xx = ww - 1; xx >= 0; xx--) {
                        const k = yy * ww + xx; let v = dist[k];
                        if (xx < ww - 1) v = Math.min(v, dist[k + 1] + 1);
                        if (yy < hh - 1) v = Math.min(v, dist[k + ww] + 1);
                        if (xx < ww - 1 && yy < hh - 1) v = Math.min(v, dist[k + ww + 1] + 1.41);
                        if (xx > 0 && yy < hh - 1) v = Math.min(v, dist[k + ww - 1] + 1.41);
                        dist[k] = v;
                    }
                    let gap = Infinity;
                    for (const [xx, yy] of sprite) gap = Math.min(gap, dist[(yy - y0) * ww + (xx - x0)]);
                    return { name, sprite: sprite.length, hiddenPct: sprite.length ? (100 * hidden) / sprite.length : 0, onRoad, gap };
                });
            }, { A, B, C, D, rects });
            expect(metrics.map((m) => m.name).sort(), `${sectors} parcels`).toEqual([...BUILDINGS].sort());
            for (const m of metrics) {
                expect(m.sprite, `${m.name} (${sectors} parcels) has sprite pixels`).toBeGreaterThan(3000);
                expect(m.hiddenPct, `${m.name} (${sectors} parcels): ${m.hiddenPct.toFixed(1)}% of the sprite is painted over by the ground`).toBeLessThan(10);
                expect(m.onRoad, `${m.name} (${sectors} parcels): ${m.onRoad} sprite pixels stand on the ring road`).toBeLessThanOrEqual(20);
                expect(m.gap, `${m.name} (${sectors} parcels): ${m.gap.toFixed(1)} px of lawn between sprite and road`).toBeGreaterThanOrEqual(8);
            }
        }
    });
});
