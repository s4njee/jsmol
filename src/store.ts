/*
 * store.ts — the single Solid reactive store for the protein viewer.
 * Holds the loaded structure + derived stats, the current representation /
 * color mode, pick/hover state, legend + post-fx rows, and the status line.
 * All mutations flow through setState; components read `state` reactively.
 */
import { createStore } from 'solid-js/store';
import type { ColorMode, ExportPresetId, FigureConfig, FxRow, HueMode, LegendRow, Representation, SelectionInfo, SolvationReadout, StatRow, SurfaceInfo } from './lib/types';
import type { Protein, Provenance, Residue } from './lib/pdb';
import { basePairsFor, type NucleicStyle } from './lib/nucleic';
import { legendFor, residueBFactor } from './lib/colors';
import { fetchStructure, searchRcsb } from './lib/rcsb';
import type { SearchHit } from './lib/rcsb';
import { parseStructure } from './lib/parse';
import { fetchDensityMaps } from './lib/map';
import type { DensityMap } from './lib/map';
import { findResidue, parseUrlView, viewParams } from './lib/url';
import { DEFAULT_PDB_ID } from './lib/corpus';
import type { UrlSel } from './lib/url';
import { generateFigureCaption, generateSequenceStripSvg, downloadText } from './lib/export';

export interface AppState {
  protein: Protein | null;
  id: string;
  title: string;
  name: string;
  method: string;
  resolution: string;
  depositionDate: string;
  chainsN: number;
  residuesN: number;
  atomsN: number;
  representation: Representation;
  colorMode: ColorMode;
  hasNucleic: boolean;
  nucleicStyle: NucleicStyle;
  showBasePairs: boolean;
  selection: SelectionInfo | null;
  hover: SelectionInfo | null;
  legend: LegendRow[];
  fx: FxRow[];
  stats: StatRow[];
  status: string;
  statusColor: string;
  loading: boolean;
  error: string | null;
  hueMode: HueMode;
  /** Bumped on every Start/Stop click; Canvas forwards it to the viewer. */
  hueToggleTick: number;
  /** Bumped on every Restart click; Canvas forwards it to the viewer. */
  hueRestartTick: number;
  searchResults: SearchHit[];
  searching: boolean;
  /** Per-structure B-factor range (for the 'bfactor' scheme + sequence strip). */
  bMin: number;
  bMax: number;
  /** Electron-density overlays (backlog2 2.1). */
  densityMaps: DensityMap[] | null;
  densityShow: boolean;
  densityIndex: number;
  densityLevel: number;
  densityLoading: boolean;
  densityError: string | null;
  /** Explicit-water simulation (ported from the physics project). */
  solvationShow: boolean;
  solvationCount: number;
  solvationTemp: number;
  /** Crystallographic water (HOH/WAT) overlay. */
  showWaters: boolean;
  waterScale: number;
  /** Live sim readout, refreshed at the field-report cadence. */
  solvationReadout: SolvationReadout | null;
  /** Grid the surface build actually resolved (backlog3 1.7). Null until one runs. */
  surfaceInfo: SurfaceInfo | null;
  /** Where the derived parts of the model came from (backlog3 1.6). */
  provenance: Provenance | null;
  /** True when no protein chain exists — secondary structure is not applicable rather than estimated. */
  provenanceNotApplicable: boolean;
  /** Figure mode — the print-ready preset (backlog3 3.1). */
  figure: FigureConfig;
  /** High-resolution print export settings (backlog3 3.4). */
  exportPreset: ExportPresetId;
  exportTransparent: boolean;
  exporting: boolean;
  exportRequestTick: number;
  svgExportRequestTick: number;
  autoCopyCaption: boolean;
}

export const [state, setState] = createStore<AppState>({
  protein: null,
  id: '',
  title: '',
  name: '',
  method: '',
  resolution: '',
  depositionDate: '',
  chainsN: 0,
  residuesN: 0,
  atomsN: 0,
  representation: 'cartoon',
  colorMode: 'ss',
  hasNucleic: false,
  nucleicStyle: 'ladder',
  showBasePairs: false,
  selection: null,
  hover: null,
  legend: [],
  fx: [],
  stats: [],
  status: 'Ready — load a structure',
  statusColor: '#8b7a65',
  loading: false,
  error: null,
  hueMode: 'off',
  hueToggleTick: 0,
  hueRestartTick: 0,
  searchResults: [],
  searching: false,
  bMin: 0,
  bMax: 100,
  densityMaps: null,
  densityShow: false,
  densityIndex: 0,
  densityLevel: 1.0,
  densityLoading: false,
  densityError: null,
  solvationShow: false,
  solvationCount: 1200,
  solvationTemp: 300,
  showWaters: false,
  waterScale: 1.0,
  solvationReadout: null,
  surfaceInfo: null,
  provenance: null,
  provenanceNotApplicable: false,
  figure: { on: false, background: '#ffffff' },
  exportPreset: 'single-300',
  exportTransparent: false,
  exporting: false,
  exportRequestTick: 0,
  svgExportRequestTick: 0,
  autoCopyCaption: true,
});

/* ------------------------------------------------ URL state (backlog 5.1) */

/** Whether the current structure was fetched from RCSB (vs a local file) —
 * a local-file view isn't reproducible from a URL, so `pdb` is only written
 * for RCSB loads. */
let loadedFromRcsb = true;

/** URL-provided selection (`sel=A:63`), pinned once the first structure loads. */
let pendingUrlSel: UrlSel | null = null;

/** Mirror the current view into the URL. replaceState keeps history clean. */
function syncUrl(): void {
  const qs = viewParams(
    loadedFromRcsb ? state.id : null,
    state.representation,
    state.colorMode,
    state.nucleicStyle,
    state.showBasePairs,
    state.selection ? { chain: state.selection.chain, num: state.selection.num } : null,
  );
  history.replaceState(null, '', qs ? `${location.pathname}?${qs}` : location.pathname);
}

/**
 * Boot the app from the URL: `?pdb=4HHB&rep=cartoon&color=ss&sel=A:63`.
 * Falls back to the default structure when no `pdb` is given. Called once on
 * mount from App; replaces the hard-coded `loadById('1B7T')`.
 */
export function initFromUrl(): void {
  const view = parseUrlView(location.search);
  if (view.rep) setRepresentation(view.rep);
  if (view.color) setColorMode(view.color);
  if (view.nucleic) setNucleicStyle(view.nucleic);
  if (view.pairs !== null) setShowBasePairs(view.pairs);
  if (view.sel) pendingUrlSel = view.sel;
  void loadById(view.pdb || DEFAULT_PDB_ID);
}

/**
 * The residue card's contents. B-factor and position are the anchor's (P for
 * nucleic, Cα for protein), not a residue average — the panel labels them that
 * way (backlog3 1.2), and a residue with no resolved anchor reports em-dash.
 */
function selectionInfo(r: Residue): SelectionInfo {
  const anchor = r.anchor ?? r.ca;
  const isNucleic = r.kind === 'nucleic';
  return {
    resName: r.name,
    num: r.num,
    chain: r.chain.trim() || '?',
    ss: isNucleic ? '—' : r.ss === 'H' ? 'Helix' : r.ss === 'S' ? 'Strand' : r.ss === 'C' ? 'Coil' : '—',
    bFactor: anchor ? anchor.bFactor.toFixed(1) : '—',
    x: +(anchor?.x ?? 0).toFixed(1),
    y: +(anchor?.y ?? 0).toFixed(1),
    z: +(anchor?.z ?? 0).toFixed(1),
    isNucleic,
  };
}

function applyProtein(p: Protein): void {
  const residuesN = p.chains.reduce((n, c) => n + c.residues.length, 0);
  const basePairCount = basePairsFor(p).length;
  const atomsN =
    p.chains.reduce((n, c) => n + c.residues.reduce((m, r) => m + r.atoms.length, 0), 0) +
    p.hetAtoms.filter((a) => a.resName !== 'HOH' && a.resName !== 'WAT').length;

  let bMin = Infinity;
  let bMax = -Infinity;
  for (const c of p.chains) {
    for (const r of c.residues) {
      const b = residueBFactor(r);
      if (b < bMin) bMin = b;
      if (b > bMax) bMax = b;
    }
  }

  setState({
    protein: p,
    id: p.id,
    provenance: p.provenance,
    provenanceNotApplicable: p.provenance.ssSource === 'not-applicable',
    // The cached surface belongs to the old structure; so does its grid.
    surfaceInfo: null,
    bMin: Number.isFinite(bMin) ? bMin : 0,
    bMax: Number.isFinite(bMax) ? bMax : 100,
    title: p.title,
    name: p.name,
    method: p.method,
    resolution: p.resolution,
    depositionDate: p.depositionDate,
    chainsN: p.chains.length,
    residuesN,
    atomsN,
    hasNucleic: p.chains.some((chain) => chain.kind === 'nucleic'),
    selection: null,
    hover: null,
    solvationReadout: null,
    legend: legendFor(state.colorMode, p),
    stats: [
      { label: 'Chains', value: p.chains.length, color: '#f2e9dc' },
      { label: 'Residues', value: residuesN, color: '#e8a83c' },
      { label: 'Atoms', value: atomsN, color: '#a78962' },
      { label: 'Resolution', value: p.resolution || '—', color: '#ffd98e' },
      ...(basePairCount > 0 ? [{ label: 'Base pairs', value: basePairCount, color: '#e8a83c' }] : []),
    ],
  });

  // Backlog 5.1: a URL-provided selection (`sel=A:63`) pins itself once the
  // structure is here. Only the boot URL sets pendingUrlSel, so later loads
  // (typed ID, search hit) are unaffected.
  if (pendingUrlSel) {
    const r = findResidue(p, pendingUrlSel.chain, pendingUrlSel.num);
    pendingUrlSel = null;
    if (r) setSelection(r);
  }
  syncUrl();
}

export async function loadById(id: string): Promise<void> {
  const clean = id.trim().toUpperCase();
  loadedFromRcsb = true;
  setState({ status: `Fetching ${clean}…`, statusColor: '#b6a692', loading: true, error: null });
  try {
    const text = await fetchStructure(clean);
    const p = parseStructure(text, clean);
    applyProtein(p);
    void loadDensity(clean);
    const label = p.name || p.title || 'structure';
    setState({ status: `Loaded ${clean} — ${label}`, statusColor: '#ffd98e', loading: false, error: null });
  } catch (err) {
    setState({
      status: `Couldn't load ${clean} — RCSB returned an error. Check the ID and try again.`,
      statusColor: '#e0603c',
      loading: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function loadFile(file: File): Promise<void> {
  loadedFromRcsb = false;
  setState({ status: `Reading ${file.name}…`, statusColor: '#b6a692', loading: true, error: null });
  try {
    const text = await file.text();
    const p = parseStructure(text, file.name.replace(/\.\w+$/, '').toUpperCase());
    applyProtein(p);
    setState({
      status: `Loaded ${file.name}`,
      statusColor: '#93b96a',
      loading: false,
      error: null,
      densityMaps: null,
      densityLoading: false,
      densityError: 'Local file — no density map.',
    });
  } catch (err) {
    setState({
      status: `Couldn't read ${file.name}.`,
      statusColor: '#e0603c',
      loading: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function setRepresentation(r: Representation): void {
  setState({ representation: r });
  // Element coloring is ball & stick only — drop it for any other view.
  if (r !== 'ballstick' && state.colorMode === 'element') {
    setState({ colorMode: 'ss' });
  }
  setState({ legend: legendFor(state.colorMode, state.protein) });
  syncUrl();
}

export function setColorMode(m: ColorMode): void {
  // Element coloring applies to ball & stick only.
  const mode: ColorMode = m === 'element' && state.representation !== 'ballstick' ? 'ss' : m;
  setState({ colorMode: mode });
  setState({ legend: legendFor(mode, state.protein) });
  syncUrl();
}

export function setNucleicStyle(style: NucleicStyle): void {
  setState({ nucleicStyle: style });
  syncUrl();
}

export function setShowBasePairs(show: boolean): void {
  setState({ showBasePairs: show });
  syncUrl();
}

export function setSelection(r: Residue | null): void {
  setState({ selection: r ? selectionInfo(r) : null });
  syncUrl();
}

export function setHover(r: Residue | null): void {
  setState({ hover: r ? selectionInfo(r) : null });
}

export function setFxRows(rows: FxRow[]): void {
  setState({ fx: rows });
}

export function setHueMode(mode: HueMode): void {
  setState({ hueMode: mode });
}

/** Start/Stop click — the viewer (via Canvas) runs the hue-cycle toggle. */
export function requestToggleHue(): void {
  setState({ hueToggleTick: state.hueToggleTick + 1 });
}

/** Restart click — the viewer (via Canvas) resets the hue cycle. */
export function requestRestartHue(): void {
  setState({ hueRestartTick: state.hueRestartTick + 1 });
}

/** Search RCSB by name (backlog 5.4); fills `searchResults` with the top hits. */
/** Fetch electron-density maps for a structure (backlog2 2.1). */
async function loadDensity(id: string): Promise<void> {
  setState({ densityLoading: true, densityError: null, densityMaps: null });
  try {
    const maps = await fetchDensityMaps(id);
    setState({ densityMaps: maps.length ? maps : null, densityLoading: false });
  } catch (err) {
    setState({
      densityMaps: null,
      densityLoading: false,
      densityError: err instanceof Error ? err.message : String(err),
    });
  }
}

export function setDensityShow(show: boolean): void {
  setState({ densityShow: show });
}

export function setDensityIndex(index: number): void {
  setState({ densityIndex: index });
}

export function setDensityLevel(level: number): void {
  setState({ densityLevel: level });
}

/* ------------------------------------------------ solvation */

export function setSolvationShow(show: boolean): void {
  setState({ solvationShow: show });
}

export function setSolvationCount(count: number): void {
  setState({ solvationCount: count });
}

export function setSolvationTemp(temp: number): void {
  setState({ solvationTemp: temp });
}

export function setShowWaters(show: boolean): void {
  setState({ showWaters: show });
}

export function setWaterScale(scale: number): void {
  setState({ waterScale: scale });
}

/** Live sim readout from the viewer, at the field-report cadence. */
export function setSolvationReadout(r: SolvationReadout | null): void {
  setState({ solvationReadout: r });
}

/* ------------------------------------------------ figure mode (backlog3 3.1) */

/** Backgrounds worth offering: paper white, a soft off-white that photographs
 *  better in slides, and black for a poster. */
export const FIGURE_BACKGROUNDS = [
  { value: '#ffffff', label: 'White' },
  { value: '#f2efe9', label: 'Warm paper' },
  { value: '#000000', label: 'Black' },
] as const;

export function setFigureOn(on: boolean): void {
  setState('figure', 'on', on);
}

export function setFigureBackground(background: string): void {
  setState('figure', 'background', background);
}

/* ------------------------------------------------ export (backlog3 3.4 & 3.6) */

export function setExportPreset(preset: ExportPresetId): void {
  setState('exportPreset', preset);
}

export function setExportTransparent(transparent: boolean): void {
  setState('exportTransparent', transparent);
}

export function setAutoCopyCaption(auto: boolean): void {
  setState('autoCopyCaption', auto);
}

export function setExporting(exporting: boolean): void {
  setState('exporting', exporting);
}

export function requestExport(): void {
  setState('exportRequestTick', (t) => t + 1);
}

export function requestSvgExport(): void {
  setState('svgExportRequestTick', (t) => t + 1);
}

export function exportSequenceSvg(): void {
  const p = state.protein;
  const id = p?.id ? p.id.toLowerCase() : 'structure';
  const svg = generateSequenceStripSvg(state);
  downloadText(svg, `${id}_sequence_strip.svg`);
  setState({ status: `Exported ${id}_sequence_strip.svg`, statusColor: '#b6a692' });
}

export async function copyFigureCaption(): Promise<boolean> {
  const caption = generateFigureCaption(state);
  try {
    await navigator.clipboard.writeText(caption);
    setState({ status: 'Figure caption copied to clipboard', statusColor: '#b6a692' });
    return true;
  } catch (err) {
    setState({ status: `Failed to copy caption: ${String(err)}`, statusColor: '#e0603c' });
    return false;
  }
}

/** Reported once per surface build — the grid it actually resolved. */
export function setSurfaceInfo(info: SurfaceInfo | null): void {
  setState({ surfaceInfo: info });
}

export async function searchRcsbByName(query: string): Promise<void> {
  const clean = query.trim();
  if (!clean) {
    setState({ searchResults: [], searching: false });
    return;
  }
  setState({ searching: true, status: `Searching RCSB for “${clean}”…`, statusColor: '#b6a692' });
  try {
    const hits = await searchRcsb(clean);
    setState({ searchResults: hits, searching: false });
    if (!hits.length) {
      setState({ status: `No experimental structures found for “${clean}”.`, statusColor: '#e0603c' });
    }
  } catch (err) {
    setState({
      searchResults: [],
      searching: false,
      status: `Search failed — ${err instanceof Error ? err.message : String(err)}`,
      statusColor: '#e0603c',
    });
  }
}

export function setStatus(text: string, color: string): void {
  setState({ status: text, statusColor: color });
}
