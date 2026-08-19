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

/** One sample along the backbone path, with its transported cross-section frame. */
interface CartoonSample {
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  normal: THREE.Vector3; // flat axis of the cross-section (carries the rx radius)
  binormal: THREE.Vector3; // wide axis of the cross-section (carries the ry radius)
  residue: Residue;
  taperFactor: number; // radial scale for strand arrow tips (1 = full radius)
}

const UP_Y = new THREE.Vector3(0, 1, 0);
const UP_Z = new THREE.Vector3(0, 0, 1);
const MIN_TANGENT_LENGTH_SQ = 1e-12;

/**
 * Build one cartoon Mesh per contiguous backbone segment across all chains.
 * Chains with fewer than two Cα atoms (or none) produce nothing.
 */
export function buildCartoon(chains: Chain[], opts: CartoonOptions): THREE.Mesh[] {
  const resolved = resolveOptions(opts);
  // One shared standard material with matte roughness for every mesh in the cartoon.
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.85,
    metalness: 0.0,
  });
  const meshes: THREE.Mesh[] = [];
  for (const chain of chains) {
    for (const segment of splitIntoSegments(chain.residues)) {
      if (segment.length < 2) continue; // fewer than two Cα atoms — nothing to build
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
      // Missing Cα — hard break; the residue itself is never part of a segment.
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
  const samples = sampleSegment(points, residues, opts);
  if (opts.taperStrands) applyStrandTaper(samples, opts);
  buildFrames(samples);
  if (opts.helixCoil) applyHelixCoil(samples, opts);
  if (samples.length < 2) return null; // fewer than two rings — can't form quads
  return buildTubeMesh(samples, opts, material);
}

/**
 * Per-interval Catmull-Rom sampling. Interval `i` runs between the Cα points
 * `p[i]` and `p[i+1]`; every sample it produces is owned by residue `i`, so a
 * color change lands exactly on the Cα shared with the next interval.
 */
function sampleSegment(
  points: THREE.Vector3[],
  residues: Residue[],
  opts: ResolvedCartoonOptions,
): CartoonSample[] {
  const m = points.length;
  const samples: CartoonSample[] = [];
  for (let i = 0; i < m - 1; i++) {
    // Four control points bracketing interval [i, i+1]. The ends duplicate for
    // the first/last interval, which Catmull-Rom's repeated-point safety
    // checks tolerate without producing NaN.
    const curve = new THREE.CatmullRomCurve3([
      points[Math.max(0, i - 1)],
      points[i],
      points[i + 1],
      points[Math.min(m - 1, i + 2)],
    ]);
    const owner = residues[i];
    for (let k = 0; k < opts.samplesPerResidue; k++) {
      // A 4-point Catmull-Rom maps t linearly over its control points, so the
      // central span points[1] → points[2] (p[i] → p[i+1]) is t ∈ [1/3, 2/3].
      // Sampling that span keeps each interval's samples local to its own Cα pair.
      const t = (1 + k / opts.samplesPerResidue) / 3;
      const position = curve.getPoint(t);
      if (!Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.z)) continue;
      const tangent = curve.getTangent(t);
      if (tangent.lengthSq() < MIN_TANGENT_LENGTH_SQ) continue; // degenerate interval — drop the ring
      samples.push({
        position,
        tangent: tangent.normalize(),
        normal: new THREE.Vector3(),
        binormal: new THREE.Vector3(),
        residue: owner,
        taperFactor: 1,
      });
    }
  }
  return samples;
}

/**
 * Strand arrowheads. Finds contiguous runs of strand-owned samples and pinches
 * the C-terminal end of any run at least 2·`samplesPerResidue` long: the last
 * `samplesPerResidue` samples scale both cross-section radii linearly down to
 * zero at the tip.
 */
function applyStrandTaper(samples: CartoonSample[], opts: ResolvedCartoonOptions): void {
  const spr = opts.samplesPerResidue;
  let start = 0;
  while (start < samples.length) {
    if (samples[start].residue.ss !== 'S') {
      start++;
      continue;
    }
    let end = start;
    while (end < samples.length && samples[end].residue.ss === 'S') end++;
    if (end - start >= spr * 2) {
      for (let s = end - spr; s < end; s++) {
        // distanceFromRunEnd is 0 at the tip. k is distance-from-run-end
        // measured inward so the tip reaches k = spr and factor 1 - k/spr = 0;
        // the first tapered sample (k = 1) keeps almost full radius.
        const distanceFromRunEnd = end - 1 - s;
        const k = spr - distanceFromRunEnd;
        samples[s].taperFactor = 1 - k / spr;
      }
    }
    start = end;
  }
}

/**
 * Parallel-transport a (tangent, normal, binormal) frame along the samples so
 * the cross-section rings stay untwisted relative to each other. The frame is
 * kept right-handed (binormal = tangent × normal) throughout — including the
 * seed — so consecutive rings never flip; the spec's seed cross(up, tangent)
 * has the opposite handedness to its transport rule and would twist the
 * ribbon half a turn at the first sample.
 */
function buildFrames(samples: CartoonSample[]): void {
  if (samples.length === 0) return;
  const first = samples[0];

  // Reference "up": Y by default, Z when the first tangent runs along Y.
  const up = Math.abs(first.tangent.dot(UP_Y)) > 0.9 ? UP_Z : UP_Y;

  // Seed normal = reference up projected perpendicular to the first tangent,
  // so the frame starts orthonormal even when the path is not flat.
  first.normal.copy(up).addScaledVector(first.tangent, -first.tangent.dot(up));
  if (first.normal.lengthSq() < MIN_TANGENT_LENGTH_SQ) first.normal.copy(reseedNormal(first.tangent));
  first.normal.normalize();
  first.binormal.crossVectors(first.tangent, first.normal).normalize();

  let prevNormal = first.normal.clone();
  for (let s = 1; s < samples.length; s++) {
    const tangent = samples[s].tangent;

    // Transport: drop the tangent component of the previous normal
    // (Gram-Schmidt projection onto the plane perpendicular to the tangent).
    const normal = prevNormal.clone().addScaledVector(tangent, -prevNormal.dot(tangent));
    if (normal.lengthSq() < MIN_TANGENT_LENGTH_SQ) {
      // Previous normal ran (nearly) parallel to this tangent — reseed.
      normal.copy(reseedNormal(tangent));
    }
    normal.normalize();

    const binormal = new THREE.Vector3().crossVectors(tangent, normal);
    if (binormal.lengthSq() < MIN_TANGENT_LENGTH_SQ) {
      // Defensive re-orthonormalization: the cross collapsed, so rebuild the
      // normal against the current tangent.
      normal.copy(reseedNormal(tangent));
      binormal.crossVectors(tangent, normal);
    }
    binormal.normalize();

    samples[s].normal.copy(normal);
    samples[s].binormal.copy(binormal);
    prevNormal = normal;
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
function applyHelixCoil(samples: CartoonSample[], opts: ResolvedCartoonOptions): void {
  const spr = opts.samplesPerResidue;
  const amplitude = opts.helixRadius;
  const phaseStep = (2 * Math.PI) / 3.6 / spr; // one turn per ~3.6 residues
  let s = 0;
  while (s < samples.length) {
    if (samples[s].residue.ss !== 'H') {
      s++;
      continue;
    }
    let end = s;
    while (end < samples.length && samples[end].residue.ss === 'H') end++;
    let phase = 0;
    for (let k = s; k < end; k++) {
      // Ease the coil in/out over ~1 residue at each end of the run.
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

/** A unit vector perpendicular to `tangent`, seeded from a reference up axis. */
function reseedNormal(tangent: THREE.Vector3): THREE.Vector3 {
  const up = Math.abs(tangent.y) > 0.9 ? UP_Z : UP_Y;
  return new THREE.Vector3().crossVectors(tangent, up).normalize();
}

function crossSectionRadii(ss: Residue['ss'], opts: ResolvedCartoonOptions): { rx: number; ry: number } {
  switch (ss) {
    case 'H':
      return { rx: opts.helixRadius, ry: opts.helixRadius };
    case 'S':
      if (!opts.flattenStrands) return { rx: opts.strandRadius, ry: opts.strandRadius };
      // Flat ribbon: the wide axis must lie across the binormal (b × sinθ term,
      // amplitude ry) and the thin axis along the transported normal (n × cosθ
      // term, amplitude rx), so the radii are swapped relative to the literal
      // "rx = strandRadius" — the annotation ("wide along b, flat along n") is
      // the semantically correct sheet-plane look.
      return { rx: opts.strandRadius * 0.35, ry: opts.strandRadius };
    default:
      return { rx: opts.coilRadius, ry: opts.coilRadius };
  }
}

/** Build the indexed triangle ribbon for a segment's samples. */
function buildTubeMesh(
  samples: CartoonSample[],
  opts: ResolvedCartoonOptions,
  material: THREE.MeshStandardMaterial,
): THREE.Mesh {
  const ringCount = samples.length;
  const R = opts.radialSegments;
  const positions = new Float32Array(ringCount * R * 3);
  const colors = new Float32Array(ringCount * R * 3);
  const residueIds = opts.residueIdOf ? new Float32Array(ringCount * R) : null;
  const indices: number[] = [];

  // One ring of `radialSegments` vertices per sample; every vertex of a ring
  // is a unique vertex and inherits its sample's residue color.
  let v = 0;
  for (let s = 0; s < ringCount; s++) {
    const sample = samples[s];
    const { rx, ry } = crossSectionRadii(sample.residue.ss, opts);
    const rxScaled = rx * sample.taperFactor;
    const ryScaled = ry * sample.taperFactor;
    const color = opts.colorOf(sample.residue);
    const residueId = opts.residueIdOf ? opts.residueIdOf(sample.residue) : 0;
    for (let j = 0; j < R; j++) {
      const theta = (2 * Math.PI * j) / R;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      positions[v * 3] = sample.position.x + sample.normal.x * cosT * rxScaled + sample.binormal.x * sinT * ryScaled;
      positions[v * 3 + 1] = sample.position.y + sample.normal.y * cosT * rxScaled + sample.binormal.y * sinT * ryScaled;
      positions[v * 3 + 2] = sample.position.z + sample.normal.z * cosT * rxScaled + sample.binormal.z * sinT * ryScaled;
      colors[v * 3] = color.r;
      colors[v * 3 + 1] = color.g;
      colors[v * 3 + 2] = color.b;
      if (residueIds) residueIds[v] = residueId;
      v++;
    }
  }

  // Quads between consecutive rings. The frame is right-handed (t, n, b), so
  // increasing j walks each ring counterclockwise when viewed from +tangent;
  // splitting the quad (i,j)(i+1,j)(i+1,j+1)(i,j+1) into triangles
  // (i+1,j)(i,j)(i,j+1) and (i+1,j)(i,j+1)(i+1,j+1) makes the normals face
  // outward after computeVertexNormals().
  for (let i = 0; i < ringCount - 1; i++) {
    for (let j = 0; j < R; j++) {
      const j2 = (j + 1) % R;
      const a = i * R + j; // (i, j)
      const b = (i + 1) * R + j; // (i+1, j)
      const c = (i + 1) * R + j2; // (i+1, j+1)
      const d = i * R + j2; // (i, j+1)
      indices.push(b, a, d);
      indices.push(b, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (residueIds) geometry.setAttribute('residueId', new THREE.BufferAttribute(residueIds, 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  return new THREE.Mesh(geometry, material);
}
