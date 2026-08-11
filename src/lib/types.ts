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

/** Live readout from the water simulation (posted at the field-report cadence). */
export interface SolvationReadout {
  temp: number;
  firstShell: number;
  secondShell: number;
  bulk: number;
  nWat: number;
  rmsV: number;
  order: number;
  gen: number;
}
