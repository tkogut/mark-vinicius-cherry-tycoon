// Two-sector visual harness for ImperialOrchard.
//
// ImperialOrchard is fully prop-driven (sectorsCount === parcels.length), so a
// multi-sector orchard needs no backend, no auth and no canister — which is the
// only practical way to eyeball the inter-sector BRIDGE: the live test account
// owns a single parcel, and the bridge entity only exists when
// `s < sectorsCount - 1`.
//
// Dev-only: reached via `frontend/harness.html`, which is NOT in the production
// Vite build inputs. Run `npm run dev` and open /harness.html.
//
// Usage: /harness.html?sectors=2&season=Summer&trees=120

import React from 'react';
import { createRoot } from 'react-dom/client';
import { ImperialOrchard } from '../components/farm/ImperialOrchard';
import { parseBuildingsParam } from '../config/buildingSlots';
import '../index.css';

const params = new URLSearchParams(window.location.search);
const sectors = Math.max(1, Math.min(6, Number(params.get('sectors') ?? 2)));
const seasonName = params.get('season') ?? 'Summer';
const plantedTrees = Number(params.get('trees') ?? 140);
// The GAME phase the radial menu gates on (UX-12). Independent of `season`, which only drives the
// visuals. Default Growth: water and fertilize allowed, as the older specs assumed.
const gamePhase = params.get('phase') ?? 'Growth';
// ECON-01 (plan 03-07) Task 3: lets the fertilizer-type picker's D-02 organic
// warning be exercised through the radial-menu entry point in a real browser
// (e.g. /harness.html?organic=true).
const isOrganic = params.get('organic') === 'true';
// UX-14: ?buildings=warehouse:2,coldStorage:1,processingPlant:1,socialFacilities:1 — type:level pairs.
// Default none, so every older spec keeps the geometry it has today.
const buildingsParam = params.get('buildings') ?? '';
const buildingsConfig = parseBuildingsParam(buildingsParam);
// Plan 004 PR2: ?young=N makes N of each parcel's trees a cohort planted this year (not bearing yet).
// UX-16: ?aprons=off removes the lawns and roads, so a spec can prove they change nothing else.
const showAprons = params.get('aprons') !== 'off';
const youngTrees = Math.min(plantedTrees, Number(params.get('young') ?? 0));

/** Mock parcel matching the shape ImperialOrchard reads (id/size/plantedTrees/soil). */
const makeParcel = (i: number) => ({
    id: `harness-parcel-${i + 1}`,
    size: 0.5,
    plantedTrees: BigInt(plantedTrees),
    treeAge: 5n,
    quality: 0.8,
    humidity: 0.45 + i * 0.1,
    fertility: 0.55 + i * 0.05,
    isHarvested: false,
    isOrganic,
    // ?organic=true shows a parcel converting since season 1 (the harness is in season 3)
    organicCertified: false,
    organicConversionSeason: isOrganic ? 1n : 0n,
});

const parcels = Array.from({ length: sectors }, (_, i) => makeParcel(i));
const SEASON_NUMBER = 3; // year 0, so a cohort of year 0 is 0 years old
const cohortsById = youngTrees > 0
    ? Object.fromEntries(parcels.map((p) => [p.id, [[0, youngTrees]] as const]))
    : {};

const App = () => (
    <div style={{ width: '100vw', height: '100vh', background: '#140e0c' }}>
        <div style={{ position: 'fixed', top: 8, left: 8, zIndex: 9999, font: '12px monospace', color: '#C9A84C' }}>
            harness — sectors: {sectors} · season: {seasonName} · trees/parcel: {plantedTrees} · organic: {String(isOrganic)} · phase: {gamePhase} · buildings: {buildingsParam || 'none'}
        </div>
        <ImperialOrchard
            parcels={parcels}
            season={{ [seasonName]: null }}
            hiredLabor={[{ id: 'harness-helper', role: 'picker' }]}
            county="Opolski"
            onAction={(action, parcelId) => console.log('[harness] action', action, parcelId)}
            buildingsConfig={buildingsConfig}
            automationConfig={{ hasHarvesters: true, hasTractor: true, hasSprayer: true, hasPruner: true }}
            totalCherries={2400}
            maxCapacity={10000}
            seasonNumber={SEASON_NUMBER}
            cohortsById={cohortsById}
            supplies={{ fertilizers: 10, pesticides: 5, organicTreatments: 8 }}
            currentPhase={gamePhase}
            showAprons={showAprons}
        />
    </div>
);

createRoot(document.getElementById('root')!).render(<App />);
