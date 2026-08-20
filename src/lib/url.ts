/*
 * url.ts — URL state (backlog 5.1). The current view is mirrored into the
 * query string so every view is shareable and every bug report reproducible:
 *
 *     ?pdb=4HHB&rep=cartoon&color=ss&sel=A:63
 *
 * Pure functions only. The store calls syncUrl() (history.replaceState, so
 * the back button isn't polluted) after each view mutation, and initFromUrl()
 * parses the query string back on boot. `sel` is chain:num — the same
 * chain+num pair the sequence strip and selection matching use.
 */
import type { ColorMode, Representation } from './types';
import type { NucleicStyle } from './nucleic';
import type { Protein, Residue } from './pdb';

const REPRESENTATIONS: readonly Representation[] = [
  'cartoon',
  'backbone',
  'spheres',
  'ballstick',
  'wireframe',
  'tube',
  'surface',
];

const COLOR_MODES: readonly ColorMode[] = ['ss', 'base', 'chain', 'rainbow', 'element', 'bfactor', 'hydrophobicity', 'charge', 'hydropathy'];

const REP_VALUES = new Set<Representation>(REPRESENTATIONS);
const COLOR_VALUES = new Set<ColorMode>(COLOR_MODES);
const NUCLEIC_VALUES = new Set<NucleicStyle>(['ladder', 'backbone', 'sticks']);

/** One query-parameter selection, `sel=CHAIN:NUM`. */
export interface UrlSel {
  chain: string;
  num: number;
}

/** What the URL can carry; `null` means "not present / not usable". */
export interface UrlView {
  pdb: string | null;
  rep: Representation | null;
  color: ColorMode | null;
  nucleic: NucleicStyle | null;
  pairs: boolean | null;
  sel: UrlSel | null;
}

/**
 * Parse `location.search`-style text (`?pdb=…&rep=…`) into a view. Unknown
 * representation / colour values are ignored so a stale or hand-edited link
 * can't crash the app or silently flip settings.
 */
export function parseUrlView(search: string): UrlView {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const repRaw = params.get('rep');
  const colorRaw = params.get('color');
  const nucleicRaw = params.get('nucleic');
  const pairsRaw = params.get('pairs');

  const pdb = params.get('pdb');
  return {
    pdb: pdb && pdb.trim() ? pdb.trim().toUpperCase() : null,
    rep: repRaw && REP_VALUES.has(repRaw as Representation) ? (repRaw as Representation) : null,
    color: colorRaw && COLOR_VALUES.has(colorRaw as ColorMode) ? (colorRaw as ColorMode) : null,
    nucleic: nucleicRaw && NUCLEIC_VALUES.has(nucleicRaw as NucleicStyle) ? (nucleicRaw as NucleicStyle) : null,
    pairs: pairsRaw === null ? null : pairsRaw === '1' || pairsRaw === 'true',
    sel: parseSel(params.get('sel')),
  };
}

function parseSel(raw: string | null): UrlSel | null {
  if (!raw) return null;
  const i = raw.lastIndexOf(':');
  if (i < 0 || i === raw.length - 1) return null;
  const num = Number.parseInt(raw.slice(i + 1), 10);
  if (!Number.isFinite(num)) return null;
  // An empty chain is treated as the single-chain placeholder ('?').
  return { chain: raw.slice(0, i) || '?', num };
}

/** Serialize the current view into a query string (no leading '?'). */
export function viewParams(
  pdb: string | null,
  rep: Representation,
  color: ColorMode,
  nucleic: NucleicStyle,
  pairs: boolean,
  sel: UrlSel | null,
): string {
  const params = new URLSearchParams();
  if (pdb) params.set('pdb', pdb);
  params.set('rep', rep);
  params.set('color', color);
  params.set('nucleic', nucleic);
  if (pairs) params.set('pairs', '1');
  if (sel) params.set('sel', `${sel.chain}:${sel.num}`);
  return params.toString();
}

/** Resolve a `sel` chain:num to an actual residue. `?` is the single-chain
 * placeholder SelectionInfo uses; when present, fall back to the sole chain. */
export function findResidue(protein: Protein, chain: string, num: number): Residue | null {
  if (chain === '?' && protein.chains.length === 1) {
    return protein.chains[0].residues.find((r) => r.num === num) ?? null;
  }
  const c = protein.chains.find((ch) => ch.id === chain);
  if (!c) return null;
  return c.residues.find((r) => r.num === num) ?? null;
}
