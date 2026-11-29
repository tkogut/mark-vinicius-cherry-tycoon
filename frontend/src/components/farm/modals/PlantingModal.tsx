import React, { useState } from 'react';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
    DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sprout, AlertCircle, AlertTriangle } from 'lucide-react';
import { useToast } from "@/components/ui/use-toast";
import { useStability } from '@/hooks/useFarm';
import { cn } from '@/lib/utils';
import { TREE_PLANTING_COST, TREE_REFERENCE_DENSITY, plantingPreview } from '@/lib/gameLogic';
import type { CherryParcel, Infrastructure } from '@/declarations/backend.did';

interface PlantingModalProps {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: (amount: number) => Promise<void>;
    maxTrees: number; // e.g. based on parcel size or cash
    userCash: bigint;
    /** Plan 004 PR2: the parcel being planted, its cohorts and the season number, for the yield preview. */
    parcel?: CherryParcel;
    cohorts?: ReadonlyArray<readonly [number, number]>;
    seasonNumber?: number;
    infrastructure?: Infrastructure[];
}

export const PlantingModal: React.FC<PlantingModalProps> = ({
    isOpen,
    onClose,
    onConfirm,
    maxTrees,
    userCash,
    parcel,
    cohorts = [],
    seasonNumber,
    infrastructure = [],
}) => {
    const [amount, setAmount] = useState<string>('');
    const [loading, setLoading] = useState(false);
    const { toast } = useToast();
    const { data: stability } = useStability();
    const estimatedSurvivalCost = stability?.estimatedCost ? Number(stability.estimatedCost) : 0;

    const handlePlant = async () => {
        const numTrees = parseInt(amount);
        if (isNaN(numTrees) || numTrees <= 0) {
            toast({
                variant: "destructive",
                title: "Invalid Amount",
                description: "Please enter a valid number of trees to plant.",
            });
            return;
        }

        if (numTrees > maxTrees) {
            toast({
                variant: "destructive",
                title: "Limit Exceeded",
                description: `You can only plant up to ${maxTrees} trees here.`,
            });
            return;
        }

        try {
            setLoading(true);
            await onConfirm(numTrees);
            setAmount('');
            onClose();
            toast({
                title: "Planting Successful!",
                description: `You have planted ${numTrees} cherry trees.`,
                className: "bg-emerald-900 border-emerald-800 text-emerald-100",
            });
        } catch (error) {
            console.error(error);
            toast({
                variant: "destructive",
                title: "Planting Failed",
                description: "Something went wrong while planting. Please try again.",
            });
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={isOpen} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[425px] bg-slate-900 border-slate-800 text-slate-100">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-emerald-400">
                        <Sprout className="h-5 w-5" />
                        Plant Cherry Trees
                    </DialogTitle>
                    <DialogDescription className="text-slate-400">
                        Choose how many trees to plant in this parcel.
                        <br />
                        <span className="text-xs text-slate-500">
                            Each tree costs {TREE_PLANTING_COST} PLN. You can plant up to {maxTrees} more trees here.
                        </span>
                    </DialogDescription>
                </DialogHeader>

                <div className="grid gap-4 py-4">
                    <div className="grid grid-cols-4 items-center gap-4">
                        <Label htmlFor="trees" className="text-right text-slate-300">
                            Trees
                        </Label>
                        <Input
                            id="trees"
                            type="number"
                            placeholder="e.g. 50"
                            value={amount}
                            onChange={(e) => setAmount(e.target.value)}
                            className="col-span-3 bg-slate-800 border-slate-700 text-slate-100 focus:border-emerald-500"
                            autoFocus
                        />
                    </div>

                    {amount && !isNaN(parseInt(amount)) && (
                        <div className="space-y-3">
                            <div className="flex justify-between items-center px-4 py-2 bg-slate-950/50 rounded-lg border border-slate-800">
                                <span className="text-xs text-slate-500 uppercase font-bold tracking-wider text-[10px]">Total Cost</span>
                                <span className={cn(
                                    "font-mono font-bold",
                                    parseInt(amount) * TREE_PLANTING_COST > Number(userCash) ? 'text-rose-500' : 'text-amber-400'
                                )}>
                                    {(parseInt(amount) * TREE_PLANTING_COST).toLocaleString()} PLN
                                </span>
                            </div>

                            {parcel && seasonNumber !== undefined && parseInt(amount) > 0 && (() => {
                                const extra = parseInt(amount);
                                const rows = plantingPreview(parcel, cohorts, seasonNumber, extra, infrastructure);
                                const density = (Number(parcel.plantedTrees) + extra) / parcel.size;
                                return (
                                    <div className="space-y-2 px-4 py-3 bg-slate-950/50 rounded-lg border border-slate-800" data-planting-preview>
                                        <div className="flex justify-between text-[11px]">
                                            <span className="text-slate-500 uppercase font-bold tracking-wider text-[10px]">Density after planting</span>
                                            <span className="font-mono text-slate-200" data-preview="density">{Math.round(density)} / ha</span>
                                        </div>
                                        <div className="text-[10px] uppercase font-bold tracking-wider text-slate-500">Expected harvest (before weather and labour)</div>
                                        {rows.map((r) => (
                                            <div key={r.yearsAhead} className="flex justify-between text-[11px]">
                                                <span className="text-slate-400">{r.yearsAhead === 0 ? 'This summer' : `In ${r.yearsAhead} year${r.yearsAhead === 1 ? '' : 's'}`}</span>
                                                <span className="font-mono text-slate-200" data-preview={`year-${r.yearsAhead}`}>{r.kg.toLocaleString('en-US')} kg</span>
                                            </div>
                                        ))}
                                        <p className="text-[10px] leading-relaxed text-slate-500">
                                            New trees bear a third of a crop in their first full year and a full crop from the third.
                                            Trees above {TREE_REFERENCE_DENSITY} per hectare add only a sixth as much as the first {TREE_REFERENCE_DENSITY}.
                                        </p>
                                    </div>
                                );
                            })()}

                            {(Number(userCash) - (parseInt(amount) * TREE_PLANTING_COST) < estimatedSurvivalCost) && Number(userCash) >= (parseInt(amount) * TREE_PLANTING_COST) && (
                                <div className="flex items-start gap-2 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                                    <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                                    <div className="text-[10px] text-amber-200 leading-normal">
                                        <span className="font-bold text-amber-500 block mb-0.5">FINANCIAL RISK</span>
                                        This investment might leave you with insufficient funds to reach the next harvest season (Need: {estimatedSurvivalCost.toLocaleString()} PLN).
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>

                <DialogFooter className="sm:justify-between items-center">
                    <span className="text-[10px] text-slate-600 hidden sm:block uppercase tracking-widest font-bold">
                        Produced by JaPiTo Group
                    </span>
                    <div className="flex gap-2">
                        <Button variant="outline" onClick={onClose} disabled={loading} className="border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white">
                            Cancel
                        </Button>
                        <Button onClick={handlePlant} disabled={loading} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                            {loading ? "Planting..." : "Confirm Planting"}
                        </Button>
                    </div>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};
