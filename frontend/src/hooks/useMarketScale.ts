import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { useFarm } from '@/hooks/useFarm';

/**
 * The signed-in player's market scale K in kg (ECON-21): what the canister's `quoteSale`
 * reports for a 0 kg quote. Refetched after every harvest (the key carries `totalHarvested`).
 * Undefined for guests and while loading; callers then fall back to the initial scale.
 */
export function useMarketScale() {
    const { backendActor } = useAuth();
    const { farm } = useFarm();
    const harvested = farm ? farm.statistics.totalHarvested.toString() : '0';

    return useQuery({
        queryKey: ['marketScale', harvested],
        queryFn: async (): Promise<number> => {
            if (!backendActor) throw new Error('Not authenticated');
            const result = await backendActor.quoteSale(0n, 'retail');
            if ('Ok' in result) return Number(result.Ok.marketScaleKg);
            throw new Error(JSON.stringify(result.Err));
        },
        enabled: !!backendActor && !!farm,
        staleTime: 30_000,
        retry: false,
    });
}
