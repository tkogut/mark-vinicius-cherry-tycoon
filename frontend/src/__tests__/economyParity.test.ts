// QUAL-05 — TS <-> Motoko economic-formula parity.
//
// WHY THIS EXISTS
// `frontend/src/lib/gameLogic.ts` re-implements the yield maths that
// `backend/game_logic.mo` owns, and `frontend/src/config/gameBalanceConstants.ts`
// asks the reader to "Keep in sync with ... backend/game_logic.mo". Until this
// file, that sync was guaranteed by a comment and nothing else. The backend is
// authoritative — it decides the cherries and therefore the cash the player
// actually receives — so any divergence means the UI lies to the player.
//
// HOW IT WORKS (and what it does NOT prove)
// `motokoReferenceYield()` below is a deliberate line-by-line transcription of
// `GameLogic.calculateYieldPotential`, with the Motoko quoted inline so a
// reviewer can diff the two by eye. The suite then asserts that the app's
// mirror reproduces the reference across PARITY_CASES.
//
// This catches drift on the FRONTEND side immediately. It does NOT
// automatically detect a change made on the MOTOKO side — the transcription is
// a hand-maintained copy. Closing that loop needs a live oracle, which needs a
// `debugCalculateYield` query on the canister: `calculateYieldPotential` is
// currently internal (only called from main.mo's harvest path), so there is no
// method to generate a fixture from. Tracked as QUAL-05b; deliberately not
// added here, because widening the canister's public interface is a backend
// change outside this step's scope.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CherryParcel, Infrastructure, Season } from '@/declarations/backend.did';
import {
    calculateYieldBreakdown,
    getInfraModifier,
    getMaintenanceCost,
    getMaintenanceCap,
    degradeMaintenance,
    getRepairCost,
    getUpkeepDrift,
    getClubSharePrice,
    getSeasonSaleMultiplier,
    calculateWholesalePrice,
    calculateQualityScore,
    calculateAverageQualityScore,
    getFertilizerTypeModifier,
    FERTILIZER_TYPES,
    FERTILIZER_COSTS,
    getFertilizerCost,
    isSyntheticFertilizer,
    consumesOrganicTreatment,
    treeCohortAge,
    matureEquivalentTrees,
    treeDensityFactor,
    TREE_REFERENCE_DENSITY,
    TREE_PLANTING_COST,
    TREE_MAX_DENSITY,
    TREE_ABOVE_REFERENCE_DIVISOR,
    organicSaleKg,
    organicConversionSeasonNumber,
    ORGANIC_CONVERSION_SEASONS,
    entropyForSeason,
    marketAISupplyKg,
    marketBaselineKg,
    marketDemandKg,
    marketScaleFor,
    marketMultiplierFor,
    integratedMarketMultiplier,
    calculateRetailPrice,
    AI_SEEDS,
    AI_CAPACITY_KG,
    PRICE_FLOOR_MULT,
    PRICE_CEILING_MULT,
    MARKET_K_MIN,
    MARKET_K_INIT,
    DEMAND_UNITS,
    getFertilizerBlock,
    FERTILIZER_BLOCK_ORGANIC,
    FERTILIZER_BLOCK_SEASON,
    LEAGUE_LABELS,
    getHandlingQuality,
    getSpoilageBaseRate,
    getSpoilagePercent,
    applySpoilage,
} from '@/lib/gameLogic';
import { PARITY_CASES, makeParcel, makeInfra, BONUS_COUNTIES, CONTROL_COUNTY, ALL_SOIL_TYPES } from '@/test-utils/economyVectors';

const REPO_ROOT = resolve(__dirname, '../../..');

// ============================================================================
// REFERENCE IMPLEMENTATION — transcription of backend/game_logic.mo
// ============================================================================

/**
 * Motoko:
 *   case (#SandyClay) { 1.0 }; case (#Clay) { 0.9 };
 *   case (#Sandy) { 0.85 };    case (#Waterlogged) { 0.6 };
 */
function refSoilModifier(soilType: CherryParcel['soilType']): number {
    if ('SandyClay' in soilType) return 1.0;
    if ('Clay' in soilType) return 0.9;
    if ('Sandy' in soilType) return 0.85;
    if ('Waterlogged' in soilType) return 0.6;
    throw new Error('unhandled soil type in reference impl');
}

/**
 * Motoko:
 *   if (pH >= 6.0 and pH <= 7.0) { 1.0 }
 *   else if (pH >= 5.5 and pH < 6.0) { 0.9 }
 *   else if (pH > 7.0 and pH <= 7.5) { 0.9 }
 *   else { 0.7 }
 */
function refPhModifier(pH: number): number {
    if (pH >= 6.0 && pH <= 7.0) return 1.0;
    if (pH >= 5.5 && pH < 6.0) return 0.9;
    if (pH > 7.0 && pH <= 7.5) return 0.9;
    return 0.7;
}

/**
 * Motoko `getTreeAgeModifier` returns `?Float` — `null` means the trees are
 * dead (>40) and `calculateYieldPotential` then returns `null` for the whole
 * parcel. `null` here models that.
 */
function refTreeAgeModifier(treeAge: bigint): number | null {
    const age = Number(treeAge);
    if (age === 0) return 0.0;
    if (age === 1) return 0.33;
    if (age === 2) return 0.66;
    if (age >= 3 && age <= 40) return 1.0;
    if (age > 40) return null; // dead
    return 1.0;
}

/**
 * Motoko `getInfrastructureModifier`. NOTE the deliberate asymmetry: every
 * term is ADDITIVE (`modifier += ...`) except #GoldenHarvester, which is
 * MULTIPLICATIVE (`modifier *= 1.05^level`), folded in array iteration order.
 * Mixing `+=` and `*=` in one fold makes the result depend on the order of the
 * infrastructure array — see the order-sensitivity test at the bottom.
 */
function refInfraModifier(infrastructure: Infrastructure[]): number {
    // ECON-PARITY-01: additive terms onto 1.0, then the GoldenHarvester multiplier last.
    let additive = 1.0;
    let multiplier = 1.0;
    for (const infra of infrastructure) {
        const type = Object.keys(infra.infraType)[0];
        const level = Number(infra.level);
        switch (type) {
            case 'GoldenHarvester': {
                let multi = 1.0;
                for (let i = 1; i <= level; i++) multi *= 1.05;
                multiplier *= multi;
                break;
            }
            case 'Tractor': additive += 0.05 * level; break;
            case 'Shaker': additive += 0.08 * level; break;
            case 'Sprayer': additive += 0.03 * level; break;
            case 'ColdStorage': additive += 0.02 * level; break;
            default: break; // Motoko: case (_) { /* no yield effect */ }
        }
    }
    return additive * multiplier;
}

/** Motoko: `if (waterLevel < 0.3) 0.7 else if (waterLevel > 0.8) 0.85 else 1.0`. */
function refWaterModifier(waterLevel: number): number {
    if (waterLevel < 0.3) return 0.7;
    if (waterLevel > 0.8) return 0.85;
    return 1.0;
}

/** Motoko: `if (parcel.isOrganic) { 0.8 } else { 1.0 }`. */
function refOrganicModifier(isOrganic: boolean): number {
    return isOrganic ? 0.8 : 1.0;
}

/**
 * Motoko (Phase 5.1 "Opole DNA", GDD §3.1):
 *   case ("Głubczyce") { 1.10 }; case ("Opole") { 1.08 };
 *   case ("Namysłów") { 1.05 };  case (_) { 1.0 };
 */
function refCountyModifier(county: string): number {
    switch (county) {
        case 'Głubczyce': return 1.10;
        case 'Opole': return 1.08;
        case 'Namysłów': return 1.05;
        default: return 1.0;
    }
}

/**
 * Transcription of `calculateYieldFromTrees` (plan 004 PR1; the old parcel-age
 * `calculateYieldPotential` stays in Motoko for Track B), returning kg, or null
 * when no tree bears (all too young, or dead). Multiplication ORDER is preserved
 * exactly as Motoko writes it, because f64 multiplication is not associative:
 *
 *   let totalYield = baseYield * soilMod * phMod * fertilityMod * infraMod
 *                    * waterMod * organicMod * densityMod * countyMod
 *                    * fertilizerTypeMod;
 *   let yieldPerHa = totalYield * parcel.size;
 *   ?Int.abs(Float.toInt(yieldPerHa * 1000.0))
 *
 * `densityMod` = D(mature-equivalent trees / size): 1.0 at 100 trees/ha, 1.5 at
 * 400/ha. `fertilizerTypeMod` is omitted (implicitly 1.0), pinned separately by
 * the ECON-01 block further down.
 */
export function motokoReferenceYield(
    parcel: CherryParcel,
    infrastructure: Infrastructure[],
    cohorts: Array<[number, number]> = [],
    seasonNumber = 0,
): number | null {
    const cohortTrees = cohorts.reduce((s, [, c]) => s + c, 0);
    const legacy = Math.max(0, Number(parcel.plantedTrees) - cohortTrees);
    const meq = legacy * (refTreeAgeModifier(parcel.treeAge) ?? 0) +
        cohorts.reduce((s, [y, c]) => s + c * (refTreeAgeModifier(BigInt(Math.max(0, Math.floor(seasonNumber / 4) - y))) ?? 0), 0);
    if (meq <= 0 || parcel.size <= 0) return null; // Motoko: `return null`
    const d = meq / parcel.size;
    const densityMod = d <= 100 ? d / 100 : 1.0 + (Math.min(d, 400) - 100) / 600;

    const baseYield = 25.0; // tons/ha, hardcoded in game_logic.mo
    const soilMod = refSoilModifier(parcel.soilType);
    const phMod = refPhModifier(parcel.pH);
    const fertilityMod = parcel.fertility;
    const infraMod = refInfraModifier(infrastructure);
    const waterMod = refWaterModifier(parcel.waterLevel);
    const organicMod = refOrganicModifier(parcel.isOrganic);
    const countyMod = refCountyModifier(parcel.region.county);

    const totalYield =
        baseYield * soilMod * phMod * fertilityMod * infraMod * waterMod * organicMod * densityMod * countyMod;
    const yieldPerHa = totalYield * parcel.size;

    // Float.toInt truncates toward zero; Int.abs then makes it a Nat.
    return Math.abs(Math.trunc(yieldPerHa * 1000.0));
}

// ============================================================================
// PARITY ASSERTIONS
// ============================================================================

describe('economy parity: gameLogic.ts mirrors backend/game_logic.mo', () => {
    it.each(PARITY_CASES.map((c) => [c.name, c] as const))(
        'yields the backend number for: %s',
        (_name, testCase) => {
            const expected = motokoReferenceYield(testCase.parcel, testCase.infrastructure);
            const actual = calculateYieldBreakdown(testCase.parcel, testCase.infrastructure);

            if (expected === null) {
                // Dead trees (age > 40): the backend harvests nothing at all.
                expect(actual.parcelYield).toBe(0);
                return;
            }

            // The backend hands out whole kilograms; compare on that basis.
            expect(Math.abs(Math.trunc(actual.parcelYield))).toBe(expected);
        }
    );

    it('covers every yield-affecting branch', () => {
        // Guards against someone quietly shrinking the vector until it passes.
        expect(PARITY_CASES.length).toBeGreaterThanOrEqual(40);
    });
});

describe('economy parity: infrastructure modifier term-by-term', () => {
    const cases: Array<[string, Infrastructure[], number]> = [
        ['empty', [], 1.0],
        ['Tractor L1 (+0.05)', [makeInfra({ Tractor: null }, 1)], 1.05],
        ['Shaker L2 (+0.16)', [makeInfra({ Shaker: null }, 2)], 1.16],
        ['Sprayer L3 (+0.09)', [makeInfra({ Sprayer: null }, 3)], 1.09],
        ['ColdStorage L5 (+0.10)', [makeInfra({ ColdStorage: null }, 5)], 1.10],
        ['Warehouse L5 (no yield effect)', [makeInfra({ Warehouse: null }, 5)], 1.0],
        ['GoldenHarvester L2 (x1.05^2)', [makeInfra({ GoldenHarvester: null }, 2)], 1.05 * 1.05],
    ];

    it.each(cases)('%s', (_name, infra, expected) => {
        expect(getInfraModifier(infra)).toBeCloseTo(expected, 10);
        // ...and the app mirror must agree with the transcription, not just
        // with a hand-written number.
        expect(getInfraModifier(infra)).toBeCloseTo(refInfraModifier(infra), 10);
    });
});

// ============================================================================
// MAINT-01 — infrastructure upkeep, wear and repair
// ============================================================================

/** Transcription of game_logic.mo getInfrastructureCost. */
const REF_BASE_COST: Record<string, number> = {
    SocialFacilities: 15_000,
    Warehouse: 25_000,
    ColdStorage: 40_000,
    Tractor: 30_000,
    GoldenHarvester: 0,
    Shaker: 60_000,
    Sprayer: 12_000,
    ProcessingFacility: 100_000,
    Pruner: 18_000,
};

/** Transcription of game_logic.mo getMaintenancePercentage. */
function refMaintenancePercentage(key: string): number {
    switch (key) {
        case 'GoldenHarvester':
        case 'Tractor':
        case 'Shaker':
        case 'Sprayer':
        case 'Pruner':
            return 2;
        default:
            return 1;
    }
}

/** Motoko: `(basePrice * percentage) / 100` — Nat division truncates. */
function refMaintenanceCost(key: string): number {
    return Math.floor((REF_BASE_COST[key] ?? 0) * refMaintenancePercentage(key) / 100);
}

/**
 * Motoko `degradeMaintenance`:
 *   let spec = getMaintenanceCost(infra.infraType);
 *   let cap = spec * 2;
 *   let step = if (spec / 10 == 0) { 1 } else { spec / 10 };
 *   let next = infra.maintenanceCost + step;
 *   if (next > cap) { cap } else { next }
 */
function refDegrade(key: string, current: number): number {
    const spec = refMaintenanceCost(key);
    const cap = spec * 2;
    const step = Math.floor(spec / 10) === 0 ? 1 : Math.floor(spec / 10);
    const next = current + step;
    return next > cap ? cap : next;
}

const INFRA_KEYS = Object.keys(REF_BASE_COST);

describe('economy parity: infrastructure upkeep (MAINT-01)', () => {
    it.each(INFRA_KEYS)('spec upkeep for %s matches the backend', (key) => {
        expect(getMaintenanceCost(key)).toBe(refMaintenanceCost(key));
    });

    it('machinery pays 2% and buildings 1% of purchase price', () => {
        expect(getMaintenanceCost('Tractor')).toBe(600);   // 30_000 * 2%
        expect(getMaintenanceCost('Shaker')).toBe(1_200);  // 60_000 * 2%
        expect(getMaintenanceCost('Sprayer')).toBe(240);   // 12_000 * 2%
        expect(getMaintenanceCost('Warehouse')).toBe(250); // 25_000 * 1%
        expect(getMaintenanceCost('ColdStorage')).toBe(400);
        expect(getMaintenanceCost('ProcessingFacility')).toBe(1_000);
    });

    it('upkeep is capped at twice spec', () => {
        for (const key of INFRA_KEYS) {
            expect(getMaintenanceCap(key)).toBe(refMaintenanceCost(key) * 2);
        }
    });
});

describe('economy parity: wear accumulation (MAINT-01)', () => {
    it.each(INFRA_KEYS)('%s wears identically to the backend over 40 seasons', (key) => {
        let mine = refMaintenanceCost(key);
        let theirs = mine;
        for (let season = 0; season < 40; season++) {
            mine = degradeMaintenance(key, mine);
            theirs = refDegrade(key, theirs);
            expect(mine).toBe(theirs);
        }
    });

    it('wear is monotonic and clamps at the cap — verified where a replica run could not reach', () => {
        // The live-replica check during development confirmed the first three
        // steps for a Sprayer (240 -> 264 -> 288 -> 312). Reaching the 480 cap
        // would have taken ~10 more season transitions and risked the
        // InsufficientFunds guard, so the ceiling is pinned here instead.
        let cost = getMaintenanceCost('Sprayer');
        expect(cost).toBe(240);

        const seen: number[] = [];
        for (let i = 0; i < 30; i++) {
            const next = degradeMaintenance('Sprayer', cost);
            expect(next).toBeGreaterThanOrEqual(cost); // monotonic
            cost = next;
            seen.push(cost);
        }
        expect(seen.slice(0, 3)).toEqual([264, 288, 312]); // matches the replica run
        expect(cost).toBe(480);                            // 2x spec, and no further
        expect(degradeMaintenance('Sprayer', 480)).toBe(480);
    });

    it('even zero-cost infrastructure still drifts (step floors at 1)', () => {
        // GoldenHarvester's purchase price is 0 in the table (its cost is handled
        // separately), so spec upkeep is 0 and `spec / 10` truncates to 0. The
        // backend floors the step at 1 — but the cap is also 0, so it stays 0.
        expect(getMaintenanceCost('GoldenHarvester')).toBe(0);
        expect(degradeMaintenance('GoldenHarvester', 0)).toBe(refDegrade('GoldenHarvester', 0));
    });
});

/**
 * Motoko `getRepairCost` after MAINT-02:
 *   for (infra in infrastructure.vals()) {
 *     let excess = getMaintenanceExcess(infra);
 *     if (excess > 0) {
 *       let half = excess / 2;
 *       total += (if (half == 0) { 1 } else { half });
 *     };
 *   };
 *   total
 */
function refRepairCost(assets: Array<{ key: string; maintenanceCost: number }>): number {
    let total = 0;
    for (const a of assets) {
        const excess = Math.max(0, a.maintenanceCost - refMaintenanceCost(a.key));
        if (excess > 0) {
            const half = Math.floor(excess / 2);
            total += half === 0 ? 1 : half;
        }
    }
    return total;
}

const worn = (key: string, level: number, maintenanceCost: number) => {
    const infra = makeInfra({ [key]: null } as never, level);
    infra.maintenanceCost = BigInt(maintenanceCost);
    return infra;
};

describe('economy parity: repair cost (MAINT-02)', () => {
    it('charges half the accumulated wear, not a flat per-level fee', () => {
        // Sprayer spec 240. One season of wear -> 264, excess 24, repair 12.
        expect(getRepairCost([worn('Sprayer', 1, 264)])).toBe(12);
        // At the 480 cap: excess 240, repair 120.
        expect(getRepairCost([worn('Sprayer', 1, 480)])).toBe(120);
    });

    it('is independent of level — level was never what a repair was worth', () => {
        // The pre-MAINT-02 formula was `level * 500`, so these three differed by
        // 3x for identical wear. Wear lives on maintenanceCost, not on level.
        for (const level of [1, 2, 3]) {
            expect(getRepairCost([worn('Sprayer', level, 480)])).toBe(120);
        }
    });

    it('sums only the assets that have actually worn', () => {
        const fleet = [
            worn('Sprayer', 1, 480),                                    // excess 240 -> 120
            worn('Warehouse', 3, getMaintenanceCost('Warehouse')),      // at spec   -> 0
            worn('Shaker', 1, 1_800),                                   // excess 600 -> 300
        ];
        expect(getRepairCost(fleet)).toBe(420);
        expect(getRepairCost(fleet)).toBe(refRepairCost([
            { key: 'Sprayer', maintenanceCost: 480 },
            { key: 'Warehouse', maintenanceCost: getMaintenanceCost('Warehouse') },
            { key: 'Shaker', maintenanceCost: 1_800 },
        ]));
    });

    it('costs nothing when there is nothing to service', () => {
        // No longer a 500 "minimum inspection" charge — that fee for a no-op was
        // half of why the mechanic was dead (MAINT-02).
        expect(getRepairCost([])).toBe(0);
        expect(getRepairCost([worn('Tractor', 1, getMaintenanceCost('Tractor'))])).toBe(0);
    });

    it('does not charge to remove a below-spec legacy discount', () => {
        // The pre-MAINT-01 code wrote `level * 100`, leaving assets BELOW spec
        // (Shaker L1: 100 against a 1200 spec). Excess saturates at 0, so those
        // are skipped rather than "repaired" upward at the player's expense.
        expect(getRepairCost([worn('Shaker', 1, 100)])).toBe(0);
    });

    it('floors at 1 per asset so a 1 PLN drift is not free to fix', () => {
        expect(getRepairCost([worn('SocialFacilities', 1, getMaintenanceCost('SocialFacilities') + 1)])).toBe(1);
    });

    it.each(INFRA_KEYS)('%s matches the backend transcription across its whole wear range', (key) => {
        const spec = refMaintenanceCost(key);
        for (let cost = spec; cost <= spec * 2; cost += Math.max(1, Math.floor(spec / 10))) {
            expect(getRepairCost([worn(key, 1, cost)])).toBe(
                refRepairCost([{ key, maintenanceCost: cost }])
            );
        }
    });
});

describe('economy parity: the MAINT-02 payback property holds for every asset type', () => {
    // The defect MAINT-02 recorded: a flat 500 repair could never pay back for a
    // cheap asset, because what a repair is worth is bounded by the spec value.
    // A phase cycle is one year (4 season transitions, wear +10% of spec each),
    // `Maintenance` comes round once per year, and `maintenanceCost` is annual —
    // so servicing every year is worth at most ~0.8x spec/year versus never
    // servicing. Pricing the repair at half the wear makes that ratio identical
    // for every type, which is the property to hold onto.
    it.each(INFRA_KEYS.filter((k) => refMaintenanceCost(k) > 0))(
        '%s: a service always costs less than a year of the wear it removes',
        (key) => {
            const spec = refMaintenanceCost(key);
            const step = Math.max(1, Math.floor(spec / 10));
            for (let cost = spec + step; cost <= spec * 2; cost += step) {
                const excess = cost - spec;              // extra PLN/year while it stands
                const repair = getRepairCost([worn(key, 1, cost)]);
                expect(repair).toBeLessThan(excess);
            }
        }
    );

    it('records the types the old flat 500 fee made unrepairable', () => {
        // Regression guard on the reasoning, not on getRepairCost: if the spec
        // table changes, this list should be re-derived rather than trusted.
        const deadUnderFlatFee = INFRA_KEYS.filter((k) => {
            const spec = refMaintenanceCost(k);
            return spec > 0 && spec * 0.8 < 500;
        });
        expect(deadUnderFlatFee.sort()).toEqual([
            'ColdStorage',    // 400 -> worth 320/yr
            'Pruner',         // 360 -> worth 288/yr
            'SocialFacilities', // 150 -> worth 120/yr
            'Sprayer',        // 240 -> worth 192/yr
            'Tractor',        // 600 -> worth 480/yr — marginal, but still negative
            'Warehouse',      // 250 -> worth 200/yr
        ]);
        // Only Shaker (1200 -> 960/yr) and ProcessingFacility (1000 -> 800/yr)
        // were ever worth servicing under the flat fee: 2 of 8 priced types.
        expect(deadUnderFlatFee).toHaveLength(6);
    });
});

describe('economy parity: upkeep drift drives the repair decision', () => {
    it('reports zero excess for freshly-bought infrastructure', () => {
        const drift = getUpkeepDrift([worn('Sprayer', 1, getMaintenanceCost('Sprayer'))]);
        expect(drift.excess).toBe(0);
        expect(drift.repairCost).toBe(0);
        expect(drift.worthRepairing).toBe(false);
    });

    it('is worth repairing after a single season of wear, on a cheap asset', () => {
        // The MAINT-02 change, stated as a behaviour: Sprayer spec 240, one step
        // of wear -> 264. Under the flat 500 fee this read "not yet worth it" and
        // never stopped reading that, even at the cap. Now: excess 24, repair 12.
        const drift = getUpkeepDrift([worn('Sprayer', 1, 264)]);
        expect(drift.excess).toBe(24);
        expect(drift.repairCost).toBe(12);
        expect(drift.worthRepairing).toBe(true);
    });

    it('is worth repairing on an expensive asset at the cap', () => {
        const drift = getUpkeepDrift([worn('Shaker', 1, 2_400)]);
        expect(drift.spec).toBe(1_200);
        expect(drift.excess).toBe(1_200);
        expect(drift.repairCost).toBe(600);
        expect(drift.worthRepairing).toBe(true);
    });

    it('sums current and spec across a mixed fleet', () => {
        const drift = getUpkeepDrift([
            worn('Sprayer', 1, 480),      // spec 240
            worn('Warehouse', 3, 250),    // spec 250, at spec
        ]);
        expect(drift.spec).toBe(490);
        expect(drift.current).toBe(730);
        expect(drift.excess).toBe(240);
        expect(drift.repairCost).toBe(120);
    });
});

// ============================================================================
// SPORTS-02 — club share pricing
// ============================================================================

/**
 * Motoko `SportsLogic.getSharePrice`:
 *   let price = (marketValue * percent) / 100;
 *   if (price == 0 and percent > 0) { percent } else { price }
 */
function refSharePrice(marketValue: number, percent: number): number {
    const price = Math.floor((marketValue * percent) / 100);
    return price === 0 && percent > 0 ? percent : price;
}

/** The authored catalogue's valuations, transcribed from backend/sports_logic.mo. */
const CLUB_VALUES: Record<string, number> = {
    KS_GLUBCZYCE: 420_000,
    LZS_NAMYSLOW: 340_000,
    OKS_OPOLE: 380_000,
    GKS_PRUDNIK: 240_000,
    LZS_KIETRZ: 180_000,
    LZS_BRANICE: 145_000,
    LZS_LUBRZA: 120_000,
    LZS_STRZELECZKI: 132_000,
};

describe('economy parity: club share price (SPORTS-02)', () => {
    it('matches the values observed on a live replica', () => {
        // From the verification run: 5% of LZS_LUBRZA charged exactly 6000 and
        // a further 25% charged 30000, cash 50_000 -> 44_000 -> 14_000.
        expect(getClubSharePrice(120_000, 5)).toBe(6_000);
        expect(getClubSharePrice(120_000, 25)).toBe(30_000);
        // And the rejected case: 50% of KS_GLUBCZYCE quoted 210_000.
        expect(getClubSharePrice(420_000, 50)).toBe(210_000);
        // 3% of LZS_BRANICE charged 4350 for the rival identity.
        expect(getClubSharePrice(145_000, 3)).toBe(4_350);
    });

    it.each(Object.entries(CLUB_VALUES))(
        '%s is priced identically to the backend at every stake size',
        (_club, value) => {
            for (let percent = 0; percent <= 100; percent++) {
                expect(getClubSharePrice(value, percent)).toBe(refSharePrice(value, percent));
            }
        }
    );

    it('a full takeover costs exactly the club value', () => {
        for (const value of Object.values(CLUB_VALUES)) {
            expect(getClubSharePrice(value, 100)).toBe(value);
        }
    });

    it('is free only for a zero stake', () => {
        expect(getClubSharePrice(120_000, 0)).toBe(0);
        for (let percent = 1; percent <= 100; percent++) {
            expect(getClubSharePrice(120_000, percent)).toBeGreaterThan(0);
        }
    });

    it('never lets integer truncation make a stake free', () => {
        // A club valued below 100 PLN would otherwise price every small stake
        // at 0. No catalogue entry is that cheap today, but the floor is part of
        // the backend formula and must be mirrored, not assumed unreachable.
        expect(getClubSharePrice(50, 1)).toBe(1);
        expect(getClubSharePrice(0, 7)).toBe(7);
        expect(getClubSharePrice(199, 1)).toBe(1);
    });

    it('is monotonic in stake size', () => {
        for (const value of Object.values(CLUB_VALUES)) {
            let previous = 0;
            for (let percent = 1; percent <= 100; percent++) {
                const price = getClubSharePrice(value, percent);
                expect(price).toBeGreaterThanOrEqual(previous);
                previous = price;
            }
        }
    });

    it('labels both leagues with their real Polish names', () => {
        // types.mo spells these #Liga3/#Liga4, which in the real pyramid means
        // III/IV liga — four tiers above what the GDD models. Renaming the
        // variant is a Candid change (SPORTS-04); until then the UI must not
        // repeat the wrong name to the player.
        expect(LEAGUE_LABELS.Liga3).toBe('Klasa Okręgowa');
        expect(LEAGUE_LABELS.Liga4).toBe('Klasa A');
    });
});

describe('economy parity: backend behaviours the mirror must reproduce', () => {
    // ECON-PARITY-01 (fixed 2026-10-16): Motoko used to fold `+=` (Tractor et al.)
    // and `*=` (GoldenHarvester) in array order, so the same equipment gave 1.2525
    // or 1.2679 depending on purchase order. The additive terms are now summed
    // first and the Golden Harvester multiplies the sum last.
    it('is independent of infrastructure array order', () => {
        const gh = makeInfra({ GoldenHarvester: null }, 2);
        const tractor = makeInfra({ Tractor: null }, 3);

        const ghFirst = getInfraModifier([gh, tractor]);
        const tractorFirst = getInfraModifier([tractor, gh]);

        expect(ghFirst).toBeCloseTo(tractorFirst, 12);
        expect(ghFirst).toBeCloseTo((1.0 + 0.15) * 1.05 * 1.05, 12); // = 1.267875
        expect(ghFirst).toBeCloseTo(refInfraModifier([gh, tractor]), 12);
        expect(tractorFirst).toBeCloseTo(refInfraModifier([tractor, gh]), 12);
    });

    it('gives every permutation of a mixed fleet the same modifier', () => {
        const fleet = [
            makeInfra({ GoldenHarvester: null }, 3),
            makeInfra({ Tractor: null }, 2),
            makeInfra({ Shaker: null }, 1),
            makeInfra({ Sprayer: null }, 4),
            makeInfra({ ColdStorage: null }, 2),
            makeInfra({ Warehouse: null }, 5),
        ];
        const permutations = (xs: Infrastructure[]): Infrastructure[][] =>
            xs.length <= 1 ? [xs] : xs.flatMap((x, i) =>
                permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map(rest => [x, ...rest]));
        const expected = (1.0 + 0.10 + 0.08 + 0.12 + 0.04) * 1.05 ** 3;
        for (const perm of permutations(fleet)) {
            expect(getInfraModifier(perm)).toBeCloseTo(expected, 12);
        }
    });

    it('treats trees older than 40 as dead (zero yield), like the backend', () => {
        const dead = makeParcel({ treeAge: 41n });
        expect(motokoReferenceYield(dead, [])).toBeNull();
        expect(calculateYieldBreakdown(dead, []).parcelYield).toBe(0);
    });

    it('applies the county bonus only to the three named counties', () => {
        const base = calculateYieldBreakdown(makeParcel({ county: 'Nyski' }), []).parcelYield;
        const glubczyce = calculateYieldBreakdown(makeParcel({ county: 'Głubczyce' }), []).parcelYield;
        const opole = calculateYieldBreakdown(makeParcel({ county: 'Opole' }), []).parcelYield;
        const namyslow = calculateYieldBreakdown(makeParcel({ county: 'Namysłów' }), []).parcelYield;

        expect(glubczyce / base).toBeCloseTo(1.10, 9);
        expect(opole / base).toBeCloseTo(1.08, 9);
        expect(namyslow / base).toBeCloseTo(1.05, 9);
    });
});

// ============================================================================
// ECON-02 — season sale price multiplier (D-03)
// ============================================================================

/**
 * Transcription of game_logic.mo `getSeasonSaleMultiplier`:
 *
 *   public func getSeasonSaleMultiplier(season: Types.Season) : Float {
 *     switch (season) {
 *       case (#Spring) { 0.9 };
 *       case (#Summer) { 1.15 };
 *       case (#Autumn) { 1.0 };
 *       case (#Winter) { 0.75 };
 *     }
 *   };
 */
function refSeasonSaleMultiplier(season: Season): number {
    if ('Spring' in season) return 0.9;
    if ('Summer' in season) return 1.15;
    if ('Autumn' in season) return 1.0;
    if ('Winter' in season) return 0.75;
    throw new Error('unreachable season variant');
}

/**
 * Transcription of game_logic.mo `calculateRetailPrice`, with the ECON-02
 * trailing `seasonMultiplier` parameter:
 *
 *   let finalPrice = Float.fromInt(basePrice) * marketSize * qualityBonus
 *     * organicPremium * saturationMultiplier * seasonMultiplier;
 */
function refRetailPrice(
    basePrice: number,
    marketSize: number,
    quality: number,
    organicShare: number,
    saturationMultiplier: number,
    seasonMultiplier: number,
): number {
    const qualityBonus = 1.0 + (quality / 100.0 * 0.3);
    const organicPremium = 1.0 + 0.4 * organicShare;
    return basePrice * marketSize * qualityBonus * organicPremium * saturationMultiplier * seasonMultiplier;
}

const REF_SEASONS: Record<string, Season> = {
    Spring: { Spring: null },
    Summer: { Summer: null },
    Autumn: { Autumn: null },
    Winter: { Winter: null },
};

/**
 * Transcription of game_logic.mo `calculateWholesalePrice`, with the ECON-02
 * trailing `seasonMultiplier` parameter and the UX-05 trailing
 * `hasProcessingFacility` parameter:
 *
 *   let processingBonus = if (hasProcessingFacility) { 1.15 } else { 1.0 };
 *   let finalPrice = Float.fromInt(basePrice) * wholesaleMultiplier * volumeBonus
 *     * qualityBonus * saturationMultiplier * seasonMultiplier * processingBonus;
 *
 * The pre-existing volume-bonus thresholds (quantity > 10_000 / > 5_000) are
 * reproduced unchanged -- no plan has added a threshold.
 */
function refWholesalePrice(
    basePrice: number,
    quantity: number,
    quality: number,
    saturationMultiplier: number,
    seasonMultiplier: number,
    hasProcessingFacility: boolean,
): number {
    const wholesaleMultiplier = 0.7;
    const volumeBonus = quantity > 10000 ? 1.05 : quantity > 5000 ? 1.02 : 1.0;
    const qualityBonus = 1.0 + (quality / 100.0 * 0.1);
    const processingBonus = hasProcessingFacility ? 1.15 : 1.0;
    return basePrice * wholesaleMultiplier * volumeBonus * qualityBonus * saturationMultiplier * seasonMultiplier * processingBonus;
}

describe('economy parity: season sale price (ECON-02)', () => {
    it.each([
        ['Spring', REF_SEASONS.Spring, 0.9],
        ['Summer', REF_SEASONS.Summer, 1.15],
        ['Autumn', REF_SEASONS.Autumn, 1.0],
        ['Winter', REF_SEASONS.Winter, 0.75],
    ] as const)('%s multiplier matches D-03 and the Motoko transcription', (_name, season, expected) => {
        expect(getSeasonSaleMultiplier(season)).toBeCloseTo(expected, 10);
        expect(getSeasonSaleMultiplier(season)).toBeCloseTo(refSeasonSaleMultiplier(season), 10);
    });

    it('Summer retail price is exactly 1.15x the Autumn price, all else equal', () => {
        const autumnPrice = refRetailPrice(100, 0.8, 60, 0, 1.0, getSeasonSaleMultiplier(REF_SEASONS.Autumn));
        const summerPrice = refRetailPrice(100, 0.8, 60, 0, 1.0, getSeasonSaleMultiplier(REF_SEASONS.Summer));
        expect(summerPrice / autumnPrice).toBeCloseTo(1.15, 10);
    });

    it('Winter retail price is exactly 0.75x the Autumn price, all else equal', () => {
        const autumnPrice = refRetailPrice(100, 0.8, 60, 0, 1.0, getSeasonSaleMultiplier(REF_SEASONS.Autumn));
        const winterPrice = refRetailPrice(100, 0.8, 60, 0, 1.0, getSeasonSaleMultiplier(REF_SEASONS.Winter));
        expect(winterPrice / autumnPrice).toBeCloseTo(0.75, 10);
    });

    // Full matrix: 4 seasons x 2 sale types, mirror vs transcription vs literal.
    it.each([
        ['Spring', REF_SEASONS.Spring, 0.9],
        ['Summer', REF_SEASONS.Summer, 1.15],
        ['Autumn', REF_SEASONS.Autumn, 1.0],
        ['Winter', REF_SEASONS.Winter, 0.75],
    ] as const)('%s: retail price carries the season term through the product', (_name, season, mult) => {
        const seasonMult = getSeasonSaleMultiplier(season);
        expect(seasonMult).toBeCloseTo(mult, 10);
        const withSeason = refRetailPrice(100, 0.8, 60, 0, 1.0, seasonMult);
        const withoutSeason = refRetailPrice(100, 0.8, 60, 0, 1.0, 1.0);
        expect(withSeason / withoutSeason).toBeCloseTo(mult, 10);
    });

    it.each([
        ['Spring', REF_SEASONS.Spring, 0.9],
        ['Summer', REF_SEASONS.Summer, 1.15],
        ['Autumn', REF_SEASONS.Autumn, 1.0],
        ['Winter', REF_SEASONS.Winter, 0.75],
    ] as const)('%s: wholesale price carries the season term through the product', (_name, season, mult) => {
        const seasonMult = getSeasonSaleMultiplier(season);
        expect(seasonMult).toBeCloseTo(mult, 10);
        const withSeason = refWholesalePrice(15, 1000, 60, 1.0, seasonMult, false);
        const withoutSeason = refWholesalePrice(15, 1000, 60, 1.0, 1.0, false);
        expect(withSeason / withoutSeason).toBeCloseTo(mult, 10);
    });

    it('the pre-existing wholesale volume-bonus thresholds still fire at the same quantities, with and without a season multiplier', () => {
        // quantity > 10_000 -> 1.05x, quantity > 5_000 -> 1.02x, else 1.0x.
        // This plan adds no new threshold; the season term is one more
        // multiplicand alongside volumeBonus, never a replacement for it.
        const cases: Array<[string, number, number]> = [
            ['at the >10_000 boundary', 10_001, 1.05],
            ['just below the >10_000 boundary', 10_000, 1.02],
            ['at the >5_000 boundary', 5_001, 1.02],
            ['just below the >5_000 boundary', 5_000, 1.0],
        ];

        for (const [, quantity, expectedVolumeBonus] of cases) {
            for (const season of Object.values(REF_SEASONS)) {
                const seasonMult = getSeasonSaleMultiplier(season);
                const withSeason = refWholesalePrice(15, quantity, 60, 1.0, seasonMult, false);
                const neutral = refWholesalePrice(15, quantity, 60, 1.0, 1.0, false);
                // The ratio between a seasoned and unseasoned price at the same
                // quantity is exactly the season multiplier -- the volume bonus
                // that produced expectedVolumeBonus cancels out of the ratio,
                // proving the threshold fired identically in both cases.
                expect(withSeason / neutral).toBeCloseTo(seasonMult, 10);
                // Sanity: the volume bonus itself is unaffected by season.
                const bare = refWholesalePrice(15, quantity, 0, 1.0, 1.0, false) / (15 * 0.7);
                expect(bare).toBeCloseTo(expectedVolumeBonus, 10);
            }
        }
    });
});

describe('economy parity: processing facility wholesale bonus (UX-05)', () => {
    const SEASON_MULTS = Object.values(REF_SEASONS).map((s) => getSeasonSaleMultiplier(s));

    it('owning a ProcessingFacility pays exactly 1.15x, all else equal', () => {
        const without = refWholesalePrice(15, 1000, 60, 1.0, 1.0, false);
        const withIt = refWholesalePrice(15, 1000, 60, 1.0, 1.0, true);
        expect(withIt / without).toBeCloseTo(1.15, 10);
    });

    it.each([0.9, 1.15, 1.0, 0.75])('the 1.15 ratio is unchanged under a season multiplier of %s (the two terms compose)', (seasonMult) => {
        const without = refWholesalePrice(15, 1000, 60, 0.8, seasonMult, false);
        const withIt = refWholesalePrice(15, 1000, 60, 0.8, seasonMult, true);
        expect(withIt / without).toBeCloseTo(1.15, 10);
    });

    it('the volume-bonus thresholds still fire at the same quantities, with the bonus on and off', () => {
        const cases: Array<[number, number]> = [
            [10_001, 1.05],
            [10_000, 1.02],
            [5_001, 1.02],
            [5_000, 1.0],
        ];
        for (const [quantity, expectedVolumeBonus] of cases) {
            for (const flag of [false, true]) {
                const bare = refWholesalePrice(15, quantity, 0, 1.0, 1.0, flag) / (15 * 0.7 * (flag ? 1.15 : 1.0));
                expect(bare).toBeCloseTo(expectedVolumeBonus, 10);
            }
        }
    });

    it('without a ProcessingFacility the price is bit-for-bit the pre-change price', () => {
        // The pre-change formula, written out. x * 1.0 === x exactly in IEEE 754,
        // so the trailing processingBonus of 1.0 must not move a single bit.
        const preChange = (base: number, qty: number, quality: number, sat: number, season: number) =>
            base * 0.7 * (qty > 10000 ? 1.05 : qty > 5000 ? 1.02 : 1.0) * (1.0 + (quality / 100.0 * 0.1)) * sat * season;
        for (const qty of [1, 1000, 5_000, 5_001, 10_000, 10_001, 50_000]) {
            for (const seasonMult of SEASON_MULTS) {
                expect(refWholesalePrice(15, qty, 60, 0.8, seasonMult, false)).toBe(preChange(15, qty, 60, 0.8, seasonMult));
            }
        }
    });

    it('gameLogic.ts calculateWholesalePrice (what SellModal calls) equals the Motoko transcription over a grid', () => {
        let compared = 0;
        for (const qty of [1, 1000, 5_000, 5_001, 10_000, 10_001, 50_000]) {
            for (const quality of [0, 50, 60, 100]) {
                for (const sat of [0.5, 0.8, 1.0]) {
                    for (const seasonMult of SEASON_MULTS) {
                        for (const flag of [false, true]) {
                            expect(calculateWholesalePrice(15, qty, quality, sat, seasonMult, flag))
                                .toBeCloseTo(refWholesalePrice(15, qty, quality, sat, seasonMult, flag), 10);
                            compared++;
                        }
                    }
                }
            }
        }
        expect(compared).toBe(7 * 4 * 3 * 4 * 2);
    });
});

// ============================================================================
// ECON-13 -- the sale quality term (decision of 2026-11-20, taken by delegation)
// ============================================================================

/**
 * Independent transcription of game_logic.mo `calculateQualityScore`:
 *
 *   var score = 50.0;
 *   score += soil * 10; score += ph * 10; score += fertility * 10;
 *   if (waterLevel >= 0.4 and waterLevel <= 0.7) score += 10;
 *   Sprayer +5/lvl, ColdStorage +3/lvl, Shaker -2/lvl, Pruner +4/lvl;
 *   if (treeAge >= 7 and treeAge <= 15) score += 10;
 *   final = min(score, 100);  Int.abs(Float.toInt(final))
 *
 * `Float.toInt` truncates and `Int.abs` drops the sign, so a (rare) negative
 * score comes back positive; the transcription keeps that behaviour on purpose.
 */
function refQualityScore(parcel: CherryParcel, infra: Infrastructure[]): number {
    let score = 50.0;
    score += refSoilModifier(parcel.soilType) * 10.0;
    score += refPhModifier(parcel.pH) * 10.0;
    score += parcel.fertility * 10.0;
    if (parcel.waterLevel >= 0.4 && parcel.waterLevel <= 0.7) score += 10.0;
    for (const i of infra) {
        const lvl = Number(i.level);
        if ('Sprayer' in i.infraType) score += 5.0 * lvl;
        else if ('ColdStorage' in i.infraType) score += 3.0 * lvl;
        else if ('Shaker' in i.infraType) score -= 2.0 * lvl;
        else if ('Pruner' in i.infraType) score += 4.0 * lvl;
    }
    const age = Number(parcel.treeAge);
    if (age >= 7 && age <= 15) score += 10.0;
    const finalScore = score > 100.0 ? 100.0 : score;
    return Math.abs(Math.trunc(finalScore));
}

describe('economy parity: sale quality score (ECON-13)', () => {
    const INFRA_SETS: Array<[string, Infrastructure[]]> = [
        ['none', []],
        ['Sprayer 1', [makeInfra({ Sprayer: null }, 1)]],
        ['Sprayer 2 + ColdStorage 3', [makeInfra({ Sprayer: null }, 2), makeInfra({ ColdStorage: null }, 3)]],
        ['Shaker 4', [makeInfra({ Shaker: null }, 4)]],
        ['Pruner 2 + Shaker 3', [makeInfra({ Pruner: null }, 2), makeInfra({ Shaker: null }, 3)]],
        ['Warehouse 2 (no quality term)', [makeInfra({ Warehouse: null }, 2)]],
        ['Shaker 40 (drives the raw score negative)', [makeInfra({ Shaker: null }, 40)]],
    ];

    it('gameLogic.ts calculateQualityScore equals the Motoko transcription over a grid', () => {
        let compared = 0;
        for (const soilType of ALL_SOIL_TYPES) {
            for (const pH of [5.0, 5.5, 5.9, 6.0, 6.5, 7.0, 7.2, 7.5, 8.0]) {
                for (const fertility of [0, 0.5, 1.0]) {
                    for (const waterLevel of [0.3, 0.4, 0.55, 0.7, 0.8]) {
                        for (const treeAge of [0n, 6n, 7n, 10n, 15n, 16n]) {
                            for (const [, infra] of INFRA_SETS) {
                                const parcel = makeParcel({ soilType, pH, fertility, waterLevel, treeAge });
                                expect(calculateQualityScore(parcel, infra)).toBe(refQualityScore(parcel, infra));
                                compared++;
                            }
                        }
                    }
                }
            }
        }
        expect(compared).toBe(4 * 9 * 3 * 5 * 6 * 7);
    });

    it('the score is capped at 100 and is not a constant 60', () => {
        const best = makeParcel({ fertility: 1.0, treeAge: 10n });
        expect(calculateQualityScore(best, [makeInfra({ Sprayer: null }, 3)])).toBe(100);
        // The default fixture scores 50 + 10 + 10 + 10 + 10 + 10 = 100 before infrastructure; the
        // point of ECON-13 is that wholesale no longer pays as if every farm scored 60.
        expect(calculateQualityScore(makeParcel({ fertility: 0, treeAge: 0n, waterLevel: 0.1 }), [])).not.toBe(60);
    });

    it('a negative raw score comes back as a positive number (Int.abs of the truncation), as in the canister', () => {
        const parcel = makeParcel({ soilType: { Waterlogged: null }, pH: 5.0, fertility: 0, waterLevel: 0.1, treeAge: 0n });
        const raw = calculateQualityScore(parcel, [makeInfra({ Shaker: null }, 40)]);
        expect(raw).toBeGreaterThan(0);
        expect(raw).toBe(refQualityScore(parcel, [makeInfra({ Shaker: null }, 40)]));
    });

    it('the average is integer division of the summed scores, and 50 for a player with no parcels', () => {
        expect(calculateAverageQualityScore([], [])).toBe(50);
        const p1 = makeParcel({ fertility: 0.5 });
        const p2 = makeParcel({ fertility: 0.9, soilType: { Clay: null } });
        const expected = Math.floor((refQualityScore(p1, []) + refQualityScore(p2, [])) / 2);
        expect(calculateAverageQualityScore([p1, p2], [])).toBe(expected);
    });

    it('wholesale price moves with quality: x1.00 at 0, x1.06 at the old hardcoded 60, x1.10 at 100', () => {
        const at = (q: number) => refWholesalePrice(10, 1000, q, 1.0, 1.0, false);
        expect(at(60) / at(0)).toBeCloseTo(1.06, 10);
        expect(at(100) / at(60)).toBeCloseTo(1.10 / 1.06, 10);
    });
});

// ============================================================================
// ECON-01 — fertilizer type yield modifier (D-01, plan 03-06)
// ============================================================================

/**
 * Transcription of game_logic.mo `getFertilizerTypeModifier`:
 *
 *   public func getFertilizerTypeModifier(fertilizerType: Text) : Float {
 *     switch (fertilizerType) {
 *       case ("SyntheticIntensive") { 1.05 };
 *       case ("SyntheticStandard") { 1.0 };
 *       case ("OrganicCompatible") { 1.0 };
 *       case (_) { 1.0 };
 *     }
 *   };
 */
function refFertilizerTypeModifier(fertilizerType: string): number {
    switch (fertilizerType) {
        case 'SyntheticIntensive': return 1.05;
        case 'SyntheticStandard': return 1.0;
        case 'OrganicCompatible': return 1.0;
        default: return 1.0;
    }
}

describe('economy parity: fertilizer type (ECON-01)', () => {
    it.each([
        ['OrganicCompatible', 1.0],
        ['SyntheticStandard', 1.0],
        ['SyntheticIntensive', 1.05],
        ['junkFertilizerType', 1.0],
    ] as const)('%s modifier matches D-01 and the Motoko transcription', (type, expected) => {
        expect(getFertilizerTypeModifier(type)).toBeCloseTo(expected, 10);
        expect(getFertilizerTypeModifier(type)).toBeCloseTo(refFertilizerTypeModifier(type), 10);
    });

    it('a Synthetic-Intensive-fed parcel yields exactly 1.05x a structurally identical Synthetic-Standard-fed parcel', () => {
        const parcel = makeParcel();
        const standard = calculateYieldBreakdown(parcel, [], null, null, getFertilizerTypeModifier('SyntheticStandard'));
        const intensive = calculateYieldBreakdown(parcel, [], null, null, getFertilizerTypeModifier('SyntheticIntensive'));
        expect(intensive.parcelYield / standard.parcelYield).toBeCloseTo(1.05, 9);
    });

    // Regression guard (must_haves): a never-fertilized parcel's yield is
    // exactly what it was before this plan — fertilizerTypeMod defaults to
    // 1.0, so this plan changes no existing payout.
    it('an unfertilized parcel yields exactly its pre-plan value (fertilizerTypeMod defaults to 1.0)', () => {
        const parcel = makeParcel();
        const withDefault = calculateYieldBreakdown(parcel, []);
        const withExplicitNeutral = calculateYieldBreakdown(parcel, [], null, null, 1.0);
        expect(withDefault.parcelYield).toBe(withExplicitNeutral.parcelYield);
        expect(withDefault.parcelYield).toBeCloseTo(motokoReferenceYield(parcel, [])!, 6);
    });

    // Matrix: every fertilizer type crossed with every bonus county (+ the
    // control county) and both organic states, so the new term is proven to
    // COMPOSE with `countyMod` and `organicMod` rather than only to exist in
    // isolation. Ratio-based: dividing out the type-1.0 baseline for the same
    // county/organic combination isolates exactly the fertilizer term.
    describe('composes with county and organic modifiers', () => {
        const counties = [...BONUS_COUNTIES, CONTROL_COUNTY];
        const organicStates = [false, true];

        it.each(
            counties.flatMap((county) =>
                organicStates.map((isOrganic) => [county, isOrganic] as const)
            )
        )('county %s, organic=%s: SyntheticIntensive is exactly 1.05x SyntheticStandard', (county, isOrganic) => {
            const parcel = makeParcel({ county, isOrganic });
            const standard = calculateYieldBreakdown(
                parcel, [], null, null, getFertilizerTypeModifier('SyntheticStandard')
            );
            const intensive = calculateYieldBreakdown(
                parcel, [], null, null, getFertilizerTypeModifier('SyntheticIntensive')
            );
            expect(intensive.parcelYield / standard.parcelYield).toBeCloseTo(1.05, 9);
            // Sanity: OrganicCompatible is neutral, same as Standard, in every combination too.
            const organicCompatible = calculateYieldBreakdown(
                parcel, [], null, null, getFertilizerTypeModifier('OrganicCompatible')
            );
            expect(organicCompatible.parcelYield).toBeCloseTo(standard.parcelYield, 6);
        });
    });

    // Ratchet (plan 03-07 dependency): the exported wire strings are exactly
    // the three the Motoko guard accepts — reads `backend/main.mo` off disk
    // so a picker importing FERTILIZER_TYPES can never drift from the
    // backend's closed set silently.
    describe('wire-string agreement with the backend closed set (plan 03-07 dependency)', () => {
        it('every exported FERTILIZER_TYPES string appears in fertilizeParcel\'s guard in backend/main.mo', () => {
            const mainMo = readFileSync(resolve(REPO_ROOT, 'backend/main.mo'), 'utf8');
            // Isolate fertilizeParcel's body so a match elsewhere in the file
            // (e.g. a comment) can't produce a false pass.
            const fnStart = mainMo.indexOf('func fertilizeParcel(');
            expect(fnStart).toBeGreaterThan(-1);
            const guardWindow = mainMo.slice(fnStart, fnStart + 2000);

            for (const type of FERTILIZER_TYPES) {
                expect(guardWindow.includes(`"${type}"`)).toBe(true);
            }
            expect(FERTILIZER_TYPES.length).toBe(3);
        });
    });
});

describe('economy parity: winter spoilage reaches organic stock (ECON-12)', () => {
    // Transcription of the Autumn block in main.mo's season advance:
    //   baseRate = 15; ColdStorage -> 2; Warehouse (only while baseRate > 5) -> 8
    //   rate = StorageLogic.calculateSpoilage(baseRate, HiringLogic.getHandlingQuality(labor))
    //        = baseRate * 100 / quality            (Nat division)
    //   spoiledCherries = cherries * rate / 100
    //   spoiledOrganic  = organicCherries * rate / 100      <- ECON-12
    const rate = (infra: ReturnType<typeof makeInfra>[], labor: unknown) => getSpoilagePercent(infra, labor);
    const cold = makeInfra({ ColdStorage: null }, 1);
    const warehouse = makeInfra({ Warehouse: null }, 1);

    it('reproduces the documented storage x labour table', () => {
        expect(rate([], [])).toBe(21);                               // none, unhired (70)
        expect(rate([], [{ Emergency: null }])).toBe(21);
        expect(rate([], [{ Standard: null }])).toBe(15);
        expect(rate([], [{ City: null }])).toBe(12);
        expect(rate([warehouse], [{ Standard: null }])).toBe(8);
        expect(rate([cold], [{ Emergency: null }])).toBe(2);
        expect(rate([cold], [{ City: null }])).toBe(1);
    });

    it('Cold Storage beats a Warehouse in either array order', () => {
        expect(getSpoilageBaseRate([cold, warehouse])).toBe(2);
        expect(getSpoilageBaseRate([warehouse, cold])).toBe(2);
    });

    it('treats unhired labour as the worst case, not neutral', () => {
        expect(getHandlingQuality([])).toBe(70);
        expect(getHandlingQuality(undefined)).toBe(70);
        expect(getHandlingQuality([{ City: null }])).toBe(120);
    });

    it('takes the same percentage from conventional and organic stock', () => {
        const percent = rate([], []);
        expect(applySpoilage(100_000n, percent)).toBe(79_000n);  // the figure seen on the replica for conventional
        expect(applySpoilage(50_000n, percent)).toBe(39_500n);   // organic now loses the same 21%
    });

    it('uses integer division and never goes negative', () => {
        expect(applySpoilage(99n, 21)).toBe(79n);   // 99 * 21 / 100 = 20 (truncated)
        expect(applySpoilage(0n, 21)).toBe(0n);
        expect(applySpoilage(5n, 100)).toBe(0n);
    });
});

describe('economy parity: fertilizer cost and organic rule (ECON-REBALANCE)', () => {
    // Transcription of GameLogic.getFertilizerCost / isSyntheticFertilizer in
    // backend/game_logic.mo, and of the two guards in main.mo's fertilizeParcel:
    //   "SyntheticIntensive" -> labour 480, operations 320   (800)
    //   "OrganicCompatible"  -> labour 390, operations 260   (650)
    //   _ (SyntheticStandard) -> labour 300, operations 200  (500, the old flat price)
    //   refused: synthetic on (isOrganic or organicCertified)
    //   refused: parcel.lastFertilized == farm.seasonNumber
    const MOTOKO = {
        SyntheticIntensive: { laborCost: 480, operationalCost: 320 },
        OrganicCompatible: { laborCost: 390, operationalCost: 260 },
        SyntheticStandard: { laborCost: 300, operationalCost: 200 },
    } as const;

    it('mirrors the Motoko cost table for every type', () => {
        expect(FERTILIZER_COSTS).toEqual(MOTOKO);
        expect([...FERTILIZER_TYPES].sort()).toEqual(Object.keys(MOTOKO).sort());
    });

    it('keeps SyntheticStandard at the 500 PLN every type cost before the rebalance', () => {
        expect(getFertilizerCost('SyntheticStandard')).toBe(500);
        expect(getFertilizerCost('OrganicCompatible')).toBe(650);
        expect(getFertilizerCost('SyntheticIntensive')).toBe(800);
    });

    it('makes Intensive pay for its +5% yield: +300 PLN, +60%, never the same price as Standard', () => {
        expect(getFertilizerTypeModifier('SyntheticIntensive')).toBe(1.05);
        const premium = getFertilizerCost('SyntheticIntensive') - getFertilizerCost('SyntheticStandard');
        expect(premium).toBe(300);
        expect(premium / getFertilizerCost('SyntheticStandard')).toBeCloseTo(0.6, 10);
        // The dominant-strategy regression this guards: a bonus type must not be free.
        for (const type of FERTILIZER_TYPES) {
            if (getFertilizerTypeModifier(type) > 1.0) {
                expect(getFertilizerCost(type)).toBeGreaterThan(getFertilizerCost('SyntheticStandard'));
            }
        }
    });

    // ECON-15: transcription of GameLogic.consumesOrganicTreatment and of the
    // guard/decrement in main.mo's fertilizeParcel. The synthetic types draw
    // `fertilizers`, OrganicCompatible draws `organicTreatments`, and
    // organicTreatmentPrice is 50 (the fertilizer price) so the unit cost holds.
    it('consumes an organic treatment only for OrganicCompatible (ECON-15)', () => {
        expect(consumesOrganicTreatment('OrganicCompatible')).toBe(true);
        expect(consumesOrganicTreatment('SyntheticStandard')).toBe(false);
        expect(consumesOrganicTreatment('SyntheticIntensive')).toBe(false);
        expect(consumesOrganicTreatment('organiccompatible')).toBe(false);
    });

    it('treats exactly SyntheticStandard and SyntheticIntensive as synthetic', () => {
        expect(isSyntheticFertilizer('SyntheticStandard')).toBe(true);
        expect(isSyntheticFertilizer('SyntheticIntensive')).toBe(true);
        expect(isSyntheticFertilizer('OrganicCompatible')).toBe(false);
        expect(isSyntheticFertilizer('syntheticstandard')).toBe(false); // wire strings are case-sensitive
    });

    it('refuses synthetic types on organic parcels, allows OrganicCompatible everywhere', () => {
        for (const type of FERTILIZER_TYPES) {
            const synthetic = isSyntheticFertilizer(type);
            expect(getFertilizerBlock(type, { organic: true, fertilizedThisSeason: false }))
                .toBe(synthetic ? FERTILIZER_BLOCK_ORGANIC : null);
            expect(getFertilizerBlock(type, { organic: false, fertilizedThisSeason: false })).toBeNull();
        }
    });

    it('refuses every type once the parcel has been fertilized this season', () => {
        for (const type of FERTILIZER_TYPES) {
            expect(getFertilizerBlock(type, { organic: false, fertilizedThisSeason: true })).toBe(FERTILIZER_BLOCK_SEASON);
        }
    });
});

describe('economy parity: a market that scales with the player (ECON-21)', () => {
    // Independent transcription of competitor_logic.mo (BigInt, no shared line with the mirror):
    // entropyForSeason, aiSupplyKgFor / marketAISupplyKg, marketDemandKg, marketBaselineKg and
    // integratedMarketMultiplier, as written on 2026-11-22.
    const M = 4294967296n;
    const txEntropy = (n: bigint) => (n * 2654435761n + 12345n) % 1000000000n;
    const FACTOR = { Spring: 0, Summer: 1.15, Autumn: 0.8, Winter: 0 } as const;
    const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'] as const;
    const D_UNITS = { Spring: 0.795, Summer: 0.707, Autumn: 0.59, Winter: 0.474 } as const;
    const seasonOf = (k: (typeof SEASONS)[number]) => ({ [k]: null }) as never;
    const txAI = (idSeed: bigint, cap: number, k: (typeof SEASONS)[number], n: number, K: number) => {
        if (FACTOR[k] === 0) return 0;
        const mixed = (txEntropy(BigInt(n)) + idSeed * 31n) % M;
        const roll = Number((1664525n * mixed + 1013904223n) % M) / Number(M);
        return Math.trunc(0.6 * K * FACTOR[k] * (cap / 133000) * (0.8 + roll * 0.4));
    };
    const txAITotal = (k: (typeof SEASONS)[number], n: number, K: number) =>
        txAI(42n, 45000, k, n, K) + txAI(137n, 18000, k, n, K) + txAI(999n, 70000, k, n, K);
    const txDemand = (k: (typeof SEASONS)[number], K: number) => Math.trunc(D_UNITS[k] * 7000 * Math.pow(K / 7000, 0.75));
    const txBase = (K: number) => Math.trunc(0.25 * K);
    const riemann = (sold: number, q: number, ai: number, base: number, demand: number) => {
        const n = 200_000;
        let sum = 0;
        for (let i = 0; i < n; i++) {
            const x = sold + ((i + 0.5) * q) / n;
            sum += Math.min(1.2, Math.max(0.5, demand / (ai + base + x)));
        }
        return sum / n;
    };

    it('mirrors the AI supply, baseline and demand for 40 season numbers and six market scales', () => {
        for (const K of [5_000, 7_000, 10_000, 20_000, 50_000, 200_000]) {
            for (let n = 1; n <= 40; n++) {
                const k = SEASONS[(n - 1) % 4];
                expect(entropyForSeason(n)).toBe(Number(txEntropy(BigInt(n))));
                expect(marketAISupplyKg(seasonOf(k), n, K), `ai ${k} n=${n} K=${K}`).toBe(txAITotal(k, n, K));
                expect(marketDemandKg(seasonOf(k), K), `demand ${k} K=${K}`).toBe(txDemand(k, K));
                expect(marketBaselineKg(K)).toBe(txBase(K));
            }
        }
    });

    // Observed on a live local replica on 2026-11-22 (PR2): quoteSale for a fresh farm (K = 7,000)
    // walked through seasonNumber 1..9. Ties the mirror to the canister, not only to a transcription.
    it('reproduces what the canister reported for a fresh farm (replica-observed)', () => {
        const observed: Array<{ n: number; k: (typeof SEASONS)[number]; ai: number; demand: number; mult: [number, number, number] }> = [
            { n: 1, k: 'Spring', ai: 0, demand: 5565, mult: [1.2, 1.1872, 0.9997] },
            { n: 2, k: 'Summer', ai: 5242, demand: 4949, mult: [0.6746, 0.5763, 0.5382] },
            { n: 3, k: 'Autumn', ai: 3164, demand: 4130, mult: [0.7857, 0.6348, 0.5674] },
            { n: 4, k: 'Winter', ai: 0, demand: 3318, mult: [1.2, 0.9558, 0.74] },
            { n: 6, k: 'Summer', ai: 4887, demand: 4949, mult: [0.7089, 0.5993, 0.5496] },
            { n: 7, k: 'Autumn', ai: 3505, demand: 4130, mult: [0.7378, 0.6044, 0.5522] },
        ];
        for (const o of observed) {
            const season = seasonOf(o.k);
            expect(marketAISupplyKg(season, o.n, MARKET_K_INIT), `ai n=${o.n}`).toBe(o.ai);
            expect(marketDemandKg(season, MARKET_K_INIT), `demand n=${o.n}`).toBe(o.demand);
            expect(marketBaselineKg(MARKET_K_INIT)).toBe(1750);
            [700, 3500, 7000].forEach((q, i) => {
                expect(marketMultiplierFor(season, o.n, q), `mult n=${o.n} q=${q}`).toBeCloseTo(o.mult[i], 3);
            });
        }
    });

    it('takes the market scale from the latest harvest, floored at 5,000 and 7,000 before the first one', () => {
        expect(marketScaleFor(null)).toBe(MARKET_K_INIT);
        expect(marketScaleFor(0)).toBe(MARKET_K_MIN);
        expect(marketScaleFor(4_999)).toBe(MARKET_K_MIN);
        expect(marketScaleFor(6_365)).toBe(6_365); // the harvest the replica reported
        expect(marketScaleFor(80_000)).toBe(80_000);
    });

    it('integrates the marginal multiplier: closed form equals numeric integration', () => {
        const cases: Array<[number, number, number, number, number]> = [
            [0, 7000, 0, 1750, 3318], [600, 700, 0, 1750, 3318], [0, 7000, 5242, 1750, 4949],
            [0, 20_000, 0, 1750, 5565], [9_000, 5_000, 0, 1750, 5565], [0, 50_000, 3164, 1750, 4130], [30_000, 1_000, 0, 1750, 3318],
        ];
        for (const [sold, q, ai, base, demand] of cases) {
            expect(integratedMarketMultiplier(sold, q, ai, base, demand), `${sold}+${q}`).toBeCloseTo(riemann(sold, q, ai, base, demand), 4);
        }
    });

    it('cannot be beaten by splitting: 70 sales of 100 kg pay the same as one of 7,000 kg', () => {
        for (const k of SEASONS) {
            const ai = txAITotal(k, 6, 7000), base = txBase(7000), demand = txDemand(k, 7000);
            const dump = 7000 * integratedMarketMultiplier(0, 7000, ai, base, demand);
            let split = 0;
            for (let i = 0; i < 70; i++) split += 100 * integratedMarketMultiplier(i * 100, 100, ai, base, demand);
            expect(split).toBeCloseTo(dump, 6);
        }
    });

    // The acceptance gates of plan 003 that can be checked without a canister. Gates 3-5 and the
    // replica prices are in the commit message and the plan file.
    it('gate 1: dumping the whole crop (q = K) stays within +-20% of the price before ECON-21', () => {
        // "Before" = the PR0 replica values at 7 t: Spring 1.0, Summer 0.5, Autumn 0.5, Winter 0.741.
        const before = { Spring: 1.0, Summer: 0.5, Autumn: 0.5, Winter: 0.741 } as const;
        for (const k of SEASONS) {
            for (let n = 1; n <= 40; n++) {
                if (SEASONS[(n - 1) % 4] !== k) continue;
                const m = marketMultiplierFor(seasonOf(k), n, 7000);
                expect(m, `${k} n=${n}`).toBeGreaterThanOrEqual(0.8 * before[k] - 1e-9);
                expect(m, `${k} n=${n}`).toBeLessThanOrEqual(1.2 * before[k] + 1e-9);
            }
        }
    });

    it('gate 1 holds at the extremes of the AI draw too (all three AIs at -20% and +20%)', () => {
        const before = { Summer: 0.5, Autumn: 0.5 } as const;
        for (const k of ['Summer', 'Autumn'] as const) {
            for (const f of [0.8, 1.2]) {
                const ai = Math.trunc(0.6 * 7000 * FACTOR[k] * f);
                const m = integratedMarketMultiplier(0, 7000, ai, txBase(7000), txDemand(k, 7000));
                expect(m, `${k} draw ${f}`).toBeLessThanOrEqual(1.2 * before[k] + 1e-9);
                expect(m).toBeGreaterThanOrEqual(0.8 * before[k] - 1e-9);
            }
        }
    });

    it('gate 2: an even four-season split of the crop is at most +40% over the same split before ECON-21', () => {
        const seasonMult = { Spring: 0.9, Summer: 1.15, Autumn: 1.0, Winter: 0.75 } as const;
        // Before: each 1,750 kg quarter sold on its own, endpoint multiplier of the old curve.
        const beforeMult = {
            Spring: Math.min(1, 30000 / (1750 + 20000)), Summer: 0.5, Autumn: 0.5, Winter: Math.min(1, 20000 / (1750 + 20000)),
        } as const;
        let now = 0, before = 0;
        for (const k of SEASONS) {
            now += 0.25 * marketMultiplierFor(seasonOf(k), SEASONS.indexOf(k) + 1, 1750) * seasonMult[k];
            before += 0.25 * beforeMult[k] * seasonMult[k];
        }
        expect(now / before).toBeLessThanOrEqual(1.4);
        expect(now / before).toBeGreaterThan(1.0);
    });

    it('gate 6: the multiplier stays inside [0.5, 1.2] and never rises with volume, for K from 5 to 200 t', () => {
        for (const K of [5_000, 7_000, 10_000, 20_000, 50_000, 200_000]) {
            for (const k of SEASONS) {
                let last = PRICE_CEILING_MULT;
                for (const frac of [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5]) {
                    const m = marketMultiplierFor(seasonOf(k), 3, Math.max(1, Math.trunc(K * frac)), 0, K);
                    expect(m).toBeGreaterThanOrEqual(PRICE_FLOOR_MULT - 1e-12);
                    expect(m).toBeLessThanOrEqual(PRICE_CEILING_MULT + 1e-12);
                    expect(m).toBeLessThanOrEqual(last + 1e-12);
                    last = m;
                }
            }
        }
    });

    it('lets a bigger farm meet resistance: the dump price falls as K grows (sublinear demand)', () => {
        const at = (K: number) => marketMultiplierFor(seasonOf('Spring'), 1, K, 0, K);
        expect(at(7_000)).toBeGreaterThan(at(20_000));
        expect(at(20_000)).toBeGreaterThan(at(50_000));
        expect(at(50_000)).toBeGreaterThan(at(200_000));
    });

    it('mirrors calculateRetailPrice (unit price before the market multiplier)', () => {
        // main.mo replica, Autumn, quality 77: retail 1,000 kg paid 7.385 PLN/kg at multiplier 0.5 before ECON-21.
        expect(calculateRetailPrice(15, 0.8, 77, 0, 1.0, 1.0) * 0.5).toBeCloseTo(7.386, 2);
        expect(calculateRetailPrice(15, 0.8, 77, 1, 1.0, 1.0)).toBeCloseTo(calculateRetailPrice(15, 0.8, 77, 0, 1.0, 1.0) * 1.4, 10);
        // ECON-22, replica-observed (2026-11-29): 1,000 of 2,000 kg organic -> base per kg 16.343 vs
        // 13.618 all conventional = x1.2, not x1.4. The premium is on the organic kg only.
        expect(calculateRetailPrice(15, 0.8, 77, 0.5, 1.0, 1.0) / calculateRetailPrice(15, 0.8, 77, 0, 1.0, 1.0)).toBeCloseTo(1.2, 10);
    });

    it('keeps the constants in step with competitor_logic.mo', () => {
        const mo = readFileSync(resolve(REPO_ROOT, 'backend/competitor_logic.mo'), 'utf8');
        const us = (n: number) => n.toLocaleString('en-US').replace(/,/g, '_');
        for (const needle of [
            `MAREK_SEED : Nat = ${AI_SEEDS.marek};`,
            `KASIA_SEED  : Nat = ${AI_SEEDS.kasia};`,
            `HANS_SEED   : Nat = ${AI_SEEDS.hans};`,
            `PRICE_FLOOR_MULT : Float  = ${PRICE_FLOOR_MULT.toFixed(2)};`,
            `PRICE_CEILING_MULT : Float = ${PRICE_CEILING_MULT.toFixed(1)};`,
            `MARKET_K_MIN : Nat = ${us(MARKET_K_MIN)};`,
            `MARKET_K_INIT : Nat = ${us(MARKET_K_INIT)};`,
            'AI_SCALE_SHARE : Float = 0.6;',
            'BASELINE_SCALE_SHARE : Float = 0.25;',
            'DEMAND_EXPONENT : Float = 0.75;',
            'DEMAND_REFERENCE_KG : Float = 7_000.0;',
            'seasonNumber * 2_654_435_761 + 12_345) % 1_000_000_000',
            `case (#Spring) { ${DEMAND_UNITS.Spring} };`,
            `case (#Summer) { ${DEMAND_UNITS.Summer} };`,
            `case (#Autumn) { ${DEMAND_UNITS.Autumn} };`,
            `case (#Winter) { ${DEMAND_UNITS.Winter} };`,
        ]) {
            expect(mo, `competitor_logic.mo should contain: ${needle}`).toContain(needle);
        }
        for (const cap of Object.values(AI_CAPACITY_KG)) {
            expect(mo).toContain(`productionCapacity = ${us(cap)};`);
        }
    });
});

describe('economy parity: organic certification takes two years, the premium is paid on organic kg only', () => {
    const parcelOf = (over: Record<string, unknown>) => ({ isOrganic: true, organicCertified: false, organicConversionSeason: 1n, ...over }) as never;

    it('retail sells organic kg first, wholesale sells none of them (and keeps the stock)', () => {
        expect(organicSaleKg('retail', 2000, 1000)).toBe(1000);
        expect(organicSaleKg('retail', 500, 1000)).toBe(500);
        expect(organicSaleKg('retail', 2000, 0)).toBe(0);
        expect(organicSaleKg('wholesale', 2000, 1000)).toBe(0);
    });

    it('numbers the eight conversion seasons from the application, and stops once certified', () => {
        expect(ORGANIC_CONVERSION_SEASONS).toBe(8);
        // Replica-observed (2026-11-29): applied in season 1 (Spring, Investment); certified when
        // season 9 begins, so harvests 1 and 2 (seasons 2 and 6) are conventional and harvest 3
        // (season 10) is the first organic one (4,762 kg organic on that run).
        expect(organicConversionSeasonNumber(parcelOf({}), 1)).toBe(1);
        expect(organicConversionSeasonNumber(parcelOf({}), 2)).toBe(2);
        expect(organicConversionSeasonNumber(parcelOf({}), 8)).toBe(8);
        expect(organicConversionSeasonNumber(parcelOf({ organicCertified: true }), 9)).toBeNull();
        expect(organicConversionSeasonNumber(parcelOf({ isOrganic: false }), 3)).toBeNull();
    });

    it('keeps the certification rule in step with main.mo (certified at the end of season N + 7)', () => {
        const mo = readFileSync(resolve(REPO_ROOT, 'backend/main.mo'), 'utf8');
        expect(mo).toContain(`farm.seasonNumber >= p.organicConversionSeason + ${ORGANIC_CONVERSION_SEASONS - 1}`);
        expect(mo).toContain('organicShare');
        expect(mo).not.toMatch(/hasOrganicCertified\s*:=\s*true/); // the any-parcel-certified flag (ECON-22) is gone
    });
});

describe('economy parity: orchard maturation functions (plan 004, GEO-05 / GEO-07, not wired yet)', () => {
    // Independent transcription of game_logic.mo's treeCohortAge, matureEquivalentTrees and
    // treeDensityFactor, written with its own age curve so it shares no line with the mirror.
    const txAgeMod = (age: number) => (age === 0 ? 0 : age === 1 ? 0.33 : age === 2 ? 0.66 : age <= 40 ? 1.0 : 0.0);
    const txCohortAge = (seasonNumber: number, yearPlanted: number) => { const y = Math.floor(seasonNumber / 4); return y >= yearPlanted ? y - yearPlanted : 0; };
    const txMeq = (legacy: number, legacyAge: number, cohorts: Array<[number, number]>, sn: number) =>
        legacy * txAgeMod(legacyAge) + cohorts.reduce((s, [y, c]) => s + c * txAgeMod(txCohortAge(sn, y)), 0);
    const txD = (d: number) => (d <= 100 ? d / 100 : 1 + (Math.min(d, 400) - 100) / 600);

    // The starter soil: 25 t/ha x fertility 0.7 x county Opole 1.08 = 18.9 t/ha at D = 1.
    const POTENTIAL_T_PER_HA = 25 * 0.7 * 1.08;
    const potentialKg = (sizeHa: number, meq: number) => POTENTIAL_T_PER_HA * 1000 * sizeHa * treeDensityFactor(meq / sizeHa);

    it('cohort age counts the same yearly tick as treeAge and is never negative', () => {
        // planted in Spring of year 0 (season 1), harvested each Summer (season 4k + 2)
        expect([2, 6, 10, 14].map((sn) => treeCohortAge(sn, 0))).toEqual([0, 1, 2, 3]);
        expect(treeCohortAge(2, 5)).toBe(0); // a cohort "planted in the future" is age 0, not a negative age
        for (let sn = 1; sn <= 60; sn++) for (const y of [0, 1, 4, 9]) expect(treeCohortAge(sn, y)).toBe(txCohortAge(sn, y));
    });

    it('mature-equivalent trees match the transcription, and a dead cohort (over 40) counts for nothing', () => {
        for (let sn = 1; sn <= 200; sn += 7) {
            const cohorts: Array<[number, number]> = [[0, 50], [3, 120], [10, 30]];
            expect(matureEquivalentTrees(40, 5, cohorts, sn)).toBeCloseTo(txMeq(40, 5, cohorts, sn), 9);
        }
        expect(matureEquivalentTrees(0, 0, [[0, 100]], 4 * 41 + 2)).toBe(0); // age 41
        expect(matureEquivalentTrees(0, 0, [[0, 100]], 4 * 40 + 2)).toBe(100); // age 40 still bears
        expect(matureEquivalentTrees(10, 41, [], 2)).toBe(0); // dead legacy trees
    });

    it('density factor: 1.0 at 100/ha, 1.5 at 400/ha, linear below, 1/6 per tree above, capped', () => {
        expect(TREE_REFERENCE_DENSITY).toBe(100);
        expect(TREE_MAX_DENSITY).toBe(400);
        expect(TREE_ABOVE_REFERENCE_DIVISOR).toBe(600);
        expect(treeDensityFactor(0)).toBe(0);
        expect(treeDensityFactor(1)).toBeCloseTo(0.01, 12); // one tree on a hectare: 1% (hole 3)
        expect(treeDensityFactor(100)).toBe(1.0);
        expect(treeDensityFactor(400)).toBeCloseTo(1.5, 12);
        expect(treeDensityFactor(1000)).toBeCloseTo(1.5, 12); // capped
        expect(treeDensityFactor(106) - treeDensityFactor(100)).toBeCloseTo(1 / 100, 12); // six extra trees add one tree's worth
        for (let d = 0; d <= 500; d += 3.7) expect(treeDensityFactor(d)).toBeCloseTo(txD(d), 12);
    });

    // The plan's year-by-year table (hand arithmetic, to be re-measured on a replica in PR1).
    it('starter + 150 infill: 9,450 / 11,009 / 12,569 / 14,175 kg of potential for years 0..3', () => {
        const kg = [2, 6, 10, 14].map((sn) => potentialKg(0.5, matureEquivalentTrees(50, 5, [[0, 150]], sn)));
        [9450, 11009, 12569, 14175].forEach((expected, i) => expect(kg[i], `year ${i}`).toBeCloseTo(expected, -0.5));
        expect(potentialKg(0.5, 50)).toBeCloseTo(9450, 6); // the starter alone: unchanged, exactly
    });

    it('dense 1 ha (400 trees) ramps 0 / 19.9 / 24.1 / 28.4 t; sparse 1 ha (100 trees) 0 / 6.2 / 12.5 / 18.9 t', () => {
        const dense = [2, 6, 10, 14].map((sn) => potentialKg(1, matureEquivalentTrees(0, 0, [[0, 400]], sn)) / 1000);
        const sparse = [2, 6, 10, 14].map((sn) => potentialKg(1, matureEquivalentTrees(0, 0, [[0, 100]], sn)) / 1000);
        [0, 19.9, 24.1, 28.4].forEach((e, i) => expect(dense[i], `dense ${i}`).toBeCloseTo(e, 1));
        [0, 6.2, 12.5, 18.9].forEach((e, i) => expect(sparse[i], `sparse ${i}`).toBeCloseTo(e, 1));
    });

    it('one tree on a hectare yields at most 1% of 400 trees (the one-tree exploit, hole 3)', () => {
        const one = potentialKg(1, matureEquivalentTrees(1, 5, [], 2));
        const full = potentialKg(1, matureEquivalentTrees(400, 5, [], 2));
        expect(one / full).toBeLessThanOrEqual(0.01 / 1.5 + 1e-9);
    });

    it('keeps the constants and the formula in step with game_logic.mo', () => {
        const mo = readFileSync(resolve(REPO_ROOT, 'backend/game_logic.mo'), 'utf8');
        for (const needle of [
            'TREE_REFERENCE_DENSITY : Float = 100.0;',
            'TREE_MAX_DENSITY : Float = 400.0;',
            'TREE_ABOVE_REFERENCE_DIVISOR : Float = 600.0;',
            '1.0 + (capped - TREE_REFERENCE_DENSITY) / TREE_ABOVE_REFERENCE_DIVISOR',
            'let year = seasonNumber / 4;',
        ]) expect(mo, `game_logic.mo should contain: ${needle}`).toContain(needle);
    });
});

describe('economy parity: yield from the trees on the parcel (plan 004 PR1, replica-observed)', () => {
    // Observed on a live local replica on 2026-11-29 (AgentTest farm, Sunny + mitigated weather, Standard
    // labour): the starter parcel (0.5 ha, 50 trees of age 5, fertility 0.7, county Opole) with +150 trees
    // planted in the first Spring. Year 0 water level 0.5 (water modifier 1.0); in the later years the
    // parcel was never watered and was below 0.3 (water modifier 0.7). Harvest, kg:
    //   year 0 9,450   year 1 7,706   year 2 8,797   year 3 9,922 (and 9,922 afterwards, D capped at 1.5)
    const starter = (waterLevel: number) => ({
        id: 'parcel_starter_orch', pH: 6.5, soilType: { SandyClay: null }, fertility: 0.7, waterLevel, size: 0.5,
        plantedTrees: 200n, treeAge: 5n, isOrganic: false, organicCertified: false, organicConversionSeason: 0n,
        region: { county: 'Opole', laborCostMultiplier: 1, marketSize: 0.8, province: { Opolskie: null }, commune: 'x', communeType: { Mixed: null }, population: 1n },
    }) as never;
    const cohorts: Array<[number, number]> = [[0, 150]];

    it('the TS mirror reproduces the canister harvests with +150 infill trees, year by year', () => {
        const observed: Array<[number, number, number]> = [[2, 0.5, 9450], [6, 0.2, 7706], [10, 0.2, 8797], [14, 0.2, 9922]];
        for (const [sn, water, kg] of observed) {
            const mirror = calculateYieldBreakdown(starter(water), [], null, null, 1.0, cohorts, sn).parcelYield;
            expect(Math.trunc(mirror), `season ${sn}`).toBe(kg);
            expect(motokoReferenceYield(starter(water), [], cohorts, sn), `season ${sn} (transcription)`).toBe(kg);
        }
    });

    it('the starter alone is unchanged at 9,450 kg, and a cohort planted this year adds nothing yet', () => {
        const alone = { ...(starter(0.5) as object), plantedTrees: 50n } as never;
        expect(Math.trunc(calculateYieldBreakdown(alone, []).parcelYield)).toBe(9450);
        expect(Math.trunc(calculateYieldBreakdown(starter(0.5), [], null, null, 1.0, cohorts, 2).parcelYield)).toBe(9450);
    });

    it('a parcel with no bearing tree yields 0 (the canister rejects that harvest)', () => {
        const young = { ...(starter(0.5) as object), plantedTrees: 100n, treeAge: 0n } as never;
        expect(calculateYieldBreakdown(young, [], null, null, 1.0, [[0, 100]], 2).parcelYield).toBe(0);
        expect(motokoReferenceYield(young, [], [[0, 100]], 2)).toBeNull();
    });

    it('planting costs 150 PLN a tree, in step with main.mo', () => {
        expect(TREE_PLANTING_COST).toBe(150);
        const main = readFileSync(resolve(REPO_ROOT, 'backend/main.mo'), 'utf8');
        expect(main).toContain(`let costPerTree = ${TREE_PLANTING_COST}; // PLN`);
        expect(main).toContain('GameLogic.calculateYieldFromTrees(');
        expect(main).toContain('_addCohort(parcelId, farm.seasonNumber / 4, quantity)');
    });
});

describe('ECON-17: the upfront hiring fee is a booked cost', () => {
    // Replica (2026-11-29): after a year with a Standard contract, cash = 50,000 + revenue - reported
    // costs held to the PLN (69,104 = 50,000 + 37,858 - 18,754); with the fee left out of the totals it
    // was off by exactly 1,500 PLN. The canister is the authority; this keeps the booking from being dropped.
    const src = readFileSync(resolve(REPO_ROOT, 'backend/main.mo'), 'utf8');
    const hire = src.slice(src.indexOf('func hireLabor'), src.indexOf('// Phase 5.7: Bulk Supply Purchase'));

    it('books the fee as labour cost in the season report and in the lifetime total', () => {
        expect(hire).toContain('laborCosts = r.laborCosts + upfrontCost;');
        expect(hire).toContain('totalCosts = r.totalCosts + upfrontCost;');
        expect(hire).toContain('netProfit = r.netProfit - (upfrontCost : Int);');
        expect(hire).toContain('totalCosts = farm.statistics.totalCosts + upfrontCost;');
        expect(hire).toContain('seasonalReports = updatedStats.seasonalReports;');
    });

    it('still takes the fee from cash exactly once', () => {
        expect((hire.match(/cash = Int\.abs\(\(farm\.cash : Int\) - \(upfrontCost : Int\)\);/g) ?? []).length).toBe(1);
    });
});
