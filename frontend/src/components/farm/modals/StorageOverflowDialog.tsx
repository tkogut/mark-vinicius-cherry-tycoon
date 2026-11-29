import React from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Warehouse } from 'lucide-react';

// ECON-25: shown before Harvest when the harvest does not fit in the storage. Only what fits is
// picked; the rest stays on the tree and is lost. Selling first (Growth and Harvest allow it) or a
// bigger warehouse makes room; "Go back" is the default.

export interface StorageOverflowDialogProps {
    open: boolean;
    yieldKg: number;
    freeKg: number;
    lostKg: number;
    onGoBack: () => void;
    onHarvest: () => void;
}

const kg = (n: number) => `${Math.round(n).toLocaleString('en-US')} kg`;

export const StorageOverflowDialog: React.FC<StorageOverflowDialogProps> = ({ open, yieldKg, freeKg, lostKg, onGoBack, onHarvest }) => (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onGoBack(); }}>
        <DialogContent className="sm:max-w-[460px] bg-slate-950 border-slate-800 text-slate-100">
            <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-xl font-light">
                    <Warehouse className="h-5 w-5 text-amber-500" />
                    The harvest does not fit in storage
                </DialogTitle>
                <DialogDescription className="text-slate-400">
                    This parcel yields <span className="font-mono text-slate-200" data-overflow="yield">{kg(yieldKg)}</span>, but the storage has room for only{' '}
                    <span className="font-mono text-slate-200" data-overflow="free">{kg(freeKg)}</span>.{' '}
                    <span className="font-mono text-rose-400" data-overflow="lost">{kg(lostKg)}</span> would stay on the trees and be lost.
                    Sell some cherries first, or enlarge the warehouse, to bring it all in.
                </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 sm:justify-end">
                <Button variant="ghost" onClick={onHarvest} className="text-slate-400 hover:text-white hover:bg-slate-800" data-harvest-anyway>
                    Harvest anyway
                </Button>
                <Button autoFocus onClick={onGoBack} className="bg-emerald-600 hover:bg-emerald-700 text-white" data-go-back-storage>
                    Go back
                </Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>
);
