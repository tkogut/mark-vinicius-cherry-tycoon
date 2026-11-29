// Plan 004 PR2: the guest's tree cohorts (year planted, count) per parcel. Guests have no
// canister, so, like the guest's market counters, they live for the session (a reload forgets
// them, which only favours the guest). Read during render by `useParcelCohortsMap`.
export type TreeCohortTuple = [yearPlanted: number, count: number];

const store = new Map<string, TreeCohortTuple[]>();

export const addGuestCohort = (parcelId: string, yearPlanted: number, count: number): void => {
    const existing = store.get(parcelId) ?? [];
    const merged = existing.some(([y]) => y === yearPlanted)
        ? existing.map(([y, c]): TreeCohortTuple => (y === yearPlanted ? [y, c + count] : [y, c]))
        : [...existing, [yearPlanted, count] as TreeCohortTuple];
    store.set(parcelId, merged);
};

export const getGuestCohorts = (parcelId: string): TreeCohortTuple[] => store.get(parcelId) ?? [];

export const resetGuestCohorts = (): void => store.clear();
