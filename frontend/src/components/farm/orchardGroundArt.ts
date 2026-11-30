// Canvas drawing for the orchard aprons (UX-16): a seasonal lawn, a gravel access road and the
// spur into the orchard. Geometry comes from config/orchardGround.ts; this file only paints it.
//
// Procedural like the soil tiles (geometricBrassTree.drawGroundDecor): seeded, deterministic, drawn
// once per canvas in an effect. Seasons follow the same phase mapping as the tiles.

import { mapPhaseToSeason } from './geometricBrassTree';
import { ROAD_NEAR, type Apron, type RoadPiece, type TilePoint, type TileRect } from '@/config/orchardGround';

type Season = ReturnType<typeof mapPhaseToSeason>;
type Project = (p: TilePoint) => { x: number; y: number };

interface Palette {
    lawnA: string; lawnB: string; rim: string;
    tuft: string[];
    gravel: string; gravelDark: string; gravelLight: string; kerb: string;
}

const PALETTE: Record<Season, Palette> = {
    spring: {
        lawnA: '#448a31', lawnB: '#4e9836', rim: '#2f6b24', tuft: ['#7fe654', '#5cb83f', '#a6f07a'],
        gravel: '#a8997c', gravelDark: '#6f6350', gravelLight: '#c9bc9f', kerb: '#4a3f30',
    },
    summer: {
        lawnA: '#55862f', lawnB: '#5f9334', rim: '#3b6a22', tuft: ['#c9b94a', '#a89a3a', '#86b83c'],
        gravel: '#b09d78', gravelDark: '#74644a', gravelLight: '#d2c19c', kerb: '#4a3f30',
    },
    autumn: {
        lawnA: '#83863a', lawnB: '#908f40', rim: '#585a28', tuft: ['#b09a3a', '#8a7a2a', '#c4a24a'],
        gravel: '#9d8b6e', gravelDark: '#675a46', gravelLight: '#bfae8e', kerb: '#43392b',
    },
    winter: {
        lawnA: '#dce8ee', lawnB: '#e9f2f6', rim: '#9fb6c2', tuft: ['#9fb0a0', '#b7c4b8', '#8d9d90'],
        gravel: '#a9a396', gravelDark: '#7b766b', gravelLight: '#cfcac0', kerb: '#5f5a50',
    },
};

const LEAVES = ['#d9720f', '#a8420f', '#f0b040'];

function rng32(seed: number) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function poly(ctx: CanvasRenderingContext2D, project: Project, r: TileRect) {
    const pts = [
        { row: r.r0, col: r.c0 }, { row: r.r0, col: r.c1 }, { row: r.r1, col: r.c1 }, { row: r.r1, col: r.c0 },
    ].map(project);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
}

function line(ctx: CanvasRenderingContext2D, project: Project, a: TilePoint, b: TilePoint) {
    const p = project(a), q = project(b);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.stroke();
}

const isColEdge = (edge: Apron['edge']) => edge === 'NW' || edge === 'SE';

/** A point at `across` (distance coordinate across the strip) and `along`, in tile coordinates. */
const at = (edge: Apron['edge'], across: number, along: number): TilePoint =>
    isColEdge(edge) ? { row: along, col: across } : { row: across, col: along };

function tuft(ctx: CanvasRenderingContext2D, x: number, y: number, shades: string[], rnd: () => number) {
    for (let i = 0; i < 3; i++) {
        const ang = -Math.PI / 2 + (i - 1) * 0.45 + (rnd() - 0.5) * 0.2;
        const len = 3 + rnd() * 2.4;
        ctx.strokeStyle = shades[Math.floor(rnd() * shades.length)];
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + (i - 1) * 1.4, y);
        ctx.lineTo(x + (i - 1) * 1.4 + Math.cos(ang) * 2, y + Math.sin(ang) * len);
        ctx.stroke();
    }
}

export interface DrawApronOptions {
    ctx: CanvasRenderingContext2D;
    apron: Apron;
    /** Maps a tile coordinate to a point on THIS canvas. */
    project: Project;
    phase: string;
    seed: number;
}

/** The lawn (mown in stripes, seasonal) and the road along it. */
export function drawApron({ ctx, apron, project, phase, seed }: DrawApronOptions) {
    const season = mapPhaseToSeason(phase);
    const pal = PALETTE[season];
    const rnd = rng32(seed);
    const { lawn, edge } = apron;
    const col = isColEdge(edge);
    const outward = (edge === 'NW' || edge === 'NE') ? -1 : 1;
    const gridEdge = (edge === 'NW' || edge === 'NE') ? -0.5 : 4.5;
    const alongLo = col ? lawn.r0 : lawn.c0, alongHi = col ? lawn.r1 : lawn.c1;
    const acrossLo = col ? lawn.c0 : lawn.r0, acrossHi = col ? lawn.c1 : lawn.r1;

    ctx.save();
    // Lawn: mown stripes along the edge, half a tile wide, phase-locked to the absolute coordinate so
    // two neighbouring sectors' strips line up.
    poly(ctx, project, lawn);
    ctx.fillStyle = pal.lawnA;
    ctx.fill();
    ctx.save();
    poly(ctx, project, lawn);
    ctx.clip();
    const first = Math.floor(acrossLo * 2), last = Math.ceil(acrossHi * 2);
    for (let k = first; k < last; k++) {
        if (((k % 2) + 2) % 2 !== 0) continue;
        const a0 = k / 2, a1 = (k + 1) / 2;
        poly(ctx, project, col
            ? { r0: alongLo, r1: alongHi, c0: a0, c1: a1 }
            : { r0: a0, r1: a1, c0: alongLo, c1: alongHi });
        ctx.fillStyle = pal.lawnB;
        ctx.fill();
    }

    // Seasonal detail, scattered over the lawn (area-proportional so every depth looks alike).
    const area = (alongHi - alongLo) * (acrossHi - acrossLo);
    const count = Math.round(area * 9);
    for (let i = 0; i < count; i++) {
        const al = alongLo + rnd() * (alongHi - alongLo);
        const ac = acrossLo + rnd() * (acrossHi - acrossLo);
        const p = project(at(edge, ac, al));
        if (season === 'autumn' && i % 3 === 0) {
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(rnd() * Math.PI * 2);
            ctx.fillStyle = LEAVES[Math.floor(rnd() * LEAVES.length)];
            ctx.beginPath();
            ctx.ellipse(0, 0, 2.2, 1.2, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        } else if (season === 'winter') {
            if (i % 2 === 0) {
                ctx.fillStyle = 'rgba(255,255,255,0.9)';
                ctx.beginPath();
                ctx.ellipse(p.x, p.y, 3 + rnd() * 4, 1.6 + rnd() * 1.6, 0, 0, Math.PI * 2);
                ctx.fill();
            } else {
                tuft(ctx, p.x, p.y, pal.tuft, rnd);
            }
        } else if (season === 'spring' && i % 11 === 0) {
            ctx.fillStyle = ['#ffffff', '#ffe066', '#ff9fc4'][Math.floor(rnd() * 3)];
            ctx.beginPath();
            ctx.arc(p.x, p.y, 1.3, 0, Math.PI * 2);
            ctx.fill();
        } else {
            tuft(ctx, p.x, p.y, pal.tuft, rnd);
        }
    }
    ctx.restore();

    // Outer rim: a darker verge line where the lawn ends, so the strip reads as a bounded lawn.
    ctx.strokeStyle = pal.rim;
    ctx.lineWidth = 2;
    line(ctx, project, at(edge, gridEdge + outward * apron.depth, alongLo), at(edge, gridEdge + outward * apron.depth, alongHi));

    ctx.restore();
}


/** The drive from the road into the orchard, with a pair of gate posts where it crosses the grid edge. */
export function drawSpur({ ctx, apron, project, phase, seed }: DrawApronOptions) {
    const season = mapPhaseToSeason(phase);
    const pal = PALETTE[season];
    const rnd = rng32(seed ^ 0x5bd1e995);
    const { spur, edge } = apron;
    const col = isColEdge(edge);
    const alongLo = col ? spur.r0 : spur.c0, alongHi = col ? spur.r1 : spur.c1;
    const acrossLo = col ? spur.c0 : spur.r0, acrossHi = col ? spur.c1 : spur.r1;
    const mid = (alongLo + alongHi) / 2;
    const gridEdge = (edge === 'NW' || edge === 'NE') ? -0.5 : 4.5;

    // The inner part sits on soil: stop short of the road so the road's own kerb stays crisp, and
    // fade the inner end out so the drive dissolves into the field instead of ending in a rectangle.
    ctx.save();
    const innerSide = (edge === 'NW' || edge === 'NE') ? acrossHi : acrossLo; // inside the grid
    const roadInner = gridEdge + ((edge === 'NW' || edge === 'NE') ? -ROAD_NEAR : ROAD_NEAR);
    const from = roadInner, to = innerSide;
    const rect = col
        ? { r0: alongLo, r1: alongHi, c0: Math.min(from, to), c1: Math.max(from, to) }
        : { r0: Math.min(from, to), r1: Math.max(from, to), c0: alongLo, c1: alongHi };
    const pA = project(at(edge, from, mid)), pB = project(at(edge, to, mid));
    const grad = ctx.createLinearGradient(pA.x, pA.y, pB.x, pB.y);
    grad.addColorStop(0, pal.gravel);
    grad.addColorStop(0.8, pal.gravel);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    poly(ctx, project, rect);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.save();
    poly(ctx, project, rect);
    ctx.clip();
    ctx.strokeStyle = pal.gravelDark;
    ctx.lineWidth = 1.4;
    for (const off of [-0.12, 0.12]) line(ctx, project, at(edge, from, mid + off), at(edge, to, mid + off));
    for (let i = 0; i < 26; i++) {
        const p = project(at(edge, Math.min(from, to) + rnd() * Math.abs(to - from), alongLo + rnd() * (alongHi - alongLo)));
        ctx.fillStyle = rnd() < 0.5 ? pal.gravelDark : pal.gravelLight;
        ctx.fillRect(p.x, p.y, 1.6, 1.2);
    }
    ctx.restore();

    // Gate posts either side of the drive, on the grid edge.
    for (const side of [alongLo - 0.04, alongHi + 0.04]) {
        const base = project(at(edge, gridEdge, side));
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        ctx.ellipse(base.x, base.y + 1, 5, 2.4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#6b4a2b';
        ctx.fillRect(base.x - 2.5, base.y - 17, 5, 17);
        ctx.fillStyle = '#c9a84c';
        ctx.fillRect(base.x - 3, base.y - 19, 6, 3);
        if (season === 'winter') {
            ctx.fillStyle = 'rgba(255,255,255,0.95)';
            ctx.fillRect(base.x - 3, base.y - 21, 6, 2.5);
        }
    }
    ctx.restore();
}

export interface DrawRoadsOptions {
    ctx: CanvasRenderingContext2D;
    pieces: readonly RoadPiece[];
    /** Maps a tile coordinate of a sector's frame to a point on THIS canvas. */
    project: (sector: number, p: TilePoint) => { x: number; y: number };
    phase: string;
    seed: number;
}

/**
 * The whole road network in one pass, so that corners, junctions and spurs are one continuous gravel
 * surface: every kerb first (a rect grown a little on all sides), then every gravel rect on top of
 * them, then the crown, ruts and pebbles. Drawing piece by piece would let one road's kerb cut across its
 * neighbour's gravel at every turn.
 */
export function drawRoads({ ctx, pieces, project, phase, seed }: DrawRoadsOptions) {
    const season = mapPhaseToSeason(phase);
    const pal = PALETTE[season];
    const rnd = rng32(seed ^ 0x2545f491);
    const pathOf = (p: RoadPiece, r: TileRect) => poly(ctx, (q) => project(p.sector, q), r);
    const grow = 0.07;

    ctx.save();
    ctx.fillStyle = pal.kerb;
    for (const p of pieces) {
        pathOf(p, { r0: p.rect.r0 - grow, r1: p.rect.r1 + grow, c0: p.rect.c0 - grow, c1: p.rect.c1 + grow });
        ctx.fill();
    }
    ctx.fillStyle = pal.gravel;
    for (const p of pieces) {
        pathOf(p, p.rect);
        ctx.fill();
    }

    for (const p of pieces) {
        const proj = (q: TilePoint) => project(p.sector, q);
        ctx.save();
        pathOf(p, p.rect);
        ctx.clip();
        const area = (p.rect.r1 - p.rect.r0) * (p.rect.c1 - p.rect.c0);
        const pebbles = Math.round(area * 40);
        for (let i = 0; i < pebbles; i++) {
            const q = proj({ row: p.rect.r0 + rnd() * (p.rect.r1 - p.rect.r0), col: p.rect.c0 + rnd() * (p.rect.c1 - p.rect.c0) });
            ctx.fillStyle = rnd() < 0.5 ? pal.gravelDark : pal.gravelLight;
            ctx.fillRect(q.x, q.y, 1.6, 1.2);
        }
        if (p.line && p.axis) {
            const L = p.line;
            const pt = (across: number, along: number): TilePoint =>
                p.axis === 'row' ? { row: along, col: across } : { row: across, col: along };
            const rut = p.kind === 'building' ? 0.1 : 0.14;
            ctx.strokeStyle = pal.gravelLight;
            ctx.globalAlpha = 0.55;
            ctx.lineWidth = 5;
            line(ctx, proj, pt(L.across, L.from), pt(L.across, L.to));
            ctx.globalAlpha = 1;
            ctx.strokeStyle = pal.gravelDark;
            ctx.lineWidth = 1.6;
            for (const off of [-rut, rut]) line(ctx, proj, pt(L.across + off, L.from), pt(L.across + off, L.to));
        }
        if (season === 'winter') {
            // Snow drifting over the gravel in patches.
            ctx.fillStyle = 'rgba(255,255,255,0.7)';
            const patches = 1 + Math.round(area * 4);
            for (let i = 0; i < patches; i++) {
                const q = proj({ row: p.rect.r0 + rnd() * (p.rect.r1 - p.rect.r0), col: p.rect.c0 + rnd() * (p.rect.c1 - p.rect.c0) });
                ctx.beginPath();
                ctx.ellipse(q.x, q.y, 5 + rnd() * 4, 2 + rnd() * 1.5, 0, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        ctx.restore();
    }
    ctx.restore();
}
