import React from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Award } from 'lucide-react';

// Shown once per parcel, after its first harvest as certified organic: the certificate with the
// kilograms of organic cherries it produced.

export interface OrganicCertificateDialogProps {
    open: boolean;
    parcelId: string;
    parcelSizeHa: number;
    organicKg: number;
    seasonNumber: number;
    onClose: () => void;
}

export const OrganicCertificateDialog: React.FC<OrganicCertificateDialogProps> = ({ open, parcelId, parcelSizeHa, organicKg, seasonNumber, onClose }) => (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
        <DialogContent className="sm:max-w-[460px] bg-slate-950 border-emerald-800/60 text-slate-100">
            <DialogHeader className="items-center text-center">
                <Award className="h-10 w-10 text-emerald-400" />
                <DialogTitle className="text-xl font-light tracking-wide">Certificate of organic production</DialogTitle>
                <DialogDescription className="text-slate-400">
                    Parcel <span className="font-mono text-slate-200">{parcelId}</span> ({parcelSizeHa} ha) is certified organic.
                </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 text-center">
                <p className="text-xs uppercase tracking-wider text-slate-500">First certified harvest · season {seasonNumber}</p>
                <p className="text-4xl font-bold text-emerald-400" data-certificate="kg">{organicKg.toLocaleString('en-US')} kg</p>
                <p className="text-xs text-slate-400">of organic cherries. They sell at +40% on the retail market; wholesale pays no premium.</p>
            </div>
            <DialogFooter className="sm:justify-center">
                <Button autoFocus onClick={onClose} className="bg-emerald-600 hover:bg-emerald-700 text-white">Accept the certificate</Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>
);
