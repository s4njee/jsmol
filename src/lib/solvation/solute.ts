/*
 * solute.ts — reduce the viewer's parsed Protein to the flat typed arrays the
 * force field needs: positions, van der Waals radii and H-bond roles. The role
 * classification and radii tables are ported from ~/projects/physics/test1/
 * protein.js, which in turn cites this project's own pdb.ts as the source of
 * the column parsing — so this closes the loop on the same data model.
 *
 * Positions are centred on the centroid (matching the physics project); the
 * caller adds `centroid` back when placing bodies so the simulation lines up
 * with the rendered protein in the viewer's coordinate frame.
 */
import type { Atom, Protein } from '../pdb.js';

/** H-bond role, which is what the force field keys on. */
export const ROLE = { NONPOLAR: 0, ACCEPTOR: 1, DONOR: 2, ANION: 3, CATION: 4 };

/* van der Waals radii, Å. Water sees this surface, so it sets the geometry of
   the whole simulation — the first hydration shell sits one water radius off
   it. */
const VDW: Record<string, number> = {
  C: 1.7,
  N: 1.55,
  O: 1.52,
  S: 1.8,
  P: 1.9,
  SE: 1.9,
  FE: 1.5,
  ZN: 1.5,
  MG: 1.4,
  CA: 1.8,
  NA: 1.55,
  K: 2.0,
  CL: 1.75,
};
const DEFAULT_VDW = 1.6;

const ANIONIC: Record<string, string[]> = { ASP: ['OD1', 'OD2'], GLU: ['OE1', 'OE2'] };
const CATIONIC: Record<string, string[]> = { LYS: ['NZ'], ARG: ['NE', 'NH1', 'NH2'] };

function roleOf(elem: string, atomName: string, resName: string): number {
  if (elem === 'O') {
    const an = ANIONIC[resName];
    if (an && an.includes(atomName)) return ROLE.ANION;
    return ROLE.ACCEPTOR;
  }
  if (elem === 'N') {
    const ca = CATIONIC[resName];
    if (ca && ca.includes(atomName)) return ROLE.CATION;
    return ROLE.DONOR;
  }
  if (elem === 'FE') return ROLE.CATION; // metal cation: binds water hardest
  return ROLE.NONPOLAR;
}

/** Kyte–Doolittle hydropathy, for the colour mode that pairs with water. */
export const KD: Record<string, number> = {
  ILE: 4.5, VAL: 4.2, LEU: 3.8, PHE: 2.8, CYS: 2.5, MET: 1.9, ALA: 1.8, GLY: -0.4,
  THR: -0.7, SER: -0.8, TRP: -0.9, TYR: -1.3, PRO: -1.6, HIS: -3.2, GLU: -3.5,
  GLN: -3.5, ASP: -3.5, ASN: -3.5, LYS: -3.9, ARG: -4.5,
};

export interface Solute {
  id: string;
  n: number;
  /** Centred on the centroid, xyz interleaved. */
  pos: Float32Array;
  rad: Float32Array;
  role: Uint8Array;
  kd: Float32Array;
  nPolar: number;
  /** Add this back to recentre in the viewer's frame. */
  centroid: [number, number, number];
  /** Max extent from the centroid, per axis (Å), for sizing the water box. */
  ext: [number, number, number];
}

const isWater = (a: Atom): boolean => a.resName === 'HOH' || a.resName === 'WAT' || a.resName === 'DOD';
const heavy = (a: Atom): boolean => a.element !== 'H' && a.element !== 'D';

/**
 * The solute = polymer heavy atoms + non-water hetero atoms (ligands, metals).
 * Crystallographic waters are the solvent and are excluded — the simulation
 * packs its own (deposited waters would double-count the first shell).
 */
export function buildSolute(protein: Protein): Solute {
  const x: number[] = [];
  const y: number[] = [];
  const z: number[] = [];
  const rad: number[] = [];
  const role: number[] = [];
  const kd: number[] = [];

  const add = (a: Atom) => {
    x.push(a.x);
    y.push(a.y);
    z.push(a.z);
    rad.push(VDW[a.element] ?? DEFAULT_VDW);
    role.push(roleOf(a.element.toUpperCase(), a.name.toUpperCase(), a.resName.toUpperCase()));
    kd.push(KD[a.resName.toUpperCase()] ?? 0);
  };
  for (const chain of protein.chains) {
    for (const res of chain.residues) {
      for (const a of res.atoms) if (heavy(a)) add(a);
    }
  }
  for (const a of protein.hetAtoms) if (!isWater(a) && heavy(a)) add(a);

  const n = x.length;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let i = 0; i < n; i++) {
    cx += x[i];
    cy += y[i];
    cz += z[i];
  }
  cx /= n;
  cy /= n;
  cz /= n;

  const pos = new Float32Array(n * 3);
  const ext: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const px = x[i] - cx;
    const py = y[i] - cy;
    const pz = z[i] - cz;
    pos[i * 3] = px;
    pos[i * 3 + 1] = py;
    pos[i * 3 + 2] = pz;
    ext[0] = Math.max(ext[0], Math.abs(px) + rad[i]);
    ext[1] = Math.max(ext[1], Math.abs(py) + rad[i]);
    ext[2] = Math.max(ext[2], Math.abs(pz) + rad[i]);
  }

  const roleArr = Uint8Array.from(role);
  let nPolar = 0;
  for (let i = 0; i < n; i++) if (roleArr[i] !== ROLE.NONPOLAR) nPolar++;

  return {
    id: protein.id,
    n,
    pos,
    rad: Float32Array.from(rad),
    role: roleArr,
    kd: Float32Array.from(kd),
    nPolar,
    centroid: [cx, cy, cz],
    ext,
  };
}
