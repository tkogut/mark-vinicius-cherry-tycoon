// Visual harness for the Market Board (ECON-21 PR3) — the real component with numbers
// built by the same gameLogic.ts functions the Sell modal uses, no canister needed.
// Dev-only: reached via frontend/market-board-harness.html, which is not a production
// build input. Open /market-board-harness.html?season=Autumn&seasonNumber=3&q=7000&sold=0&k=7000&exact=true
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MarketBoard } from '../components/farm/modals/MarketBoard';
import {
    integratedMarketMultiplier,
    marketAISupplyBreakdown,
    marketBaselineKg,
    marketDemandKg,
} from '../lib/gameLogic';
import '../index.css';

const params = new URLSearchParams(window.location.search);
const seasonName = params.get('season') ?? 'Autumn';
const seasonNumber = Number(params.get('seasonNumber') ?? 3);
const quantity = Number(params.get('q') ?? 7000);
const sold = Number(params.get('sold') ?? 0);
const k = Number(params.get('k') ?? 7000);
const season = { [seasonName]: null } as never;

const ai = marketAISupplyBreakdown(season, seasonNumber, k);
const baselineKg = marketBaselineKg(k);
const demandKg = marketDemandKg(season, k);
const aiTotal = ai.marek + ai.kasia + ai.hans;

createRoot(document.getElementById('root')!).render(
    <div className="min-h-screen bg-slate-950 p-6 text-slate-100">
        <p className="mb-3 text-xs text-slate-500">harness — Market Board ({seasonName}, K {k} kg)</p>
        <div className="max-w-[606px]">
            <MarketBoard
                exact={params.get('exact') !== 'false'}
                season={seasonName}
                quantityKg={quantity}
                soldThisSeasonKg={sold}
                marketScaleKg={k}
                demandKg={demandKg}
                baselineKg={baselineKg}
                aiKg={ai}
                baseUnitPrice={Number(params.get('base') ?? 14.77)}
                averageMultiplier={integratedMarketMultiplier(sold, quantity, aiTotal, baselineKg, demandKg)}
            />
        </div>
    </div>,
);
