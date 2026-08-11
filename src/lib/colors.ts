/*
 * colors.ts — color schemes + chemical palettes.
 *
 * Palettes are tuned to the design reference's warm amber theme rather than
 * stock CPK: carbon reads as warm bone, oxygen as the theme's warm red, etc.
 * PyMOL's role colors (helix red / strand yellow / loop green) map to the
 * theme's warm red / amber / sage so the cartoon reads conventionally.
 */
import type { ColorMode, LegendRow } from './types';
import type { Protein, Residue, SsCode } from './pdb';
import { KD } from './solvation/solute.js';

export const SS_COLORS: Record<'H' | 'S' | 'C', string> = {
  H: '#ff0000', // helix — primary red
  S: '#00ff41', // strand — matrix green
  C: '#e8a83c', // coil / loop — amber
};

export const ELEMENT_COLORS: Record<string, string> = {
  C: '#b6a692',
  N: '#0000ff', // nitrogen — primary blue
  O: '#d9654f',
  S: '#e8c25c',
  P: '#e09a6a',
  FE: '#e08a6a',
  ZN: '#a8b6a0',
  CL: '#9fd4c8',
  MG: '#a8c8a0',
  CA: '#b8c8e0',
  NA: '#c0a8d8',
  K: '#c8b8a0',
  F: '#a8e0a8',
  BR: '#c8a060',
  I: '#a060c8',
};

export const ELEMENT_RADII: Record<string, number> = {
  C: 1.7,
  N: 1.55,
  O: 1.52,
  S: 1.8,
  P: 1.9,
  FE: 1.5,
  ZN: 1.5,
  CL: 1.75,
  MG: 1.4,
  CA: 1.8,
  NA: 1.55,
  K: 2.0,
  F: 1.35,
  BR: 1.85,
  I: 1.98,
};

/** Hetero / ligand atoms when their element isn't a known protein element. */
export const HET_COLOR = '#c89134';
export const DEFAULT_RADIUS = 1.6;

const ELEMENT_NAMES: Record<string, string> = {
  C: 'Carbon',
  N: 'Nitrogen',
  O: 'Oxygen',
  S: 'Sulfur',
  P: 'Phosphorus',
  FE: 'Iron',
  ZN: 'Zinc',
  CL: 'Chlorine',
  MG: 'Magnesium',
  CA: 'Calcium',
  NA: 'Sodium',
  K: 'Potassium',
  F: 'Fluorine',
  BR: 'Bromine',
  I: 'Iodine',
};

export function ssColor(ss: SsCode): string {
  return ss === 'H' ? SS_COLORS.H : ss === 'S' ? SS_COLORS.S : SS_COLORS.C;
}

/** Warm amber → teal ramp (30° → 200° hue). Used for chains and N→C rainbow. */
export function gradientColor(t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const hue = 30 + clamped * 170;
  return `hsl(${hue.toFixed(1)}, 55%, 62%)`;
}

export function chainColor(index: number, count: number): string {
  if (count <= 1) return gradientColor(0.18);
  return gradientColor(0.12 + 0.78 * (index / (count - 1)));
}

export function elementColor(element: string): string {
  return ELEMENT_COLORS[element.toUpperCase()] ?? '#b6a692';
}

export function elementRadius(element: string): number {
  return ELEMENT_RADII[element.toUpperCase()] ?? DEFAULT_RADIUS;
}

export function elementName(element: string): string {
  return ELEMENT_NAMES[element.toUpperCase()] ?? element.toUpperCase();
}

export interface ColorCtx {
  chainIndex: number;
  chainCount: number;
  residueIndex: number;
  residueCount: number;
  /** Per-structure B-factor range, for the 'bfactor' scheme. */
  bMin?: number;
  bMax?: number;
}

/** Blue → red ramp for B-factor / pLDDT coloring. */
export function bfactorColor(b: number, min: number, max: number): string {
  const t = max > min ? Math.max(0, Math.min(1, (b - min) / (max - min))) : 0.5;
  return `hsl(${(240 - 240 * t).toFixed(0)}, 65%, 55%)`;
}

export type ResidueClass = 'hydrophobic' | 'polar' | 'acidic' | 'basic' | 'special';

export const RESIDUE_CLASS_COLORS: Record<ResidueClass, string> = {
  hydrophobic: '#e8a83c', // amber
  polar: '#93b96a', // sage
  acidic: '#d9654f', // warm red
  basic: '#7a9bd4', // blue
  special: '#9a948a', // warm grey (Gly / Pro / Cys)
};

const HYDROPHOBIC = new Set(['ALA', 'VAL', 'LEU', 'ILE', 'MET', 'PHE', 'TRP']);
const ACIDIC = new Set(['ASP', 'GLU']);
const BASIC = new Set(['LYS', 'ARG', 'HIS']);
const SPECIAL = new Set(['GLY', 'PRO', 'CYS']);

export function residueType(resName: string): ResidueClass {
  const r = resName.trim().toUpperCase();
  if (ACIDIC.has(r)) return 'acidic';
  if (BASIC.has(r)) return 'basic';
  if (SPECIAL.has(r)) return 'special';
  if (HYDROPHOBIC.has(r)) return 'hydrophobic';
  return 'polar';
}

export function residueTypeColor(type: ResidueClass): string {
  return RESIDUE_CLASS_COLORS[type];
}

/* ------------------------------------------------ solvation colour modes */

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** HSL → `#rrggbb`. h ∈ [0,1], s/l ∈ [0,1]. */
function hslToHex(h: number, s: number, l: number): string {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
  };
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`;
}

/** Kyte–Doolittle hydropathy of a residue (−4.5…4.5). */
export function residueHydropathy(res: Residue): number {
  return KD[res.name.trim().toUpperCase()] ?? 0;
}

/** Hydrophobic amber → hydrophilic blue (ported from the physics project). */
export function hydropathyColor(kd: number): string {
  const t = Math.max(0, Math.min(1, (kd + 4.5) / 9)); // 0 hydrophilic → 1 hydrophobic
  return hslToHex(lerp(0.58, 0.09, t), 0.62, lerp(0.56, 0.6, t));
}

/** Net sidechain charge at pH 7: acidic − red, basic + blue, neutral grey. */
export function chargeColor(res: Residue): string {
  const r = res.name.trim().toUpperCase();
  if (ACIDIC.has(r)) return '#d9654f';
  if (BASIC.has(r)) return '#7a9bd4';
  return '#b6a692';
}

/** A residue's representative B-factor: the Cα's, or the mean of its atoms. */
export function residueBFactor(res: Residue): number {
  if (res.ca) return res.ca.bFactor;
  if (res.atoms.length) return res.atoms.reduce((s, a) => s + a.bFactor, 0) / res.atoms.length;
  return 0;
}

/**
 * Residue color under a scheme. 'element' has no per-residue meaning, so it
 * falls back to secondary structure (the atomic representations color their
 * atoms directly from elementColor instead of using this).
 */
export function residueColor(mode: ColorMode, res: Residue, ctx: ColorCtx): string {
  switch (mode) {
    case 'chain':
      return chainColor(ctx.chainIndex, ctx.chainCount);
    case 'rainbow':
      return gradientColor(ctx.residueCount <= 1 ? 0 : ctx.residueIndex / (ctx.residueCount - 1));
    case 'bfactor':
      return bfactorColor(residueBFactor(res), ctx.bMin ?? 0, ctx.bMax ?? 100);
    case 'hydrophobicity':
      return residueTypeColor(residueType(res.name));
    case 'charge':
      return chargeColor(res);
    case 'hydropathy':
      return hydropathyColor(residueHydropathy(res));
    default:
      return ssColor(res.ss);
  }
}

export function legendFor(mode: ColorMode, protein: Protein | null): LegendRow[] {
  if (!protein) return [];
  const rows: LegendRow[] = [];

  if (mode === 'ss') {
    rows.push(
      { color: SS_COLORS.H, label: 'Helix' },
      { color: SS_COLORS.S, label: 'Strand' },
      { color: SS_COLORS.C, label: 'Coil / loop' },
    );
    const hasHet = protein.hetAtoms.some((a) => a.resName !== 'HOH' && a.resName !== 'WAT');
    if (hasHet) rows.push({ color: HET_COLOR, label: 'Ligand / hetero' });
  } else if (mode === 'chain') {
    protein.chains.forEach((c, i) => {
      rows.push({
        color: chainColor(i, protein.chains.length),
        label: c.id.trim() ? `chain ${c.id}` : 'single chain',
      });
    });
  } else if (mode === 'rainbow') {
    rows.push({ color: gradientColor(0), label: 'N-terminus' });
    rows.push({ color: gradientColor(1), label: 'C-terminus' });
  } else if (mode === 'bfactor') {
    rows.push({ color: bfactorColor(0, 0, 1), label: 'Low B-factor' });
    rows.push({ color: bfactorColor(1, 0, 1), label: 'High B-factor' });
  } else if (mode === 'hydrophobicity') {
    rows.push(
      { color: RESIDUE_CLASS_COLORS.hydrophobic, label: 'Hydrophobic' },
      { color: RESIDUE_CLASS_COLORS.polar, label: 'Polar' },
      { color: RESIDUE_CLASS_COLORS.acidic, label: 'Acidic' },
      { color: RESIDUE_CLASS_COLORS.basic, label: 'Basic' },
      { color: RESIDUE_CLASS_COLORS.special, label: 'Special (G · P · C)' },
    );
  } else if (mode === 'charge') {
    rows.push(
      { color: '#d9654f', label: 'Acidic (−)' },
      { color: '#7a9bd4', label: 'Basic (+)' },
      { color: '#b6a692', label: 'Neutral' },
    );
  } else if (mode === 'hydropathy') {
    rows.push(
      { color: hydropathyColor(4.5), label: 'Hydrophobic' },
      { color: hydropathyColor(-4.5), label: 'Hydrophilic' },
    );
  } else {
    const seen: string[] = [];
    const push = (el: string) => {
      const u = el.toUpperCase();
      if (!u || seen.includes(u)) return;
      seen.push(u);
      rows.push({ color: elementColor(u), label: elementName(u) });
    };
    for (const c of protein.chains) for (const r of c.residues) for (const a of r.atoms) push(a.element);
    for (const a of protein.hetAtoms) push(a.element);
    return rows.slice(0, 8); // cap the legend
  }

  return rows;
}
