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

export const BASE_COLORS: Record<string, string> = {
  A: '#ff9800', // adenine — orange
  T: '#2196f3', // thymine — blue
  U: '#2196f3', // uracil — thymine's RNA counterpart
  G: '#4caf50', // guanine — green
  C: '#f44336', // cytosine — red
};

export const MODIFIED_BASE_COLOR = '#9a948a';
export const NUCLEIC_NOT_APPLICABLE_COLOR = '#9a948a';

const BASE_BY_RESIDUE: Record<string, string> = {
  A: 'A',
  DA: 'A',
  ADE: 'A',
  T: 'T',
  DT: 'T',
  THY: 'T',
  U: 'U',
  DU: 'U',
  URA: 'U',
  G: 'G',
  DG: 'G',
  GUA: 'G',
  C: 'C',
  DC: 'C',
  CYT: 'C',
  PSU: 'U',
  H2U: 'U',
  '5MU': 'U',
  '5MC': 'C',
  OMC: 'C',
  '1MA': 'A',
  '2MG': 'G',
  M2G: 'G',
  '7MG': 'G',
  OMG: 'G',
  YYG: 'G',
};
const STANDARD_NUCLEOTIDE_NAMES = new Set([
  'A', 'C', 'G', 'U', 'DA', 'DC', 'DG', 'DT', 'DU', 'ADE', 'CYT', 'GUA', 'THY', 'URA',
]);

/** Canonical parent base for a standard or recognised modified nucleotide. */
export function baseLetter(resName: string): string | null {
  return BASE_BY_RESIDUE[resName.trim().toUpperCase()] ?? null;
}

/** Base-identity colour, with honest grey fallback for an unknown modification. */
export function baseColor(resName: string): string {
  const base = baseLetter(resName);
  return base ? BASE_COLORS[base] : MODIFIED_BASE_COLOR;
}

/** One-letter sequence display: modified bases are lowercase and unknowns stay `?`. */
export function nucleotideDisplayLetter(resName: string): string {
  const name = resName.trim().toUpperCase();
  const base = baseLetter(name);
  if (!base) return '?';
  return STANDARD_NUCLEOTIDE_NAMES.has(name) ? base : base.toLowerCase();
}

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

/**
 * Standard Viridis colormap control points.
 * Perceptually uniform and strictly monotonic in perceived luminance (Y = 0.2126R + 0.7152G + 0.0722B).
 * Survives greyscale printing and accessible for all forms of color blindness (backlog3 3.7 & 7.1).
 */
const VIRIDIS_STOPS: Array<[number, number, number]> = [
  [0x44, 0x01, 0x54], // 0.00: deep indigo (#440154)
  [0x48, 0x28, 0x78], // 0.11: dark purple (#482878)
  [0x3e, 0x49, 0x89], // 0.22: blue (#3e4989)
  [0x31, 0x68, 0x8e], // 0.33: blue-teal (#31688e)
  [0x26, 0x82, 0x8e], // 0.44: teal (#26828e)
  [0x1f, 0x9e, 0x89], // 0.55: teal-green (#1f9e89)
  [0x35, 0xb7, 0x79], // 0.66: green (#35b779)
  [0x6e, 0xce, 0x58], // 0.77: light green (#6ece58)
  [0xb5, 0xde, 0x2b], // 0.88: yellow-green (#b5de2b)
  [0xfd, 0xe7, 0x25], // 1.00: bright yellow (#fde725)
];

/**
 * Perceptually uniform Viridis ramp for B-factor and atomic mobility coloring.
 * Deep purple/blue (low B-factor / rigid core) → teal → green → bright yellow (high B-factor / flexible loops).
 */
export function bfactorColor(b: number, min: number, max: number): string {
  const clamp = max > min ? Math.max(0, Math.min(1, (b - min) / (max - min))) : 0.5;
  const n = VIRIDIS_STOPS.length - 1;
  const idx = clamp * n;
  const i0 = Math.floor(idx);
  const i1 = Math.min(n, i0 + 1);
  const f = idx - i0;

  const c0 = VIRIDIS_STOPS[i0];
  const c1 = VIRIDIS_STOPS[i1];

  const r = Math.round(c0[0] + (c1[0] - c0[0]) * f);
  const g = Math.round(c0[1] + (c1[1] - c0[1]) * f);
  const bVal = Math.round(c0[2] + (c1[2] - c0[2]) * f);

  const toHex = (x: number) => x.toString(16).padStart(2, '0');
  return '#' + toHex(r) + toHex(g) + toHex(bVal);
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
  if (res.kind === 'nucleic') {
    if (mode === 'ss' || mode === 'base') return baseColor(res.name);
    if (mode === 'hydrophobicity' || mode === 'charge' || mode === 'hydropathy') {
      return NUCLEIC_NOT_APPLICABLE_COLOR;
    }
  }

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
  const hasNucleic = protein.chains.some((chain) => chain.kind === 'nucleic');
  const hasProtein = protein.chains.some((chain) => chain.kind !== 'nucleic');

  if (mode === 'ss' || mode === 'base') {
    if (hasProtein) {
      rows.push(
        { color: SS_COLORS.H, label: 'Helix' },
        { color: SS_COLORS.S, label: 'Strand' },
        { color: SS_COLORS.C, label: 'Coil / loop' },
      );
    }
    if (hasNucleic) pushBaseLegendRows(rows, protein);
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
    rows.push({ color: bfactorColor(0, 0, 1), label: 'Low B-factor (rigid)' });
    rows.push({ color: bfactorColor(0.5, 0, 1), label: 'Median' });
    rows.push({ color: bfactorColor(1, 0, 1), label: 'High B-factor (flexible)' });
  } else if (mode === 'hydrophobicity') {
    if (hasProtein) {
      rows.push(
        { color: RESIDUE_CLASS_COLORS.hydrophobic, label: 'Hydrophobic' },
        { color: RESIDUE_CLASS_COLORS.polar, label: 'Polar' },
        { color: RESIDUE_CLASS_COLORS.acidic, label: 'Acidic' },
        { color: RESIDUE_CLASS_COLORS.basic, label: 'Basic' },
        { color: RESIDUE_CLASS_COLORS.special, label: 'Special (G · P · C)' },
      );
    }
    if (hasNucleic) rows.push(nucleicNotApplicableRow());
  } else if (mode === 'charge') {
    if (hasProtein) {
      rows.push(
        { color: '#d9654f', label: 'Acidic (−)' },
        { color: '#7a9bd4', label: 'Basic (+)' },
        { color: '#b6a692', label: 'Neutral' },
      );
    }
    if (hasNucleic) rows.push(nucleicNotApplicableRow());
  } else if (mode === 'hydropathy') {
    if (hasProtein) {
      rows.push(
        { color: hydropathyColor(4.5), label: 'Hydrophobic' },
        { color: hydropathyColor(-4.5), label: 'Hydrophilic' },
      );
    }
    if (hasNucleic) rows.push(nucleicNotApplicableRow());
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

function nucleicNotApplicableRow(): LegendRow {
  return { color: NUCLEIC_NOT_APPLICABLE_COLOR, label: 'not defined for nucleotides' };
}

function pushBaseLegendRows(rows: LegendRow[], protein: Protein): void {
  rows.push(
    { color: BASE_COLORS.A, label: 'A · adenine' },
    { color: BASE_COLORS.T, label: 'T · thymine' },
    { color: BASE_COLORS.U, label: 'U · uracil' },
    { color: BASE_COLORS.G, label: 'G · guanine' },
    { color: BASE_COLORS.C, label: 'C · cytosine' },
  );
  const hasUnknown = protein.chains.some((chain) =>
    chain.residues.some((residue) => residue.kind === 'nucleic' && baseLetter(residue.name) === null),
  );
  if (hasUnknown) rows.push({ color: MODIFIED_BASE_COLOR, label: 'modified / unknown base' });
}
