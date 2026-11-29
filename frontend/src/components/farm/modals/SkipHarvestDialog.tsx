import React from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { AlertTriangle } from 'lucide-react';

// Shown when the player presses Next Phase in the Harvest phase while a parcel that would
// yield cherries has not been harvested. A harvest can only be collected in this phase, so
// moving on loses it. The safe choice ("Go back and harvest") is the default action.

export interface SkipHarvestDialogProps {
    open: boolean;
    parcelCount: number;
    onGoBack: () => void;
    onSkip: () => void;
}

export const SkipHarvestDialog: React.FC<SkipHarvestDialogProps> = ({ open, parcelCount, onGoBack, onSkip }) => (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onGoBack(); }}>
        <DialogContent className="sm:max-w-[460px] bg-slate-950 border-slate-800 text-slate-100">
            <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-xl font-light">
                    <AlertTriangle className="h-5 w-5 text-amber-500" />
                    Harvest not collected
                </DialogTitle>
                <DialogDescription className="text-slate-400">
                    {parcelCount === 1 ? '1 parcel has' : `${parcelCount} parcels have`} not been harvested this season.
                    Cherries can only be harvested in the Harvest phase, so if you move on this season's harvest from
                    {parcelCount === 1 ? ' it is' : ' them is'} lost.
                </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 sm:justify-end">
                <Button variant="ghost" onClick={onSkip} className="text-slate-400 hover:text-white hover:bg-slate-800" data-skip-harvest>
                    Skip the harvest
                </Button>
                <Button autoFocus onClick={onGoBack} className="bg-emerald-600 hover:bg-emerald-700 text-white" data-go-back-harvest>
                    Go back and harvest
                </Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>
);
