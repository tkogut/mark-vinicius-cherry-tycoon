import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { getGuestCohorts, type TreeCohortTuple } from '@/lib/guestCohorts';
import type { CherryParcel } from '@/declarations/backend.did';

/**
 * Each parcel's tree cohorts (year planted, count) keyed by parcel id (plan 004 PR2), from the
 * canister's `getParcelCohorts` when signed in and from the session store for guests. The query
 * key carries `plantedTrees`, so a planting refetches. A parcel whose query has not answered yet
 * maps to no cohorts (every planted tree then counts as a legacy tree, the pre-plan behaviour).
 */
export function useParcelCohortsMap(parcels: CherryParcel[]): Record<string, TreeCohortTuple[]> {
    const { backendActor, isAuthenticated } = useAuth();

    const queries = useQueries({
        queries: parcels.map((p) => ({
            queryKey: ['parcelCohorts', p.id, p.plantedTrees.toString()],
            queryFn: async (): Promise<TreeCohortTuple[]> => {
                if (!backendActor) throw new Error('Not authenticated');
                const result = await backendActor.getParcelCohorts(p.id);
                if ('Err' in result) throw new Error(JSON.stringify(result.Err));
                return result.Ok.cohorts.map((c): TreeCohortTuple => [Number(c.yearPlanted), Number(c.count)]);
            },
            enabled: !!backendActor && isAuthenticated,
            staleTime: 60_000,
            retry: false,
        })),
    });

    const signature = queries.map((q) => JSON.stringify(q.data ?? null)).join('|');
    return useMemo(() => {
        const map: Record<string, TreeCohortTuple[]> = {};
        parcels.forEach((p, i) => {
            map[p.id] = isAuthenticated ? (queries[i]?.data ?? []) : getGuestCohorts(p.id);
        });
        return map;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [parcels, isAuthenticated, signature]);
}
