import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useFarm } from '@/hooks/useFarm';
import { PlayerFarm, Season, SeasonPhase, WeatherEvent } from '@/declarations/backend.did';
import {
    calculateYieldBreakdown,
    getSpoilagePercent,
    applySpoilage,
    FERTILIZER_TYPES,
    getFertilizerBlock,
    getFertilizerCost,
    type FertilizerType,
    consumesOrganicTreatment,
    marketMultiplierFor,
    marketScaleFor,
    calculateRetailPrice,
    organicSaleKg,
    TREE_PLANTING_COST,
    harvestOutcome,
    maxStorageCapacity,
    calculateWholesalePrice,
    calculateAverageQualityScore,
    getSeasonSaleMultiplier,
    BASE_RETAIL_PRICE,
    BASE_SPOT_PRICE,
} from '@/lib/gameLogic';
import { addGuestCohort, getGuestCohorts } from '@/lib/guestCohorts';
import { useQueryClient } from '@tanstack/react-query';
import { FARM_QUERY_KEY } from '@/hooks/useFarm';

const GUEST_FARM_KEY = 'cherry_tycoon_guest_farm';

// Helper to create a starting guest farm
const createInitialGuestFarm = (): PlayerFarm => ({
    owner: {} as any, // Principal not needed for local
    playerId: "guest_" + Date.now(),
    playerName: "Guest Farmer",
    cash: 50000n,
    level: 1n,
    experience: 0n,
    reputation: 50n,
    ownedClubs: [],
    parcels: [{
        id: "guest_parcel_1",
        ownerId: "guest",
        region: {
            province: { Opolskie: null },
            county: "Opole",
            commune: "Opole",
            communeType: { Mixed: null },
            population: 128000n,
            marketSize: 0.8,
            laborCostMultiplier: 1.0,
        },
        soilType: { SandyClay: null },
        pH: 6.5,
        fertility: 0.7,
        permeability: 0.8,
        humidity: 0.6,
        size: 0.5,
        plantedTrees: 50n,
        treeAge: 5n,
        isOrganic: false,
        organicConversionSeason: 0n,
        organicCertified: false,
        lastHarvest: 0n,
        quality: 60n,
        waterLevel: 0.5,
        lastFertilized: 0n,
    }],
    infrastructure: [],
    inventory: {
        cherries: 0n,
        organicCherries: 0n,
        fertilizers: 10n,
        pesticides: 5n,
        organicTreatments: 10n,
    },
    hiredLabor: [],
    inputMarket: {
        fertilizerPrice: 50n,
        pesticidePrice: 120n,
        organicTreatmentPrice: 50n,
        year: 1n,
    },
    debt: 0n,
    activeInsurance: [],
    statistics: {
        totalHarvested: 0n,
        totalSold: 0n,
        totalRevenue: 0n,
        totalCosts: 0n,
        seasonsPlayed: 0n,
        bestYearlyProfit: 0n,
        averageYieldPerHa: 0.0,
        seasonalReports: [],
        yearlyReports: [],
    },
    currentSeason: { Spring: null },
    currentPhase: { Hiring: null },
    weather: [] as any,
    seasonNumber: 1n,
    lastActive: BigInt(Date.now()),
    lastAuctionResolutionSeason: 0n,
});

// Helper for generic mutations on local state
type Mutator<T> = (farm: PlayerFarm, args: T) => PlayerFarm;

export function useGuestFarm() {
    const { isAuthenticated } = useAuth();
    const realFarmOptions = useFarm();
    const queryClient = useQueryClient();

    // Local State
    const [localFarm, setLocalFarm] = useState<PlayerFarm | null>(null);

    // Load from LocalStorage on mount if not authenticated
    useEffect(() => {
        if (!isAuthenticated) {
            const saved = localStorage.getItem(GUEST_FARM_KEY);
            if (saved) {
                try {
                    // Need to revive BigInts
                    const parsed = JSON.parse(saved, (key, value) => {
                        if (typeof value === 'string' && /^\d+n$/.test(value)) {
                            return BigInt(value.slice(0, -1));
                        }
                        return value;
                    });
                    setLocalFarm(parsed);
                } catch (e) {
                    console.error("Failed to parse guest farm:", e);
                    setLocalFarm(createInitialGuestFarm());
                }
            } else {
                setLocalFarm(createInitialGuestFarm());
            }
        } else {
            // Once authenticated, clear local persistence to avoid confusion
            localStorage.removeItem(GUEST_FARM_KEY);
        }
    }, [isAuthenticated]);

    // Save to LocalStorage whenever localFarm changes
    useEffect(() => {
        if (!isAuthenticated && localFarm) {
            const serialized = JSON.stringify(localFarm, (key, value) =>
                typeof value === 'bigint' ? value.toString() + 'n' : value
            );
            localStorage.setItem(GUEST_FARM_KEY, serialized);
        }
    }, [localFarm, isAuthenticated]);

    // Local Mutation wrapper
    const mutateLocal = useCallback((updateFn: (draft: PlayerFarm) => PlayerFarm) => {
        setLocalFarm(prev => {
            if (!prev) return prev;
            return updateFn({ ...prev });
        });
        // Mock query invalidation for components relying on it implicitly (though they shouldn't)
        setTimeout(() => queryClient.invalidateQueries({ queryKey: FARM_QUERY_KEY }), 100);
    }, [queryClient]);

    // -------------------------------------------------------------
    // Mock Mutations (Mimicking backend logic for guest fallback)
    // -------------------------------------------------------------

    const mockPlantTrees = useCallback(async ({ parcelId, amount }: { parcelId: string; amount: number }) => {
        const f0 = localFarm;
        mutateLocal(f => {
            const pIdx = f.parcels.findIndex(p => p.id === parcelId);
            if (pIdx >= 0) {
                const cost = BigInt(amount * TREE_PLANTING_COST);
                if (f.cash >= cost) {
                    f.parcels[pIdx].plantedTrees += BigInt(amount);
                    f.cash -= cost;
                } else {
                    throw new Error("Insufficient funds");
                }
            }
            return f;
        });
        // Plan 004: the new trees are a cohort of their own, outside the updater (it must stay pure)
        if (f0 && amount > 0 && f0.cash >= BigInt(amount * TREE_PLANTING_COST)) {
            addGuestCohort(parcelId, Math.floor(Number(f0.seasonNumber) / 4), amount);
        }
        return "Trees planted";
    }, [localFarm, mutateLocal]);

    const mockWaterParcel = useCallback(async (parcelId: string) => {
        mutateLocal(f => {
            const pIdx = f.parcels.findIndex(p => p.id === parcelId);
            if (pIdx >= 0) {
                const cost = 200n;
                if (f.cash >= cost) {
                    f.parcels[pIdx].waterLevel = Math.min(1.0, f.parcels[pIdx].waterLevel + 0.3);
                    f.cash -= cost;
                } else {
                    throw new Error("Insufficient funds");
                }
            }
            return f;
        });
        return "Watered";
    }, [mutateLocal]);

    // ECON-REBALANCE: the canister's rules — unknown type refused, synthetic types
    // refused on organic / certified parcels, one application per parcel per
    // season, and the per-type cash cost. (The yield effect of the type is not
    // simulated in guest mode; only fertility moves, as before.)
    // Validated against `localFarm` BEFORE mutateLocal: an error thrown inside a
    // setState updater escapes into React's render, not into this promise, so the
    // player would get a crashed screen instead of a rejected action.
    const mockFertilizeParcel = useCallback(async ({ parcelId, fertilizerType }: { parcelId: string; fertilizerType: string }) => {
        if (!(FERTILIZER_TYPES as readonly string[]).includes(fertilizerType)) throw new Error("Invalid fertilizer type");
        const type = fertilizerType as FertilizerType;
        const current = localFarm?.parcels.find(p => p.id === parcelId);
        if (!localFarm || !current) throw new Error("Parcel not found");
        if (consumesOrganicTreatment(type)) {
            if (localFarm.inventory.organicTreatments <= 0n) throw new Error("No organic treatments in inventory");
        } else if (localFarm.inventory.fertilizers <= 0n) {
            throw new Error("No fertilizers in inventory");
        }
        const block = getFertilizerBlock(type, {
            organic: current.isOrganic || current.organicCertified,
            fertilizedThisSeason: current.lastFertilized === localFarm.seasonNumber,
        });
        if (block) throw new Error(block);

        const cost = BigInt(getFertilizerCost(type));
        mutateLocal(f => ({
            ...f,
            parcels: f.parcels.map(p => p.id !== parcelId ? p : {
                ...p,
                fertility: Math.min(1.0, p.fertility + 0.1),
                lastFertilized: f.seasonNumber,
            }),
            inventory: consumesOrganicTreatment(type)
                ? { ...f.inventory, organicTreatments: f.inventory.organicTreatments - 1n }
                : { ...f.inventory, fertilizers: f.inventory.fertilizers - 1n },
            cash: f.cash >= cost ? f.cash - cost : 0n,
        }));
        return "Fertilized";
    }, [localFarm, mutateLocal]);

    // ECON-21 PR2: the guest's market scale input and sold-this-season counter. Refs, so they last
    // for the session; a reload forgets them, which only favours the guest. Regional saturation
    // is not modelled for guests.
    const guestSold = useRef<{ season: bigint; kg: number } | null>(null);
    const guestHarvest = useRef<{ season: bigint; kg: number } | null>(null);
    const guestHarvestProduced = useRef<number>(0); // kg the trees produced (the market scale follows this, not what fit)
    const guestHarvestCap = useRef<number | null>(null); // kg that fit in the storage for the harvest in flight (ECON-25)

    const mockHarvestCherries = useCallback(async (parcelId: string) => {
        // Plan 004: a parcel with no bearing tree is rejected, as the canister does, before any state changes
        const f0 = localFarm;
        const parcel0 = f0?.parcels.find(p => p.id === parcelId);
        if (f0 && parcel0) {
            const preview = calculateYieldBreakdown(parcel0, f0.infrastructure, null, null, 1.0, getGuestCohorts(parcelId), Number(f0.seasonNumber));
            if (preview.parcelYield <= 0) throw new Error("No bearing trees: young trees bear from next season, or the trees have died (over 40 years).");
            // ECON-25: only what fits in the storage is picked; a full storage rejects the harvest
            const outcome = harvestOutcome(Math.floor(preview.parcelYield), Number(f0.inventory.cherries + f0.inventory.organicCherries),
                maxStorageCapacity(f0.infrastructure.reduce((lvl, i) => ('Warehouse' in i.infraType ? Math.max(lvl, Number(i.level)) : lvl), 0)));
            if (outcome.rejected) throw new Error("Storage is full. Sell cherries or enlarge the warehouse before harvesting.");
            guestHarvestCap.current = outcome.taken;
            guestHarvestProduced.current = Math.floor(preview.parcelYield);
        }
        let harvestedAmount = 0n;
        mutateLocal(f => {
            const pIdx = f.parcels.findIndex(p => p.id === parcelId);
            if (pIdx >= 0) {
                const yieldBreakdown = calculateYieldBreakdown(f.parcels[pIdx], f.infrastructure, null, null, 1.0, getGuestCohorts(parcelId), Number(f.seasonNumber));
                harvestedAmount = BigInt(Math.min(Math.floor(yieldBreakdown.parcelYield), guestHarvestCap.current ?? Math.floor(yieldBreakdown.parcelYield)));
                if (f.parcels[pIdx].organicCertified) {
                    f.inventory.organicCherries += harvestedAmount;
                } else {
                    f.inventory.cherries += harvestedAmount;
                }
                f.parcels[pIdx].lastHarvest = f.seasonNumber;
            }
            return f;
        });
        // ECON-21 PR2: the latest harvest sets the guest's market scale, as in the canister.
        // Outside the updater: a setState updater can run twice and must stay pure.
        if (localFarm && harvestedAmount > 0n) {
            const prev = guestHarvest.current;
            guestHarvest.current = {
                season: localFarm.seasonNumber,
                kg: (prev && prev.season === localFarm.seasonNumber ? prev.kg : 0) + (guestHarvestProduced.current || Number(harvestedAmount)),
            };
        }
        return harvestedAmount;
    }, [localFarm, mutateLocal]);

    const mockCutAndPrune = useCallback(async (parcelId: string) => {
        mutateLocal(f => {
            // Mock empty maintenance log
            return f;
        });
        return "Pruned";
    }, [mutateLocal]);

    const mockAdvancePhase = useCallback(async () => {
        mutateLocal(f => {
            const phaseTypes = ['Hiring', 'Procurement', 'Investment', 'Growth', 'Harvest', 'Market', 'Storage', 'CutAndPrune', 'Maintenance', 'Planning'];
            const seasonMap: Record<string, string> = {
                Hiring: 'Spring', Procurement: 'Spring', Investment: 'Spring',
                Growth: 'Summer', Harvest: 'Summer',
                Market: 'Autumn', Storage: 'Autumn',
                CutAndPrune: 'Winter', Maintenance: 'Winter', Planning: 'Winter'
            };
            const currentPhaseName = Object.keys(f.currentPhase)[0];
            const currentIndex = phaseTypes.indexOf(currentPhaseName);

            if (currentPhaseName === 'Planning') {
                f.currentPhase = { 'Hiring': null } as any;
                f.currentSeason = { 'Spring': null } as any;
                f.seasonNumber += 1n;
            } else if (currentIndex >= 0 && currentIndex < phaseTypes.length - 1) {
                const nextPhase = phaseTypes[currentIndex + 1];
                // ECON-12: entering Winter rots conventional AND organic stock at the same
                // rate (guest mode had no spoilage at all before this).
                if ('Autumn' in f.currentSeason && seasonMap[nextPhase] === 'Winter') {
                    const percent = getSpoilagePercent(f.infrastructure, f.hiredLabor);
                    f.inventory = {
                        ...f.inventory,
                        cherries: applySpoilage(f.inventory.cherries, percent),
                        organicCherries: applySpoilage(f.inventory.organicCherries, percent),
                    };
                }
                f.currentPhase = { [nextPhase]: null } as any;
                f.currentSeason = { [seasonMap[nextPhase]]: null } as any;
            }
            return f;
        });
        return "Phase advanced";
    }, [mutateLocal]);

    // Guests are priced by the same functions the canister uses (market scale from the latest
    // harvest, sold-this-season counter, integrated multiplier). Validated and priced from
    // `localFarm` BEFORE mutateLocal so the updater stays pure.
    const mockSellCherries = useCallback(async ({ amount, marketType }: { amount: number; marketType?: 'retail' | 'wholesale' }) => {
        const quantity = Math.floor(amount);
        const f0 = localFarm;
        if (!f0 || quantity <= 0 || f0.inventory.cherries + f0.inventory.organicCherries < BigInt(quantity)) return 0n;

        const soldBefore = guestSold.current && guestSold.current.season === f0.seasonNumber ? guestSold.current.kg : 0;
        const k = marketScaleFor(guestHarvest.current ? guestHarvest.current.kg : null);
        const marketMult = marketMultiplierFor(f0.currentSeason, Number(f0.seasonNumber), quantity, soldBefore, k);
        const quality = calculateAverageQualityScore(f0.parcels, f0.infrastructure);
        const seasonMult = getSeasonSaleMultiplier(f0.currentSeason);
        const organicKg = organicSaleKg(marketType === 'retail' ? 'retail' : 'wholesale', quantity, Number(f0.inventory.organicCherries));
        const unitPrice = marketType === 'retail'
            ? calculateRetailPrice(BASE_RETAIL_PRICE, f0.parcels.length > 0 ? Number(f0.parcels[0].region.marketSize) : 0.8, quality, organicKg / quantity, 1.0, seasonMult)
            : calculateWholesalePrice(BASE_SPOT_PRICE, quantity, quality, 1.0, seasonMult, f0.infrastructure.some(i => 'ProcessingFacility' in i.infraType));
        const revenue = BigInt(Math.max(quantity, Math.floor(unitPrice * marketMult * quantity))); // floor: 1 PLN/kg, as in main.mo

        mutateLocal(f => {
            // ECON-22: the organic kg that carried the premium go first, then conventional kg
            let remaining = BigInt(quantity);
            let organic = f.inventory.organicCherries - BigInt(organicKg);
            remaining -= BigInt(organicKg);
            let regular = f.inventory.cherries;
            const takeRegular = regular >= remaining ? remaining : regular;
            regular -= takeRegular; remaining -= takeRegular; organic -= remaining;
            f.inventory = { ...f.inventory, cherries: regular, organicCherries: organic };
            f.cash += revenue;
            return f;
        });
        guestSold.current = { season: f0.seasonNumber, kg: soldBefore + quantity };
        return revenue;
    }, [localFarm, mutateLocal]);

    const mockHireLabor = useCallback(async (laborChoice: string) => {
        let upfrontCost = 0n;
        mutateLocal(f => {
            if (f.currentPhase && !('Hiring' in f.currentPhase)) {
                throw new Error("Labor can only be hired during the Hiring phase");
            }
            if (f.hiredLabor && f.hiredLabor.length > 0) {
                throw new Error("Labor contract already secured");
            }

            let laborTypeOpt: any = [];
            switch (laborChoice) {
                case "Village": upfrontCost = 500n; laborTypeOpt = [{ Village: null }]; break;
                case "Standard": upfrontCost = 1500n; laborTypeOpt = [{ Standard: null }]; break;
                case "City": upfrontCost = 3000n; laborTypeOpt = [{ City: null }]; break;
                default: throw new Error("Invalid labor type");
            }

            if (f.cash < upfrontCost) {
                throw new Error("Insufficient funds");
            }

            f.cash -= upfrontCost;
            f.hiredLabor = laborTypeOpt;

            return f;
        });
        return `Successfully hired ${laborChoice} labor for ${upfrontCost} PLN upfront.`;
    }, [mutateLocal]);

    const mockBuySupplies = useCallback(async ({ supplyType, amount }: { supplyType: string, amount: number }) => {
        let totalCost = 0n;
        mutateLocal(f => {
            if (f.currentPhase && !('Procurement' in f.currentPhase)) {
                throw new Error("Supplies can only be bought during the Procurement phase");
            }

            let price = 0n;
            switch (supplyType) {
                case "fertilizer": price = f.inputMarket.fertilizerPrice; break;
                case "pesticide": price = f.inputMarket.pesticidePrice; break;
                case "organicTreatment": price = f.inputMarket.organicTreatmentPrice; break;
                default: throw new Error("Invalid supply type");
            }

            totalCost = price * BigInt(amount);

            if (f.cash < totalCost) {
                throw new Error("Insufficient funds");
            }

            f.cash -= totalCost;

            if (supplyType === "fertilizer") f.inventory.fertilizers += BigInt(amount);
            if (supplyType === "pesticide") f.inventory.pesticides += BigInt(amount);
            if (supplyType === "organicTreatment") f.inventory.organicTreatments += BigInt(amount);

            return f;
        });
        return `Successfully purchased ${amount} units of ${supplyType} for ${totalCost} PLN.`;
    }, [mutateLocal]);

    // Determine which interface to expose
    if (isAuthenticated) {
        return realFarmOptions;
    }

    const mockMutation = (fn: any) => ({
        mutate: fn,
        mutateAsync: fn,
        isPending: false,
        isSuccess: false,
        isError: false,
        error: null,
        data: undefined,
        status: 'idle' as const,
        variables: undefined,
        context: undefined,
        reset: () => { },
    });

    // Return mocked interface for guests
    return {
        farm: localFarm,
        isLoading: false,
        isError: false,
        error: null,
        refetch: async () => { }, // No-op locally
        plant: mockMutation(mockPlantTrees) as any,
        water: mockMutation(mockWaterParcel) as any,
        fertilize: mockMutation(mockFertilizeParcel) as any,
        buyParcel: mockMutation(async () => { }) as any, // Complex, leave empty for guest
        harvest: mockMutation(mockHarvestCherries) as any,
        cutAndPrune: mockMutation(mockCutAndPrune) as any,
        // Guests have no canister, so there is nothing to service. The
        // Maintenance card is gated on isAuthenticated anyway; this exists so a
        // guest can never reach an undefined mutation (MAINT-01).
        inspectAndRepair: mockMutation(async () => { }) as typeof realFarmOptions.inspectAndRepair,
        sellCherries: mockMutation(mockSellCherries) as any,
        advancePhase: mockMutation(mockAdvancePhase) as any,
        startOrganicConversion: mockMutation(async () => { }) as any,
        upgradeInfrastructure: mockMutation(async () => { }) as any,
        hireLabor: mockMutation(mockHireLabor) as any,
        buySupplies: mockMutation(mockBuySupplies) as any,
    };
}

export function useGuestYearlyInsights() {
    const { isAuthenticated } = useAuth();
    // Real insights query happens outside this hook usually, but we can provide a mock wrapper.
    // If not authenticated, return static text.
    return {
        data: isAuthenticated ? undefined : ["Patience, Governor. The engines of analysis require at least one full Winter to complete their calculations."],
        isLoading: false,
        isError: false,
    };
}
