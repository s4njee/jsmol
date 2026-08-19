/*
 * cartoon.ts — PyMOL-style cartoon ("ribbon") meshes for protein backbones.
 *
 * Each contiguous stretch of Cα atoms is turned into an indexed triangle
 * ribbon: alpha-helices are round tubes, beta-strands are flat ribbons that
 * taper to an arrow tip at their C-terminus, and coils/loops are thin tubes.
 * The backbone path is a per-interval Catmull-Rom spline, sampled with a
 * parallel-transported frame so the cross-section rings never twist around
 * the path. Every sample is painted with the owning residue's color, so color
 * transitions land exactly on the Cα atoms.
 *
 * One THREE.Mesh is produced per segment (a chain may yield several, split at
 * gaps and missing Cα atoms). Meshes are not added to any scene.
 */

import * as THREE from 'three';
import type { Chain, Residue } from './pdb';
import { sampleSpline, buildFrames, buildTubeMesh, type RibbonSample } from './ribbon';

export interface CartoonOptions {
  /** Color for each residue, used to paint every cross-section sample that residue owns. */
  colorOf: (residue: Residue) => THREE.Color;
  /** Cross-section radius of helices. Default 1.2 — thin, PDB-preview style. */
  helixRadius?: number;
  /** Wide axis radius of beta-strand ribbons. Default 1.5. */
  strandRadius?: number;
  /** Thin-tube radius of coils/loops. Default 0.55. */
  coilRadius?: number;
  /** Spline samples per residue interval. Default 8. */
  samplesPerResidue?: number;
  /** Vertices around each cross-section ring. Default 8. */
  radialSegments?: number;
  /** Taper strand C-termini into arrow tips. Default true. */
  taperStrands?: boolean;
  /** Flatten strand cross-sections into flat ribbons. Default true. */
  flattenStrands?: boolean;
  /**
   * Wind helix tubes into the classic α-helix spring (like RCSB PDB preview
   * cartoons): the tube centre orbits the spline, ~3.6 residues per turn.
   * Default true.
   */
  helixCoil?: boolean;
  /**
   * When given, a per-vertex integer `residueId` attribute is added to each
   * mesh (value = residueIdOf(residue) for the owning residue). Callers use it
   * to recolor individual residues' surface (e.g. a white hover highlight).
   */
  residueIdOf?: (residue: Residue) => number;
}

/** Options with defaults applied and degenerate values clamped. */
interface ResolvedCartoonOptions {
  colorOf: (residue: Residue) => THREE.Color;
  helixRadius: number;
  strandRadius: number;
  coilRadius: number;
  samplesPerResidue: number;
  radialSegments: number;
  taperStrands: boolean;
  flattenStrands: boolean;
  helixCoil: boolean;
  residueIdOf?: (residue: Residue) => number;
}

/**
 * Build one cartoon Mesh per contiguous backbone segment across all chains.
 * Chains with fewer than two Cα atoms (or none) produce nothing.
 */
export function buildCartoon(chains: Chain[], opts: CartoonOptions): THREE.Mesh[] {
  const resolved = resolveOptions(opts);
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.85,
    metalness: 0.0,
  });
  const meshes: THREE.Mesh[] = [];
  for (const chain of chains) {
    for (const segment of splitIntoSegments(chain.residues)) {
      if (segment.length < 2) continue;
      const mesh = buildSegmentMesh(segment, resolved, material);
      if (mesh) meshes.push(mesh);
    }
  }
  return meshes;
}

function resolveOptions(opts: CartoonOptions): ResolvedCartoonOptions {
  return {
    colorOf: opts.colorOf,
    helixRadius: opts.helixRadius ?? 1.2,
    strandRadius: opts.strandRadius ?? 1.5,
    coilRadius: opts.coilRadius ?? 0.55,
    samplesPerResidue: Math.max(1, Math.trunc(opts.samplesPerResidue ?? 8)),
    radialSegments: Math.max(3, Math.trunc(opts.radialSegments ?? 8)),
    taperStrands: opts.taperStrands ?? true,
    flattenStrands: opts.flattenStrands ?? true,
    helixCoil: opts.helixCoil ?? true,
    residueIdOf: opts.residueIdOf,
  };
}

/**
 * Split residues into contiguous stretches: break when a residue has no Cα,
 * or when the residue numbering jumps by more than one (insertion-code / gap
 * handling).
 */
function splitIntoSegments(residues: Residue[]): Residue[][] {
  const segments: Residue[][] = [];
  let current: Residue[] = [];
  let prevNum: number | null = null;
  for (const res of residues) {
    if (!res.ca) {
      if (current.length > 0) {
        segments.push(current);
        current = [];
      }
      prevNum = null;
      continue;
    }
    if (prevNum !== null && res.num - prevNum > 1) {
      segments.push(current);
      current = [];
    }
    current.push(res);
    prevNum = res.num;
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

function buildSegmentMesh(
  residues: Residue[],
  opts: ResolvedCartoonOptions,
  material: THREE.MeshStandardMaterial,
): THREE.Mesh | null {
  const points = residues.map((r) => new THREE.Vector3(r.ca!.x, r.ca!.y, r.ca!.z));
  const samples = sampleSpline(points, residues, opts.samplesPerResidue);
  if (opts.taperStrands) applyStrandTaper(samples, opts);
  buildFrames(samples);
  if (opts.helixCoil) applyHelixCoil(samples, opts);
  return buildTubeMesh(
    samples,
    {
      radialSegments: opts.radialSegments,
      radiiOf: (s) => crossSectionRadii(s.owner.ss, opts),
      colorOf: opts.colorOf,
      residueIdOf: opts.residueIdOf,
    },
    material,
  );
}

/**
 * Strand arrowheads. Finds contiguous runs of strand-owned samples and pinches
 * the C-terminal end of any run at least 2·`samplesPerResidue` long: the last
 * `samplesPerResidue` samples scale both cross-section radii linearly down to
 * zero at the tip.
 */
function applyStrandTaper(samples: RibbonSample[], opts: ResolvedCartoonOptions): void {
  const spr = opts.samplesPerResidue;
  let start = 0;
  while (start < samples.length) {
    if (samples[start].owner.ss !== 'S') {
      start++;
      continue;
    }
    let end = start;
    while (end < samples.length && samples[end].owner.ss === 'S') end++;
    if (end - start >= spr * 2) {
      for (let s = end - spr; s < end; s++) {
        const distanceFromRunEnd = end - 1 - s;
        const k = spr - distanceFromRunEnd;
        samples[s].taperFactor = 1 - k / spr;
      }
    }
    start = end;
  }
}

/**
 * Wind helix tubes into a spring (the classic PDB-cartoon look): the tube
 * centre of each helix-owned sample orbits the spline in the frame's
 * perpendicular plane, advancing ~2π per 3.6 residues — an α-helix's pitch.
 * Each contiguous helix run coils independently, with the amplitude eased
 * in/out over ~1 residue at the run ends so the spring doesn't kink where it
 * meets loops or strands. Frames are computed from the spline before the coil;
 * the displacement is a small perpendicular offset of the tube centre, so the
 * centreline normals remain a good approximation.
 */
function applyHelixCoil(samples: RibbonSample[], opts: ResolvedCartoonOptions): void {
  const spr = opts.samplesPerResidue;
  const amplitude = opts.helixRadius;
  const phaseStep = (2 * Math.PI) / 3.6 / spr;
  let s = 0;
  while (s < samples.length) {
    if (samples[s].owner.ss !== 'H') {
      s++;
      continue;
    }
    let end = s;
    while (end < samples.length && samples[end].owner.ss === 'H') end++;
    let phase = 0;
    for (let k = s; k < end; k++) {
      const fromEnd = Math.min(k - s, end - 1 - k);
      const amp = amplitude * Math.min(1, fromEnd / spr);
      const samp = samples[k];
      const cosP = Math.cos(phase);
      const sinP = Math.sin(phase);
      samp.position.x += samp.normal.x * cosP * amp + samp.binormal.x * sinP * amp;
      samp.position.y += samp.normal.y * cosP * amp + samp.binormal.y * sinP * amp;
      samp.position.z += samp.normal.z * cosP * amp + samp.binormal.z * sinP * amp;
      phase += phaseStep;
    }
    s = end;
  }
}

function crossSectionRadii(ss: Residue['ss'], opts: ResolvedCartoonOptions): { rx: number; ry: number } {
  switch (ss) {
    case 'H':
      return { rx: opts.helixRadius, ry: opts.helixRadius };
    case 'S':
      if (!opts.flattenStrands) return { rx: opts.strandRadius, ry: opts.strandRadius };
      return { rx: opts.strandRadius * 0.35, ry: opts.strandRadius };
    default:
      return { rx: opts.coilRadius, ry: opts.coilRadius };
  }
}
