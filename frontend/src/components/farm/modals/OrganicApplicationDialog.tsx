import React from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Leaf, FileText } from 'lucide-react';
import { ORGANIC_APPLICATION_FEE, ORGANIC_CONVERSION_SEASONS, organicExtraAnnualCost, getOrganicModifier } from '@/lib/gameLogic';

// Pressing Organic no longer starts the conversion at once: the player first files an application
// with the certification body, and sees what it costs and how long it takes. Pure presentation;
// the canister charges the fee and starts the conversion when the application is submitted.

export interface OrganicApplicationDialogProps {
    open: boolean;
    parcelId: string;
    parcelSizeHa: number;
    totalAreaHa: number;
    farmAlreadyOrganic: boolean;
    cash: number;
    onSubmit: () => void;
    onCancel: () => void;
}

const pln = (n: number) => `${Math.round(n).toLocaleString('en-US')} PLN`;

export const OrganicApplicationDialog: React.FC<OrganicApplicationDialogProps> = ({
    open, parcelId, parcelSizeHa, totalAreaHa, farmAlreadyOrganic, cash, onSubmit, onCancel,
}) => {
    const extraYear = organicExtraAnnualCost(parcelSizeHa, totalAreaHa, farmAlreadyOrganic);
    const yieldLoss = Math.round((1 - getOrganicModifier(true)) * 100);
    const canAfford = cash >= ORGANIC_APPLICATION_FEE;

    return (
        <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
            <DialogContent className="sm:max-w-[520px] max-h-[90vh] overflow-y-auto bg-slate-950 border-slate-800 text-slate-100">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-xl font-light">
                        <FileText className="h-5 w-5 text-emerald-400" />
                        Application for organic certification
                    </DialogTitle>
                    <DialogDescription className="text-slate-400">
                        To the organic certification body: the owner of parcel <span className="font-mono text-slate-200">{parcelId}</span>{' '}
                        ({parcelSizeHa} ha) applies to convert it to certified organic production.
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-3 text-sm" data-organic-application>
                    <div className="flex justify-between"><span className="text-slate-400">Application fee</span><span className="font-mono text-white" data-application="fee">{pln(ORGANIC_APPLICATION_FEE)}</span></div>
                    <div className="flex justify-between"><span className="text-slate-400">Conversion period</span><span className="font-mono text-white" data-application="period">2 years ({ORGANIC_CONVERSION_SEASONS} seasons)</span></div>
                    <div className="flex justify-between"><span className="text-slate-400">Yield during conversion and after</span><span className="font-mono text-white" data-application="yield">−{yieldLoss}%</span></div>
                    <div className="flex justify-between"><span className="text-slate-400">Extra running costs</span><span className="font-mono text-white" data-application="extra">≈ {pln(extraYear)} / year</span></div>
                    <div className="flex justify-between"><span className="text-slate-400">Cash after the fee</span><span className={`font-mono ${canAfford ? 'text-white' : 'text-rose-400'}`} data-application="cash">{pln(cash - ORGANIC_APPLICATION_FEE)}</span></div>

                    <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-slate-400">
                        <li>The first two harvests are conventional: they are sold <strong className="text-slate-200">without</strong> the organic premium.</li>
                        <li>The third harvest is the first organic one. You will receive your certificate after it.</li>
                        <li>From then on organic kg sell at <span className="text-emerald-400">+40%</span> on the retail market.</li>
                        <li>Synthetic fertilizers are not allowed on this parcel; Organic-Compatible uses an organic treatment.</li>
                        <li>Expect to lose money for two years before the premium pays it back.</li>
                    </ul>
                </div>

                <DialogFooter className="gap-2 sm:justify-end">
                    <Button variant="ghost" onClick={onCancel} className="text-slate-400 hover:text-white hover:bg-slate-800">Not now</Button>
                    <Button onClick={onSubmit} disabled={!canAfford} className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white" data-submit-application>
                        <Leaf className="h-4 w-4" /> Submit application ({pln(ORGANIC_APPLICATION_FEE)})
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};
