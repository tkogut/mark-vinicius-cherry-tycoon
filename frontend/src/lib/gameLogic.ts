import { CherryParcel, Infrastructure, SoilType, Season } from '@/declarations/backend.did';

/**
 * Frontend mirror of backend game_logic.mo yield calculations.
 * Used for displaying tooltips and UI stats without redundant network calls.
 */

export interface YieldBreakdown {
    baseYield: number;
    soilMod: number;
    phMod: number;
    fertilityMod: number;
    infraMod: number;
    waterMod: number;
    organicMod: number;
    ageMod: number;
    countyMod: number;
    fertilizerTypeMod: number;
    totalYield: number; // kg per hectare
    parcelYield: number; // total kg for the parcel
}

// Tree age modifier
export const getAgeModifier = (treeAge: bigint): number => {
    const age = Number(treeAge);
    if (age === 0) return 0.0;
    if (age === 1) return 0.33;
    if (age === 2) return 0.66;
    if (age >= 3 && age <= 40) return 1.0;
    return 0.0; // Trees too old
};

// ---------------------------------------------------------------------------
// Orchard maturation (plan 004, GEO-05 / GEO-07; PR0: pure functions, not wired yet). Mirrors
// `treeCohortAge`, `matureEquivalentTrees` and `treeDensityFactor` in game_logic.mo. Trees are
// tracked in cohorts (year planted, count) next to the parcel's legacy trees; yield will use
// mature-equivalent trees per hectare (MEq) and this density factor.
// ---------------------------------------------------------------------------
/** PLN per tree planted (`plantTrees` in main.mo). Plan 004: 150, up from 50, which made a tree practically free. */
export const TREE_PLANTING_COST = 150;
export const TREE_REFERENCE_DENSITY = 100; // trees per hectare that set the base yield
export const TREE_MAX_DENSITY = 400; // trees per hectare, the planting cap
export const TREE_ABOVE_REFERENCE_DIVISOR = 600; // (400 - 100) / 600 = +0.5 at the cap

/**
 * How many more trees can be planted on a parcel: its capacity (400 per hectare, `plantTrees` in
 * main.mo) minus the trees already there, and what the cash pays for at `TREE_PLANTING_COST` each.
 * Never negative. The planting modal used to cap this at a fixed 200 and divide the cash by 50.
 */
export const maxPlantableTrees = (parcel: Pick<CherryParcel, 'size' | 'plantedTrees'>, cash: bigint): number => {
    const capacity = Math.floor(Number(parcel.size) * TREE_MAX_DENSITY) - Number(parcel.plantedTrees);
    const affordable = Number(cash / BigInt(TREE_PLANTING_COST));
    return Math.max(0, Math.min(capacity, affordable));
};

/** Age of a cohort planted in `yearPlanted` (= seasonNumber / 4 when planted). Never negative. */
export const treeCohortAge = (seasonNumber: number, yearPlanted: number): number =>
    Math.max(0, Math.floor(seasonNumber / 4) - yearPlanted);

/** Mature-equivalent trees: legacy trees at the parcel's own age plus each cohort at its own age. */
export const matureEquivalentTrees = (
    legacyTrees: number,
    legacyAge: number,
    cohorts: ReadonlyArray<readonly [number, number]>,
    seasonNumber: number,
): number =>
    cohorts.reduce(
        (total, [yearPlanted, count]) => total + count * getAgeModifier(BigInt(treeCohortAge(seasonNumber, yearPlanted))),
        legacyTrees * getAgeModifier(BigInt(legacyAge)),
    );

/** Density factor for `meqPerHa` mature-equivalent trees per hectare: 1.0 at 100/ha, 1.5 at 400/ha. */
export const treeDensityFactor = (meqPerHa: number): number =>
    meqPerHa <= TREE_REFERENCE_DENSITY
        ? meqPerHa / TREE_REFERENCE_DENSITY
        : 1.0 + (Math.min(meqPerHa, TREE_MAX_DENSITY) - TREE_REFERENCE_DENSITY) / TREE_ABOVE_REFERENCE_DIVISOR;

// Soil type modifier
export const getSoilModifier = (soilType: SoilType): number => {
    if ('SandyClay' in soilType) return 1.0;
    if ('Clay' in soilType) return 0.9;
    if ('Sandy' in soilType) return 0.85;
    if ('Waterlogged' in soilType) return 0.6;
    return 1.0;
};

// Season sale multiplier (ECON-02, D-03).
//
// Mirrors `GameLogic.getSeasonSaleMultiplier` in game_logic.mo. Consumed by
// `SellModal.tsx`'s sale preview so the number the player reads before
// confirming a sale is the same function `economyParity.test.ts` pins
// against the Motoko transcription, not a fourth independent copy.
export const getSeasonSaleMultiplier = (season: Season): number => {
    if ('Spring' in season) return 0.9;
    if ('Summer' in season) return 1.15;
    if ('Autumn' in season) return 1.0;
    if ('Winter' in season) return 0.75;
    return 1.0;
};

// Mirrors `GameLogic.calculateQualityScore` in game_logic.mo (ECON-13). The sale
// price uses this score, for wholesale and retail alike, so the Sell modal's
// preview reads the same measure the canister pays on (it used to average the
// parcels' stored `quality` field, a different number). `Float.toInt` truncates
// and `Int.abs` drops the sign: a raw score below zero (very heavy Shaker use)
// therefore comes back positive in the canister, and here.
export const calculateQualityScore = (parcel: CherryParcel, infrastructure: Infrastructure[]): number => {
    let score = 50.0;
    score += getSoilModifier(parcel.soilType) * 10.0;
    score += getPhModifier(parcel.pH) * 10.0;
    score += parcel.fertility * 10.0;
    if (parcel.waterLevel >= 0.4 && parcel.waterLevel <= 0.7) score += 10.0;
    for (const infra of infrastructure) {
        const level = Number(infra.level);
        if ('Sprayer' in infra.infraType) score += 5.0 * level;
        else if ('ColdStorage' in infra.infraType) score += 3.0 * level;
        else if ('Shaker' in infra.infraType) score -= 2.0 * level;
        else if ('Pruner' in infra.infraType) score += 4.0 * level;
    }
    const age = Number(parcel.treeAge);
    if (age >= 7 && age <= 15) score += 10.0;
    const finalScore = score > 100.0 ? 100.0 : score;
    return Math.abs(Math.trunc(finalScore));
};

// The average the canister computes before pricing a sale: the summed scores
// divided as natural numbers (floor), and 50 when the player has no parcels.
export const calculateAverageQualityScore = (parcels: CherryParcel[], infrastructure: Infrastructure[]): number => {
    if (parcels.length === 0) return 50;
    const total = parcels.reduce((acc, p) => acc + calculateQualityScore(p, infrastructure), 0);
    return Math.floor(total / parcels.length);
};

// Mirrors `GameLogic.calculateWholesalePrice` in game_logic.mo (UX-05, D-05):
// same arguments in the same order, same arithmetic, including the trailing
// +15% for an owner of #ProcessingFacility. `SellModal.tsx` calls this for its
// wholesale preview, and `economyParity.test.ts` compares it to an independent
// transcription of the Motoko source over a grid, so the number the player
// reads is the function that is tested. Returns the unit price before the
// market multiplier, which the caller applies afterwards (as main.mo does).
export const calculateWholesalePrice = (
    basePrice: number,
    quantity: number,
    quality: number,
    saturationMultiplier: number,
    seasonMultiplier: number,
    hasProcessingFacility: boolean,
): number => {
    const wholesaleMultiplier = 0.7;
    const volumeBonus = quantity > 10000 ? 1.05 : quantity > 5000 ? 1.02 : 1.0;
    const qualityBonus = 1.0 + (quality / 100.0 * 0.1);
    const processingBonus = hasProcessingFacility ? 1.15 : 1.0;
    return basePrice * wholesaleMultiplier * volumeBonus * qualityBonus * saturationMultiplier * seasonMultiplier * processingBonus;
};

// pH modifier
// ---------------------------------------------------------------------------
// Market that scales with the player (ECON-21 PR0..PR2). Mirrors
// competitor_logic.mo: `entropyForSeason`, `demandUnitsFor`, `marketDemandKg`,
// `marketBaselineKg`, `aiSupplyKgFor`, `marketAISupplyKg` and
// `integratedMarketMultiplier`. The plan and the constants' provenance are in
// .planning/spikes/003-responsive-market-plan.md; economyParity.test.ts pins this
// against an independent transcription, against values observed on a live replica
// and against the constants on disk.
//
//   K  = the player's market scale in kg (largest of 5,000 and the latest harvest;
//        7,000 before the first harvest)
//   A  = AI supply     = 0.6 * K * seasonFactor * sum(w_i * draw_i), draw_i in [0.8, 1.2]
//   B  = baseline      = 0.25 * K
//   D  = season demand = d_season * 7000 * (K / 7000)^0.75
//   m(x) = clamp(D / (A + B + x), 0.5, 1.2) over the player's cumulative kg x this
//          season; a sale pays the AVERAGE of m over (sold, sold + quantity].
// ---------------------------------------------------------------------------
const LCG_A = 1664525;
const LCG_C = 1013904223;
const LCG_M = 4294967296; // 2^32; LCG_A * seed stays below 2^53, so Number is exact
export const AI_SEEDS = { marek: 42, kasia: 137, hans: 999 } as const;
export const AI_CAPACITY_KG = { marek: 45_000, kasia: 18_000, hans: 70_000 } as const;
export const PRICE_FLOOR_MULT = 0.5;
export const PRICE_CEILING_MULT = 1.2;
export const MARKET_K_MIN = 5_000;
export const MARKET_K_INIT = 7_000;
export const AI_SCALE_SHARE = 0.6;
export const BASELINE_SCALE_SHARE = 0.25;
export const DEMAND_EXPONENT = 0.75;
export const DEMAND_REFERENCE_KG = 7_000;
export const DEMAND_UNITS = { Spring: 0.795, Summer: 0.707, Autumn: 0.59, Winter: 0.474 } as const;

export const entropyForSeason = (seasonNumber: number): number =>
    (seasonNumber * 2_654_435_761 + 12_345) % 1_000_000_000;

const seasonKeyOf = (season: Season): 'Spring' | 'Summer' | 'Autumn' | 'Winter' =>
    Object.keys(season)[0] as 'Spring' | 'Summer' | 'Autumn' | 'Winter';

/** The player's market scale from the kg of their latest harvest (null before the first one). */
export const marketScaleFor = (latestHarvestKg: number | null): number =>
    latestHarvestKg === null ? MARKET_K_INIT : Math.max(MARKET_K_MIN, latestHarvestKg);

export const marketDemandKg = (season: Season, k: number): number =>
    Math.trunc(DEMAND_UNITS[seasonKeyOf(season)] * DEMAND_REFERENCE_KG * Math.pow(k / DEMAND_REFERENCE_KG, DEMAND_EXPONENT));

export const marketBaselineKg = (k: number): number => Math.trunc(BASELINE_SCALE_SHARE * k);

const AI_SEASON_FACTOR = { Spring: 0.0, Summer: 1.15, Autumn: 0.8, Winter: 0.0 } as const;

/** One AI's announced kg this season for market scale k. Spring and Winter: 0. */
export const aiSupplyKgFor = (idSeed: number, capacityShare: number, season: Season, seasonNumber: number, k: number): number => {
    const factor = AI_SEASON_FACTOR[seasonKeyOf(season)];
    if (factor === 0.0) return 0;
    const mixedSeed = (entropyForSeason(seasonNumber) + idSeed * 31) % LCG_M;
    const roll = ((LCG_A * mixedSeed + LCG_C) % LCG_M) / LCG_M;
    const draw = 0.8 + roll * 0.4;
    return Math.trunc(AI_SCALE_SHARE * k * factor * capacityShare * draw);
};

export const marketAISupplyKg = (season: Season, seasonNumber: number, k: number): number => {
    const total = AI_CAPACITY_KG.marek + AI_CAPACITY_KG.kasia + AI_CAPACITY_KG.hans;
    return (
        aiSupplyKgFor(AI_SEEDS.marek, AI_CAPACITY_KG.marek / total, season, seasonNumber, k) +
        aiSupplyKgFor(AI_SEEDS.kasia, AI_CAPACITY_KG.kasia / total, season, seasonNumber, k) +
        aiSupplyKgFor(AI_SEEDS.hans, AI_CAPACITY_KG.hans / total, season, seasonNumber, k)
    );
};

/**
 * Mirrors `integratedMarketMultiplier`: the sale pays the average of the marginal
 * multiplier over the player's cumulative kg this season. Additive, so splitting
 * a sale cannot beat dumping it. Closed form: flat at the ends, D * ln(...) in the middle.
 */
export const integratedMarketMultiplier = (soldBefore: number, quantity: number, aiKg: number, baselineKg: number, demandKg: number): number => {
    const d = demandKg;
    const s0 = aiKg + baselineKg;
    const lo = PRICE_FLOOR_MULT;
    const hi = PRICE_CEILING_MULT;
    const a = soldBefore;
    if (quantity === 0) {
        const raw = d / (s0 + a);
        return raw > hi ? hi : raw < lo ? lo : raw;
    }
    const b = soldBefore + quantity;
    const x1 = d / hi - s0;
    const x2 = d / lo - s0;
    const hiLen = Math.max(0, Math.min(b, x1) - a);
    const loLen = Math.max(0, b - Math.max(a, x2));
    const midA = Math.max(a, x1);
    const midB = Math.min(b, x2);
    const mid = midB > midA ? d * Math.log((s0 + midB) / (s0 + midA)) : 0;
    return (hi * hiLen + mid + lo * loLen) / quantity;
};

/** The marginal multiplier at the player's cumulative kg `x` this season: clamp(D / (A + B + x), floor, ceiling). */
export const marginalMarketMultiplier = (x: number, aiKg: number, baselineKg: number, demandKg: number): number =>
    integratedMarketMultiplier(x, 0, aiKg, baselineKg, demandKg);

/** Each AI's announced kg this season, for the Market Board. Spring and Winter: 0. */
export const marketAISupplyBreakdown = (season: Season, seasonNumber: number, k: number): { marek: number; kasia: number; hans: number } => {
    const total = AI_CAPACITY_KG.marek + AI_CAPACITY_KG.kasia + AI_CAPACITY_KG.hans;
    return {
        marek: aiSupplyKgFor(AI_SEEDS.marek, AI_CAPACITY_KG.marek / total, season, seasonNumber, k),
        kasia: aiSupplyKgFor(AI_SEEDS.kasia, AI_CAPACITY_KG.kasia / total, season, seasonNumber, k),
        hans: aiSupplyKgFor(AI_SEEDS.hans, AI_CAPACITY_KG.hans / total, season, seasonNumber, k),
    };
};

/** What the canister's quoteSale reports for the market multiplier, minus regional saturation. */
export const marketMultiplierFor = (season: Season, seasonNumber: number, quantityKg: number, soldBeforeKg = 0, k = MARKET_K_INIT): number =>
    integratedMarketMultiplier(soldBeforeKg, quantityKg, marketAISupplyKg(season, seasonNumber, k), marketBaselineKg(k), marketDemandKg(season, k));

// Initial base prices in main.mo (`baseRetailPrice`, `stableSpotPrice`), used where there is no canister (guest mode).
export const BASE_RETAIL_PRICE = 15;
export const BASE_SPOT_PRICE = 10;

/**
 * Mirrors `GameLogic.calculateRetailPrice` (unit price before the market multiplier).
 * `organicShare` is the share of the sold kg that is certified organic stock (0 to 1); the +40%
 * applies to that share only (ECON-22: it used to apply to every kg once any parcel was certified).
 */
export const calculateRetailPrice = (
    basePrice: number, marketSize: number, quality: number, organicShare: number, saturationMultiplier: number, seasonMultiplier: number,
): number =>
    basePrice * marketSize * (1.0 + (quality / 100.0 * 0.3)) * (1.0 + 0.4 * organicShare) * saturationMultiplier * seasonMultiplier;

/**
 * Mirrors `computeSaleQuote`'s organic split (ECON-22). Retail sells organic kg first (they carry
 * the premium); wholesale has no premium, so it sells conventional kg first and keeps organic stock.
 * Returns the kg of this sale paid the organic premium.
 */
export const organicSaleKg = (saleType: 'retail' | 'wholesale', quantity: number, organicStock: number): number =>
    saleType === 'retail' ? Math.min(quantity, organicStock) : 0;

// Organic certification takes two years (8 seasons) from the application, so the third harvest is
// the first organic one. Mirrors `_advanceSeasonInternal` in main.mo: a conversion in season N is
// certified at the end of season N + 7.
export const ORGANIC_CONVERSION_SEASONS = 8;

/** Which of the 8 conversion seasons the farm is in (1..8), or null when the parcel is not converting. */
export const organicConversionSeasonNumber = (parcel: CherryParcel, seasonNumber: number): number | null => {
    if (!parcel.isOrganic || parcel.organicCertified) return null;
    const k = seasonNumber - Number(parcel.organicConversionSeason) + 1;
    return Math.min(ORGANIC_CONVERSION_SEASONS, Math.max(1, k));
};


export const getPhModifier = (pH: number): number => {
    if (pH >= 6.0 && pH <= 7.0) return 1.0;
    if (pH >= 5.5 && pH < 6.0) return 0.9;
    if (pH > 7.0 && pH <= 7.5) return 0.9;
    return 0.7;
};

// Infrastructure modifier.
//
// Mirrors `getInfrastructureModifier` in game_logic.mo (ECON-PARITY-01): the
// additive terms (Tractor, Shaker, Sprayer, ColdStorage) are summed onto 1.0
// first, then the finished sum is multiplied by GoldenHarvester's compounding
// 1.05^level. The result does not depend on array order.
export const getInfraModifier = (infrastructure: Infrastructure[]): number => {
    let additive = 1.0;
    let multiplier = 1.0;
    infrastructure.forEach(infra => {
        const type = Object.keys(infra.infraType)[0];
        const level = Number(infra.level);

        switch (type) {
            case 'GoldenHarvester': {
                // Loop, not Math.pow, to match the backend's floating-point accumulation.
                let multi = 1.0;
                for (let i = 1; i <= level; i++) multi *= 1.05;
                multiplier *= multi;
                break;
            }
            case 'Tractor': additive += 0.05 * level; break;
            case 'Shaker': additive += 0.08 * level; break;
            case 'Sprayer': additive += 0.03 * level; break;
            case 'ColdStorage': additive += 0.02 * level; break;
        }
    });
    return additive * multiplier;
};

// ── Infrastructure upkeep & wear (MAINT-01) ─────────────────────────────────
// Mirrors game_logic.mo's getInfrastructureCost / getMaintenancePercentage /
// getMaintenanceCost / degradeMaintenance / getRepairCost. Enforced by
// economyParity.test.ts — the UI shows the player how far their upkeep has
// drifted from spec and what a repair costs, so these must not drift.

/** Purchase price per infrastructure type (game_logic.mo getInfrastructureCost). */
export const INFRA_BASE_COST: Record<string, number> = {
    SocialFacilities: 15_000,
    Warehouse: 25_000,
    ColdStorage: 40_000,
    Tractor: 30_000,
    GoldenHarvester: 0, // cost handled manually in upgrade_golden_harvester
    Shaker: 60_000,
    Sprayer: 12_000,
    ProcessingFacility: 100_000,
    Pruner: 18_000,
};

/** Machinery pays 2% of purchase price in upkeep, buildings 1%. */
export const getMaintenancePercentage = (infraTypeKey: string): number => {
    switch (infraTypeKey) {
        case 'GoldenHarvester':
        case 'Tractor':
        case 'Shaker':
        case 'Sprayer':
        case 'Pruner':
            return 2;
        default:
            return 1;
    }
};

/** Canonical "as new" annual upkeep for one asset type. Integer division, like Motoko's Nat. */
export const getMaintenanceCost = (infraTypeKey: string): number =>
    Math.floor((INFRA_BASE_COST[infraTypeKey] ?? 0) * getMaintenancePercentage(infraTypeKey) / 100);

/** Upkeep may never drift above 2x spec. */
export const getMaintenanceCap = (infraTypeKey: string): number => getMaintenanceCost(infraTypeKey) * 2;

/** One season of wear: +10% of spec (min 1), clamped to the cap. */
export const degradeMaintenance = (infraTypeKey: string, currentMaintenanceCost: number): number => {
    const spec = getMaintenanceCost(infraTypeKey);
    const cap = spec * 2;
    const step = Math.floor(spec / 10) === 0 ? 1 : Math.floor(spec / 10);
    const next = currentMaintenanceCost + step;
    return next > cap ? cap : next;
};

/**
 * How far one asset's upkeep has drifted above spec. Saturating — an asset
 * below spec (a leftover of the pre-MAINT-01 `level * 100` bug) reports 0.
 */
export const getMaintenanceExcess = (infraTypeKey: string, currentMaintenanceCost: number): number =>
    Math.max(0, currentMaintenanceCost - getMaintenanceCost(infraTypeKey));

/**
 * What `inspectAndRepair` charges: half the accumulated wear, over the assets
 * that have any (MAINT-02). Assets already at spec are skipped, so a repair
 * with nothing to repair costs nothing. Per asset the charge is
 * `max(1, excess / 2)` so a 1 PLN drift is not free to fix.
 */
export const getRepairCost = (infrastructure: Infrastructure[]): number => {
    let total = 0;
    infrastructure.forEach(infra => {
        const key = Object.keys(infra.infraType)[0];
        const excess = getMaintenanceExcess(key, Number(infra.maintenanceCost));
        if (excess > 0) {
            total += Math.max(1, Math.floor(excess / 2));
        }
    });
    return total;
};

/**
 * How far the player's upkeep has drifted above spec — the number that makes
 * "should I pay for a repair?" an informed decision rather than a guess.
 */
export const getUpkeepDrift = (infrastructure: Infrastructure[]): {
    current: number;
    spec: number;
    excess: number;
    repairCost: number;
    worthRepairing: boolean;
} => {
    let current = 0;
    let spec = 0;
    infrastructure.forEach(infra => {
        const key = Object.keys(infra.infraType)[0];
        current += Number(infra.maintenanceCost);
        spec += getMaintenanceCost(key);
    });
    const excess = Math.max(0, current - spec);
    const repairCost = getRepairCost(infrastructure);
    // `current`/`spec` are annual figures; main.mo charges (fixed + variable) / 4
    // per season advance, so the excess is felt as excess/4 each season.
    // Repairing pays for itself within a year exactly when the annual excess
    // exceeds the one-off repair cost. Since MAINT-02 priced the repair at half
    // the excess, that is true for every worn asset — which is the point of the
    // change. The flag stays computed rather than hardcoded so the UI keeps
    // telling the truth if the ratio is ever retuned.
    return { current, spec, excess, repairCost, worthRepairing: excess > repairCost };
};

// ============================================================================
// SPORTS PATRON (SPORTS-01/02/03)
// ============================================================================

/**
 * Cost of `percent` percent of a club. Mirrors `SportsLogic.getSharePrice`:
 * integer division, with a floor of 1 PLN per percent so truncation can never
 * make a stake free. The UI must quote the same number the canister will
 * charge, or the player sees a price change at the moment of purchase.
 */
export const getClubSharePrice = (marketValue: number, percent: number): number => {
    const price = Math.floor((marketValue * percent) / 100);
    return price === 0 && percent > 0 ? percent : price;
};

/** Display names for `Types.League`. See SPORTS-04 for why the variant is misnamed. */
export const LEAGUE_LABELS: Record<string, string> = {
    Liga3: 'Klasa Okręgowa',
    Liga4: 'Klasa A',
};

// Fertilizer-type yield modifier (ECON-01, D-01, plan 03-06).
//
// Mirrors `GameLogic.getFertilizerTypeModifier` in game_logic.mo. Only
// Synthetic-Intensive carries a yield effect (+5%); the other two canonical
// types, and any unrecognized string, are yield-neutral. Wire strings are
// exact and case-sensitive — no hyphenation on the wire; hyphenated forms are
// display labels only (plan 03-07's picker).
export const FERTILIZER_TYPES = ['OrganicCompatible', 'SyntheticStandard', 'SyntheticIntensive'] as const;
export type FertilizerType = typeof FERTILIZER_TYPES[number];

export const getFertilizerTypeModifier = (fertilizerType: string): number => {
    if (fertilizerType === 'SyntheticIntensive') return 1.05;
    return 1.0;
};

// Fertilizer cost and organic rule (ECON-REBALANCE). Mirrors
// `GameLogic.getFertilizerCost` / `isSyntheticFertilizer` in game_logic.mo and
// the two guards in main.mo's `fertilizeParcel`. Every application consumes one
// inventory unit (which one: see `consumesOrganicTreatment`); the types differ in cash, so Intensive's
// +5% yield is paid for (500 -> 800 PLN) instead of free.
export const FERTILIZER_COSTS: Record<FertilizerType, { laborCost: number; operationalCost: number }> = {
    OrganicCompatible: { laborCost: 390, operationalCost: 260 },  // 650
    SyntheticStandard: { laborCost: 300, operationalCost: 200 },  // 500 (the pre-ECON-REBALANCE flat price)
    SyntheticIntensive: { laborCost: 480, operationalCost: 320 }, // 800
};

export const getFertilizerCost = (type: FertilizerType): number =>
    FERTILIZER_COSTS[type].laborCost + FERTILIZER_COSTS[type].operationalCost;

export const isSyntheticFertilizer = (type: string): boolean =>
    type === 'SyntheticStandard' || type === 'SyntheticIntensive';

// ECON-15. Mirrors `GameLogic.consumesOrganicTreatment`: an OrganicCompatible
// application consumes one `organicTreatments`, the synthetic types consume one
// `fertilizers`. Before ECON-15 the treatment was sold and never read.
export const consumesOrganicTreatment = (type: string): boolean =>
    type === 'OrganicCompatible';

export const FERTILIZER_BLOCK_ORGANIC = 'Not allowed on organic parcels';
export const FERTILIZER_BLOCK_SEASON = 'Already fertilized this season';

/**
 * Why this fertilizer cannot be applied right now, or null when it can. The
 * backend is the authority (it returns the same two refusals); this lets the
 * picker disable the item instead of letting the player click into an error.
 * `organic` means `isOrganic || organicCertified`.
 */
export const getFertilizerBlock = (
    type: FertilizerType,
    ctx: { organic: boolean; fertilizedThisSeason: boolean },
): string | null => {
    if (isSyntheticFertilizer(type) && ctx.organic) return FERTILIZER_BLOCK_ORGANIC;
    if (ctx.fertilizedThisSeason) return FERTILIZER_BLOCK_SEASON;
    return null;
};

// County yield multiplier — Phase 5.1 "Opole DNA" (GDD §3.1).
// Mirrors the `countyMod` switch inside game_logic.mo's calculateYieldPotential.
export const getCountyModifier = (county: string): number => {
    switch (county) {
        case 'Głubczyce': return 1.10; // optimal sandy-clay cherry belt
        case 'Opole': return 1.08;     // strong infrastructure, good soil
        case 'Namysłów': return 1.05;  // good conditions, slightly cooler
        default: return 1.0;
    }
};

// Water level modifier
export const getWaterModifier = (waterLevel: number): number => {
    if (waterLevel < 0.3) return 0.7;
    if (waterLevel > 0.8) return 0.85;
    return 1.0;
};

// Organic modifier
export const getOrganicModifier = (isOrganic: boolean): number => {
    return isOrganic ? 0.8 : 1.0;
};

// Weather yield impact
export const getWeatherYieldImpact = (weather: any, severity: number): number => {
    if (!weather) return 1.0;
    const type = Object.keys(weather)[0];

    switch (type) {
        case 'Sunny': return 1.0;
        case 'Rainy': return 0.95 - (severity * 0.1);
        case 'Frost': return 0.6 - (severity * 0.3);
        case 'Drought': return 0.7 - (severity * 0.2);
        case 'Heatwave': return 0.8 - (severity * 0.15);
        case 'Flood': return 0.4 - (severity * 0.4);
        case 'PestOutbreak': return 0.8 - (severity * 0.3);
        case 'DiseaseOutbreak': return 0.7 - (severity * 0.25);
        default: return 1.0;
    }
};

// Labor yield multiplier (mirror of hiring_logic.mo)
export const getLaborYieldMultiplier = (labor: any): number => {
    if (!labor) return 0.8; // Fallback to Emergency
    const type = Object.keys(labor)[0];

    switch (type) {
        case 'Village': return 0.9;
        case 'Standard': return 1.0;
        case 'City': return 1.1;
        case 'Emergency': return 0.8;
        default: return 0.8;
    }
};

/**
 * Calculates the full yield breakdown for a parcel.
 */
export const calculateYieldBreakdown = (
    parcel: CherryParcel,
    infrastructure: Infrastructure[] = [],
    weather: any = null,
    labor: any = null,
    fertilizerTypeMod: number = 1.0,
    // Plan 004 PR1: the parcel's tree cohorts (year planted, count) and the farm's season number,
    // for the cohort ages. Omitted: every planted tree is a legacy tree aged by `parcel.treeAge`.
    cohorts: ReadonlyArray<readonly [number, number]> = [],
    seasonNumber: number = 0
): YieldBreakdown & { adjustedYield: number; weatherMod: number; laborMod: number } => {
    const baseYield = 25.0; // tons/ha
    const soilMod = getSoilModifier(parcel.soilType);
    const phMod = getPhModifier(parcel.pH);
    const fertilityMod = Number(parcel.fertility);
    const infraMod = getInfraModifier(infrastructure);
    const waterMod = getWaterModifier(parcel.waterLevel);
    const organicMod = getOrganicModifier(parcel.isOrganic);
    // Plan 004 PR1 (GEO-05 / GEO-07): the parcel-level age term is replaced, in the same position,
    // by the density factor of the mature-equivalent trees per hectare. `ageMod` keeps its name for
    // the UI; it now carries that factor (0 when no tree bears yet, 1.0 at 100/ha, 1.5 at 400/ha).
    const cohortTrees = cohorts.reduce((sum, [, count]) => sum + count, 0);
    const legacyTrees = Math.max(0, Number(parcel.plantedTrees) - cohortTrees);
    const meq = matureEquivalentTrees(legacyTrees, Number(parcel.treeAge), cohorts, seasonNumber);
    const ageMod = meq <= 0 || Number(parcel.size) <= 0 ? 0 : treeDensityFactor(meq / Number(parcel.size));
    const countyMod = getCountyModifier(parcel.region.county);

    // fertilizerTypeMod appended at the end of the chain, after countyMod —
    // same position as the Motoko `calculateYieldPotential`. Defaults to 1.0
    // (unfertilized / unknown type), so every existing call site is unchanged.
    const totalYieldTons =
        baseYield * soilMod * phMod * fertilityMod * infraMod * waterMod * organicMod * ageMod * countyMod * fertilizerTypeMod;

    // Per-hectare kg, for display only.
    const totalYieldKg = totalYieldTons * 1000;

    // Motoko computes `(tons * size) * 1000.0`, NOT `(tons * 1000) * size`.
    // f64 multiplication is not associative, so the operand order is kept
    // identical here — otherwise the two can land on either side of an integer
    // boundary once the backend truncates via `Float.toInt`.
    const parcelYield = totalYieldTons * Number(parcel.size) * 1000;

    // Weather and Labor impacts (calculated during harvesting)
    const weatherMod = weather ? getWeatherYieldImpact(weather.weather, weather.severity) : 1.0;
    const laborMod = getLaborYieldMultiplier(labor);
    const adjustedYield = parcelYield * weatherMod * laborMod;

    return {
        baseYield,
        soilMod,
        phMod,
        fertilityMod,
        infraMod,
        waterMod,
        organicMod,
        ageMod,
        countyMod,
        fertilizerTypeMod,
        weatherMod,
        laborMod,
        totalYield: totalYieldKg,
        parcelYield,
        adjustedYield
    };
};

// ---------------------------------------------------------------------------
// Winter spoilage (ECON-05 documented it, ECON-12 extends it to organic stock).
// Mirrors the block in main.mo's season advance, StorageLogic.calculateSpoilage
// and HiringLogic.getHandlingQuality. It fires once a year, entering Winter, and
// hits conventional AND organic cherries at the same rate.
// docs/game-design/economy/spoilage-rates.md has the table.
// ---------------------------------------------------------------------------

/** HiringLogic.getHandlingQuality — unhired defaults to the worst case (70), not neutral. */
const HANDLING_QUALITY: Record<string, number> = { Village: 80, Standard: 100, City: 120, Emergency: 70 };

/** `labor` is the Candid opt: `[]` or `[{ Standard: null }]` (also accepts the bare variant). */
export const getHandlingQuality = (labor: unknown): number => {
    const variant = Array.isArray(labor) ? labor[0] : labor;
    const key = variant && typeof variant === 'object' ? Object.keys(variant)[0] : undefined;
    return (key && HANDLING_QUALITY[key]) || 70;
};

/** Best storage owned: Cold Storage 2%, Warehouse 8%, none 15% — independent of array order. */
export const getSpoilageBaseRate = (infrastructure: Infrastructure[]): number => {
    let baseRate = 15;
    for (const infra of infrastructure) {
        const type = Object.keys(infra.infraType)[0];
        if (type === 'ColdStorage') baseRate = 2;
        else if (type === 'Warehouse' && baseRate > 5) baseRate = 8;
    }
    return baseRate;
};

/** StorageLogic.calculateSpoilage: `baseRate * 100 / handlingQuality`, integer division. */
export const getSpoilagePercent = (infrastructure: Infrastructure[], labor: unknown): number =>
    Math.floor((getSpoilageBaseRate(infrastructure) * 100) / getHandlingQuality(labor));

/** Motoko: `spoiled = kg * rate / 100` (Nat division); stock never goes below zero. */
export const applySpoilage = (kg: bigint, percent: number): bigint => {
    const spoiled = (kg * BigInt(percent)) / 100n;
    return kg >= spoiled ? kg - spoiled : 0n;
};

/**
 * Warehouse capacity in kg for a given warehouse level. A frontend convention
 * with no backend counterpart: the canister has no storage-capacity concept.
 * The orchard silo and the Action Dock's Reserves meter both read it, so for
 * the same stock they agree.
 */
export const maxStorageCapacity = (warehouseLevel: number): number => (warehouseLevel + 1) * 10000;

/**
 * ECON-25: what a harvest does to the storage. Mirrors `harvestCherries` in main.mo: only what fits
 * is picked (`taken`), the rest stays on the tree and is lost (`lost`); no free room at all means the
 * canister rejects the harvest (`rejected`).
 */
export const harvestOutcome = (producedKg: number, storedKg: number, capacityKg: number): { taken: number; lost: number; free: number; rejected: boolean } => {
    const free = Math.max(0, capacityKg - storedKg);
    if (free === 0) return { taken: 0, lost: producedKg, free, rejected: true };
    const taken = Math.min(producedKg, free);
    return { taken, lost: producedKg - taken, free, rejected: false };
};

/**
 * Parcels that would still yield cherries but were not harvested this season. Used by the
 * Next Phase warning: a harvest can only be collected in the Harvest phase, so leaving it
 * with a non-zero count loses that harvest. A parcel with no trees, one already harvested
 * this season, or one whose yield is 0 does not count.
 */
export const countUnharvestedParcels = (
    parcels: CherryParcel[],
    infrastructure: Infrastructure[],
    seasonNumber: bigint,
    cohortsById: Record<string, ReadonlyArray<readonly [number, number]>> = {},
): number =>
    parcels.filter(p =>
        Number(p.plantedTrees) > 0 &&
        p.lastHarvest !== seasonNumber &&
        calculateYieldBreakdown(p, infrastructure, null, null, 1.0, cohortsById[p.id] ?? [], Number(seasonNumber)).parcelYield > 0,
    ).length;

// The organic application (ECON-22 follow-up): what the player agrees to when pressing Organic.
// Mirrors `startOrganicConversion` (the 5,000 PLN fee) and `calculateVariableCosts` in game_logic.mo
// (fertilizer 1,500 -> 3,000 and plant protection 1,000 -> 2,000 PLN per hectare per year, plus a
// yearly certification overhead by total area that is paid once for the whole farm).
export const ORGANIC_APPLICATION_FEE = 5_000;

export const organicCertificationOverhead = (totalAreaHa: number): number =>
    totalAreaHa < 5 ? 1_500 : totalAreaHa < 20 ? 1_800 : totalAreaHa < 50 ? 2_090 : 2_500;

/** Extra yearly running cost of converting a parcel, in PLN: inputs per hectare plus the overhead if the farm has no organic parcel yet. */
export const organicExtraAnnualCost = (parcelSizeHa: number, totalAreaHa: number, farmAlreadyOrganic: boolean): number =>
    Math.trunc(parcelSizeHa * (3_000 - 1_500)) + Math.trunc(parcelSizeHa * (2_000 - 1_000)) +
    (farmAlreadyOrganic ? 0 : organicCertificationOverhead(totalAreaHa));

// ---------------------------------------------------------------------------
// What the orchard UI says about a parcel's trees (plan 004 PR2).
// ---------------------------------------------------------------------------
export interface ParcelTreeSummary {
    total: number;
    /** Trees at full crop (age 3 to 40). With `young` they add up to the live trees: nothing is counted twice. */
    mature: number;
    /** Trees that bear fruit now (age 1 to 40, any share of a full crop); the young ones of age 1 and 2 are included. */
    bearing: number;
    /** Trees younger than 3 years: bearing less than a full crop, or not yet. */
    young: number;
    /** Years until the youngest tree reaches a full crop (0 when none is young). */
    yearsToFull: number;
    /** Mature-equivalent trees (what the yield formula uses). */
    meq: number;
}

/** Legacy trees (planted but in no cohort) are aged by `parcel.treeAge`, each cohort by its year planted. */
export const parcelTreeSummary = (
    parcel: CherryParcel,
    cohorts: ReadonlyArray<readonly [number, number]>,
    seasonNumber: number,
): ParcelTreeSummary => {
    const total = Number(parcel.plantedTrees);
    const cohortTrees = cohorts.reduce((sum, [, count]) => sum + count, 0);
    const legacy = Math.max(0, total - cohortTrees);
    const groups: Array<{ count: number; age: number }> = [
        { count: legacy, age: Number(parcel.treeAge) },
        ...cohorts.map(([year, count]) => ({ count, age: treeCohortAge(seasonNumber, year) })),
    ].filter((g) => g.count > 0);
    let mature = 0;
    let bearing = 0;
    let young = 0;
    let yearsToFull = 0;
    for (const g of groups) {
        if (g.age >= 3 && g.age <= 40) mature += g.count;
        if (g.age >= 1 && g.age <= 40) bearing += g.count;
        if (g.age < 3) {
            young += g.count;
            yearsToFull = Math.max(yearsToFull, 3 - g.age);
        }
    }
    return { total, mature, bearing, young, yearsToFull, meq: matureEquivalentTrees(legacy, Number(parcel.treeAge), cohorts, seasonNumber) };
};

/**
 * Potential kg (before weather and labour) of this parcel's harvest in each of the next four years,
 * if `extraTrees` more are planted now. Year 0 is this year's Summer harvest. The legacy trees age
 * a year per row, the cohorts by their year planted.
 */
export const plantingPreview = (
    parcel: CherryParcel,
    cohorts: ReadonlyArray<readonly [number, number]>,
    seasonNumber: number,
    extraTrees: number,
    infrastructure: Infrastructure[] = [],
): Array<{ yearsAhead: number; kg: number }> => {
    const yearNow = Math.floor(seasonNumber / 4);
    const withNew: ReadonlyArray<readonly [number, number]> = extraTrees > 0
        ? cohorts.some(([y]) => y === yearNow)
            ? cohorts.map(([y, c]): readonly [number, number] => (y === yearNow ? [y, c + extraTrees] : [y, c]))
            : [...cohorts, [yearNow, extraTrees] as const]
        : cohorts;
    return [0, 1, 2, 3].map((yearsAhead) => {
        const aged = { ...parcel, plantedTrees: parcel.plantedTrees + BigInt(extraTrees), treeAge: parcel.treeAge + BigInt(yearsAhead) } as CherryParcel;
        const kg = calculateYieldBreakdown(aged, infrastructure, null, null, 1.0, withNew, seasonNumber + 4 * yearsAhead).parcelYield;
        return { yearsAhead, kg: Math.trunc(kg) };
    });
};

/**
 * Where a parcel is on the way to its organic certificate, for the orchard info box. A conversion
 * started in season N is certified at the end of season N + 7 (the 2-year rule of `ECON-24`), so the
 * first organic harvest is the first Summer (season = 2 mod 4) from season N + 8 on.
 * Returns null for a parcel that is not converting (conventional, or already certified).
 */
export interface OrganicConversionStatus {
    /** Which of the 8 conversion seasons the farm is in (1..8). */
    seasonOfEight: number;
    /** Season changes until the parcel is certified (1 in the last conversion season). */
    seasonsLeft: number;
    /** The Summer season number of the first organic harvest, and its year (1 = the first year of play). */
    firstOrganicHarvestSeason: number;
    firstOrganicHarvestYear: number;
}

export const organicConversionStatus = (parcel: CherryParcel, seasonNumber: number): OrganicConversionStatus | null => {
    const seasonOfEight = organicConversionSeasonNumber(parcel, seasonNumber);
    if (seasonOfEight === null) return null;
    const certifiedFrom = Number(parcel.organicConversionSeason) + ORGANIC_CONVERSION_SEASONS; // first season that is certified
    const firstSummer = certifiedFrom + (((2 - (certifiedFrom % 4)) % 4) + 4) % 4;
    return {
        seasonOfEight,
        seasonsLeft: Math.max(1, certifiedFrom - seasonNumber),
        firstOrganicHarvestSeason: firstSummer,
        firstOrganicHarvestYear: Math.floor(firstSummer / 4) + 1,
    };
};
