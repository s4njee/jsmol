/*
 * Cross-cutting view types shared between the store, the 3D viewer and the
 * UI components. Kept free of three/pdb imports to avoid circular deps.
 */

export type Representation = 'cartoon' | 'backbone' | 'spheres' | 'ballstick' | 'wireframe' | 'tube' | 'surface';

export type ColorMode = 'ss' | 'chain' | 'rainbow' | 'element' | 'bfactor' | 'hydrophobicity' | 'charge' | 'hydropathy';

/** Where the "Change Color" hue-cycle machine is. */
export type HueMode = 'off' | 'cycling' | 'saved';

/** One row of the Post FX legend (mirrors the A* reference). */
export interface FxRow {
  key: string;
  name: string;
  on: boolean;
}

/** One swatch+label row of the color legend. */
export interface LegendRow {
  color: string;
  label: string;
}

/** What the right-hand panel shows for a picked / hovered residue. */
export interface SelectionInfo {
  resName: string;
  num: number;
  chain: string;
  ss: string;
  bFactor: string;
  x: number;
  y: number;
  z: number;
}

/** A stat readout in the top-left overlay (mirrors the A* stats row). */
export interface StatRow {
  label: string;
  value: string | number;
  color: string;
}

/**
 * Figure mode (backlog3 3.1) — the switch that turns the demo aesthetic off.
 *
 * The post-fx stack is the most distinctive thing about this viewer and the
 * fastest way to have a figure rejected. Rather than removing it, this is the
 * other mode: one toggle that puts the scene into a state a journal will
 * accept — no bloom or effects, a light background, a camera with no
 * perspective distortion, antialiased edges, and a neutral light rig that
 * reads correctly on paper.
 */
export interface FigureConfig {
  on: boolean;
  /** Background colour, hex. Light for print, but the user picks. */
  background: string;
  /** Ambient occlusion (crease shading) in figure mode. */
  ao?: boolean;
}

/**
 * What the surface build actually resolved (backlog3 1.7).
 *
 * The grid side is capped for memory, so the spacing is not a constant — a
 * large structure is sampled several times more coarsely than a small one, and
 * the resulting envelope is correspondingly smoother. Reported so the control
 * can say which one is on screen rather than leaving it to be inferred.
 */
export interface SurfaceInfo {
  /** Grid spacing actually used, Å. */
  spacing: number;
  /** Grid side actually used (capped). */
  gridSide: number;
  triangles: number;
  /** True if the polygon budget was hit and the mesh is incomplete. */
  truncated: boolean;
  /** Milliseconds the build took. */
  ms: number;
}

/**
 * Live readout from the hydration-shell model (posted at the field-report
 * cadence). Everything the force field measures now reaches the UI: the g(r)
 * and the dipole order parameter were both computed and then dropped at this
 * boundary (backlog3 1.3, 1.4).
 */
export interface SolvationReadout {
  /** Nominal temperature, K — sets thermal motion relative to a 300 K reference. */
  temp: number;
  firstShell: number;
  secondShell: number;
  bulk: number;
  nWat: number;
  /** Measured per-axis RMS speed, solver units. Meaningful only against v0Ref. */
  rmsV: number;
  /** The 300 K reference speed, same units — the denominator for rmsV. */
  v0Ref: number;
  /** Mean cos θ between a first-shell water's dipole and its locally preferred direction. */
  order: number;
  /** First-shell waters contributing to `order` — 0 means it is not yet meaningful. */
  orderN: number;
  /** g(r) bins, water about polar solute atoms, spanning 0 … grMax Å. */
  gr: number[];
  /** Upper end of the g(r) range, Å (the solute interaction cutoff). */
  grMax: number;
  /** Height of the tallest g(r) peak, in multiples of bulk density. */
  grPeak: number;
  /** Where that peak sits, Å. */
  grPeakR: number;
  /** Histogram samples behind `gr` — low counts are noise, not structure. */
  grSamples: number;
  gen: number;
}

/**
 * Print & high-resolution export presets (backlog3 3.4).
 * Single column (85 mm) and double column (170 mm) match standard journal layout widths.
 */
export type ExportPresetId =
  | 'single-300'
  | 'single-600'
  | 'double-300'
  | 'double-600'
  | 'screen-2x'
  | 'screen-4x';

export interface ExportPreset {
  id: ExportPresetId;
  label: string;
  description: string;
  dpi: number;
  widthMm?: number;
  scale?: number;
}

export interface ExportOptions {
  width: number;
  height: number;
  dpi: number;
  transparent?: boolean;
}
