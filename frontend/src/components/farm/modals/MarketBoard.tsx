import React from 'react';
import { marginalMarketMultiplier, PRICE_FLOOR_MULT, PRICE_CEILING_MULT } from '@/lib/gameLogic';

// ECON-21 PR3 — the Market Board: every number the market multiplier is made of, so a
// player can see why a sale pays what it pays (the owner's transparency requirement).
// Pure presentation: the Sell modal hands it the canister's quote when there is one
// (exact) and the `gameLogic.ts` mirror otherwise (guests, loading: an estimate).

export interface MarketBoardProps {
    /** True when the numbers come from the canister's quoteSale; false for the local estimate. */
    exact: boolean;
    season: string;
    quantityKg: number;
    soldThisSeasonKg: number;
    marketScaleKg: number;
    demandKg: number;
    baselineKg: number;
    aiKg: { marek: number; kasia: number; hans: number };
    /** Unit price per kg before the market multiplier (base x market size x quality x organic x season x saturation). */
    baseUnitPrice: number;
    averageMultiplier: number;
}

const kg = (n: number) => `${Math.round(n).toLocaleString('en-US')} kg`;
const pln = (n: number) => `${n.toFixed(2)} PLN/kg`;

const W = 260;
const H = 84;

export const MarketBoard: React.FC<MarketBoardProps> = ({
    exact, season, quantityKg, soldThisSeasonKg, marketScaleKg, demandKg, baselineKg, aiKg, baseUnitPrice, averageMultiplier,
}) => {
    const aiTotal = aiKg.marek + aiKg.kasia + aiKg.hans;
    const m = (x: number) => marginalMarketMultiplier(x, aiTotal, baselineKg, demandKg);
    const endX = soldThisSeasonKg + quantityKg;
    const firstKgPrice = baseUnitPrice * m(soldThisSeasonKg);
    const nextKgPrice = baseUnitPrice * m(endX);
    const averagePrice = baseUnitPrice * averageMultiplier;

    // Curve: price per kg against the player's cumulative kg this season.
    const xMax = Math.max(marketScaleKg, endX * 1.3, 1);
    const yMax = PRICE_CEILING_MULT * baseUnitPrice;
    const px = (x: number) => (x / xMax) * W;
    const py = (price: number) => H - (price / (yMax || 1)) * H;
    const points = Array.from({ length: 41 }, (_, i) => {
        const x = (i / 40) * xMax;
        return `${px(x).toFixed(1)},${py(baseUnitPrice * m(x)).toFixed(1)}`;
    }).join(' ');

    return (
        <section aria-label="Market Board" data-market-board data-exact={exact} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3 text-xs">
            <header className="flex items-center justify-between">
                <h3 className="uppercase tracking-wider font-semibold text-slate-400">Market Board · {season}</h3>
                <span className={exact ? 'text-[var(--emerald-glow)]' : 'text-slate-500'} data-board-source>
                    {exact ? 'Exact quote from the server' : 'Estimate'}
                </span>
            </header>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
                <span className="text-slate-400">Season demand</span>
                <span className="text-right text-slate-200" data-board="demand">{kg(demandKg)}</span>
                <span className="text-slate-400">Marek (AI)</span>
                <span className="text-right text-slate-200" data-board="ai-marek">{kg(aiKg.marek)}</span>
                <span className="text-slate-400">Kasia (AI)</span>
                <span className="text-right text-slate-200" data-board="ai-kasia">{kg(aiKg.kasia)}</span>
                <span className="text-slate-400">Hans (AI)</span>
                <span className="text-right text-slate-200" data-board="ai-hans">{kg(aiKg.hans)}</span>
                <span className="text-slate-400">Local baseline</span>
                <span className="text-right text-slate-200" data-board="baseline">{kg(baselineKg)}</span>
                <span className="text-slate-400">You, already sold this season</span>
                <span className="text-right text-slate-200" data-board="sold">{kg(soldThisSeasonKg)}</span>
                <span className="text-slate-400">Your market scale</span>
                <span className="text-right text-slate-200" data-board="scale">{kg(marketScaleKg)}</span>
            </div>

            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full h-20" role="img" aria-label="Price per kg against the kg you sell this season">
                <rect x={px(soldThisSeasonKg)} y={0} width={Math.max(1, px(endX) - px(soldThisSeasonKg))} height={H} fill="var(--emerald-glow)" opacity={0.18} />
                <line x1={0} x2={W} y1={py(baseUnitPrice * PRICE_FLOOR_MULT)} y2={py(baseUnitPrice * PRICE_FLOOR_MULT)} stroke="var(--brass-primary)" strokeOpacity={0.4} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
                <polyline points={points} fill="none" stroke="var(--brass-primary)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
            </svg>
            <div className="flex justify-between text-[10px] text-slate-500 tabular-nums -mt-2" data-board="axis">
                <span>0 kg sold this season</span>
                <span>{kg(xMax)}</span>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1 tabular-nums">
                <span className="text-slate-400">First kg of this sale</span>
                <span className="text-right text-slate-200" data-board="first-kg">{pln(firstKgPrice)}</span>
                <span className="text-slate-400">Average for this sale</span>
                <span className="text-right font-semibold text-white" data-board="average">{pln(averagePrice)}</span>
                <span className="text-slate-400">Price of the next kg after it</span>
                <span className="text-right text-slate-200" data-board="next-kg">{pln(nextKgPrice)}</span>
                <span className="text-slate-400">Market factor (floor {PRICE_FLOOR_MULT}, ceiling {PRICE_CEILING_MULT})</span>
                <span className="text-right text-slate-200" data-board="market-factor">x{averageMultiplier.toFixed(2)}</span>
            </div>

            <p className="text-[10px] leading-relaxed text-slate-500">
                Price per kg = base × market size × quality × organic × season × market factor. The market factor is
                demand ÷ (AI + baseline + what you sold this season), averaged over this sale. The AI produces a share of
                your own market scale, so the market grows with you.
            </p>
        </section>
    );
};
