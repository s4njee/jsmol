/*
 * nucleic.ts — ribbon geometry for nucleic-acid backbones and bases.
 *
 * The backbone is traced through each residue's anchor (P, falling back to
 * C3' at an unphosphorylated 5' terminus). A missing anchor or a distance over
 * 8.0 Å starts a new segment: consecutive phosphates in ordinary A- and
 * B-form helices are about 5.9–7.0 Å apart, so a longer span is treated as a
 * chain break rather than stretched geometry. This is a display heuristic,
 * not a chemical-bond assignment; unusual conformations may be split.
 *
 * Base planes are fitted from named core ring atoms only. Pyrimidines use
 * N1/C2/N3/C4/C5/C6; purines use the nine-atom fused-ring perimeter beginning
 * at N9. Four atoms are the minimum for a fit. The normal comes from Newell's
 * method rather than a three-point cross product, which makes the display less
 * sensitive to real base puckering. It is still a viewer fit, not a chemical
 * perception model; incomplete or unusually named bases can fall back to
 * sticks.
 */

import * as THREE from 'three';
import type { Atom, Chain, Protein, Residue } from './pdb';
import { baseLetter } from './colors';
import { buildBondMesh, computeBonds, type BondPair } from './bonds';
import { buildFrames, buildTubeMesh, sampleSpline, type RibbonSample } from './ribbon';

export type NucleicStyle = 'ladder' | 'backbone' | 'sticks';

export interface NucleicOptions {
  /** Rendering style. Default `ladder`. */
  style?: NucleicStyle;
  /** Color for each residue, applied to the spline samples owned by that residue. */
  colorOf: (residue: Residue) => THREE.Color;
  /** Add a per-vertex integer `residueId` attribute when supplied. */
  residueIdOf?: (residue: Residue) => number;
  /** Circular backbone radius in Å. Default 0.9. */
  backboneRadius?: number;
  /** Base-slab thickness in Å. Default 0.40. */
  slabThickness?: number;
  /** Spline samples per residue interval. Default 8. */
  samplesPerResidue?: number;
  /** Vertices around each backbone ring. Default 8. */
  radialSegments?: number;
  /** Detected base pairs to show as rungs in ladder mode. */
  basePairs?: BasePair[];
  showBasePairs?: boolean;
}

export interface BasePair {
  a: Residue;
  b: Residue;
  kind: 'WC' | 'other';
}

const MAX_ANCHOR_DISTANCE = 8.0;
const MAX_ANCHOR_DISTANCE_SQ = MAX_ANCHOR_DISTANCE * MAX_ANCHOR_DISTANCE;
const PYRIMIDINE_RING_NAMES = ['N1', 'C2', 'N3', 'C4', 'C5', 'C6'] as const;
// Walk the outside of both fused purine rings so Newell sees a simple polygon.
// Its order is opposite the pyrimidine cycle, giving complementary base faces
// antiparallel normals while retaining N9 as the first atom for the u basis.
const PURINE_RING_NAMES = ['N9', 'C4', 'N3', 'C2', 'N1', 'C6', 'C5', 'N7', 'C8'] as const;
const MIN_PLANE_VECTOR_LENGTH_SQ = 1e-12;
/** Ring heteroatom separation under which two bases are considered paired, Å. */
const MAX_PAIR_DISTANCE = 3.5;
/** |n·n| two base planes must exceed to count as coplanar enough to pair. */
const MIN_PAIR_COPLANARITY = 0.82;
const BASE_SLAB_PAD = 0.35;

export interface BasePlane {
  residue: Residue;
  /** Named core atoms in polygon order; substituents are deliberately excluded. */
  ringAtoms: Residue['atoms'];
  centroid: THREE.Vector3;
  normal: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
}

/** Fit a stable local plane to a nucleotide's named core ring atoms. */
export function fitBasePlane(residue: Residue): BasePlane | null {
  const ringAtoms = coreRingAtoms(residue);
  if (ringAtoms.length < 4) return null;

  const centroid = new THREE.Vector3();
  for (const atom of ringAtoms) centroid.add(new THREE.Vector3(atom.x, atom.y, atom.z));
  centroid.multiplyScalar(1 / ringAtoms.length);

  const normal = new THREE.Vector3();
  for (let i = 0; i < ringAtoms.length; i++) {
    const current = ringAtoms[i];
    const next = ringAtoms[(i + 1) % ringAtoms.length];
    normal.x += (current.y - next.y) * (current.z + next.z);
    normal.y += (current.z - next.z) * (current.x + next.x);
    normal.z += (current.x - next.x) * (current.y + next.y);
  }
  if (normal.lengthSq() < MIN_PLANE_VECTOR_LENGTH_SQ) return null;
  normal.normalize();

  const u = new THREE.Vector3();
  for (const atom of ringAtoms) {
    u.set(atom.x, atom.y, atom.z).sub(centroid);
    u.addScaledVector(normal, -u.dot(normal));
    if (u.lengthSq() >= MIN_PLANE_VECTOR_LENGTH_SQ) break;
  }
  if (u.lengthSq() < MIN_PLANE_VECTOR_LENGTH_SQ) return null;
  u.normalize();
  const v = new THREE.Vector3().crossVectors(normal, u);
  if (v.lengthSq() < MIN_PLANE_VECTOR_LENGTH_SQ) return null;
  v.normalize();

  if (![centroid, normal, u, v].every(isFiniteVector)) return null;
  return { residue, ringAtoms, centroid, normal, u, v };
}

/** Ring atom nearest C1′: normally N9/N1, naturally C5 for pseudouridine. */
export function baseAttachmentAtom(residue: Residue): Atom | null {
  const plane = fitBasePlane(residue);
  if (!plane || !residue.c1) return null;
  return nearestRingAtom(residue.c1, plane.ringAtoms);
}

/**
 * Build one trace mesh per contiguous nucleic backbone segment.
 * Segments shorter than two anchored residues produce no geometry.
 */
export function buildNucleic(chains: Chain[], opts: NucleicOptions): THREE.Mesh[] {
  const style = opts.style ?? 'ladder';
  const backboneRadius = Math.max(0, opts.backboneRadius ?? 0.9);
  const slabThickness = Math.max(0, opts.slabThickness ?? 0.4);
  const samplesPerResidue = Math.max(1, Math.trunc(opts.samplesPerResidue ?? 8));
  const radialSegments = Math.max(3, Math.trunc(opts.radialSegments ?? 8));
  const meshes: THREE.Mesh[] = [];
  const ladderPlanes: BasePlane[] = [];
  const ladderFallbacks: Residue[] = [];
  const ladderHandled = new Set<Residue>();
  let material: THREE.MeshStandardMaterial | null = null;
  const sharedMaterial = (): THREE.MeshStandardMaterial => {
    if (!material) {
      material = new THREE.MeshStandardMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        roughness: 0.85,
        metalness: 0.0,
      });
    }
    return material;
  };

  for (const chain of chains) {
    for (const segment of splitIntoSegments(chain.residues)) {
      if (segment.length >= 2) {
        const points = segment.map((residue) => {
          const anchor = residue.anchor!;
          return new THREE.Vector3(anchor.x, anchor.y, anchor.z);
        });
        const samples = sampleSpline(points, segment, samplesPerResidue);
        if (samples.length >= 2) {
          appendTerminalSample(samples, points[points.length - 1], segment[segment.length - 1]);
          buildFrames(samples);
          const mesh = buildTubeMesh(
            samples,
            {
              radialSegments,
              radiiOf: () => ({ rx: backboneRadius, ry: backboneRadius }),
              colorOf: opts.colorOf,
              residueIdOf: opts.residueIdOf,
            },
            sharedMaterial(),
          );
          if (mesh) {
            assertFiniteMesh(mesh);
            meshes.push(mesh);
          }
        }
      }

      if (style === 'ladder') {
        const planes = segment.flatMap((residue) => {
          ladderHandled.add(residue);
          const plane = fitBasePlane(residue);
          if (!plane) ladderFallbacks.push(residue);
          return plane ? [plane] : [];
        });
        ladderPlanes.push(...planes);
        const slabs = planes.length ? buildSlabMesh(planes, slabThickness, opts, sharedMaterial()) : null;
        if (slabs) {
          assertFiniteMesh(slabs);
          meshes.push(slabs);
        }
      }
    }
  }

  if (style === 'ladder') {
    for (const residue of chains.flatMap((chain) => chain.residues)) {
      if (!ladderHandled.has(residue)) ladderFallbacks.push(residue);
    }
    const attachments = buildAttachmentMesh(ladderPlanes);
    if (attachments) meshes.push(attachments);
    meshes.push(...buildBaseStickMeshes(ladderFallbacks, opts));
    if (opts.showBasePairs && opts.basePairs?.length) meshes.push(buildBasePairRungs(opts.basePairs));
  } else if (style === 'sticks') {
    meshes.push(...buildBaseStickMeshes(chains.flatMap((chain) => chain.residues), opts));
  }

  return meshes;
}

/**
 * Detect one-to-one geometric base pairs using ring heteroatom distance and
 * plane orientation.
 *
 * Two things keep this affordable on large RNA. Each residue's plane fit and
 * pairing atom are resolved **once**, up front, rather than inside the inner
 * loop — the fit was previously recomputed for every candidate partner, so the
 * work was quadratic in plane fits, not just in pairs. And candidates are
 * gathered from the same uniform-grid spatial hash `computeBonds` uses: a pair
 * has to be within `MAX_PAIR_DISTANCE`, so only the 27 cells around a residue
 * can contain one. Together they take a 4,700-nucleotide ribosome from ~18 s to
 * a few milliseconds; a tRNA is unchanged because it was never the problem.
 *
 * The result is identical to the old all-pairs scan: candidates are still
 * ranked by separation and assigned greedily, with ties broken by residue order
 * so the output does not depend on the grid's traversal.
 */
export function detectBasePairs(chains: Chain[]): BasePair[] {
  const residues = chains.flatMap((chain) => chain.residues).filter((residue) => residue.kind === 'nucleic');

  // One plane fit and one pairing atom per residue. A residue missing either is
  // left out of the grid entirely, exactly as the old loop skipped it.
  const planes: Array<BasePlane | null> = new Array(residues.length).fill(null);
  const pairAtoms: Array<Atom | null> = new Array(residues.length).fill(null);
  for (let i = 0; i < residues.length; i++) {
    const plane = fitBasePlane(residues[i]);
    if (!plane) continue;
    const letter = baseLetter(residues[i].name);
    const wanted = letter === 'A' || letter === 'G' ? 'N1' : 'N3';
    const atom = plane.ringAtoms.find((candidate) => candidate.name === wanted);
    if (!atom) continue;
    planes[i] = plane;
    pairAtoms[i] = atom;
  }

  const candidates: Array<{ i: number; j: number; distanceSq: number; kind: 'WC' | 'other' }> = [];
  const cell = MAX_PAIR_DISTANCE;
  const maxPairDistanceSq = MAX_PAIR_DISTANCE * MAX_PAIR_DISTANCE;

  // Bucket keys are a mixed-radix integer of the cell index, with ±1 slack for
  // the neighbour search — injective by construction, so no dedupe is needed.
  let minCx = Infinity, maxCx = -Infinity, minCy = Infinity, maxCy = -Infinity, minCz = Infinity, maxCz = -Infinity;
  for (const atom of pairAtoms) {
    if (!atom) continue;
    const cx = Math.floor(atom.x / cell);
    const cy = Math.floor(atom.y / cell);
    const cz = Math.floor(atom.z / cell);
    if (cx < minCx) minCx = cx;
    if (cx > maxCx) maxCx = cx;
    if (cy < minCy) minCy = cy;
    if (cy > maxCy) maxCy = cy;
    if (cz < minCz) minCz = cz;
    if (cz > maxCz) maxCz = cz;
  }
  const B = Math.max(maxCx - minCx, maxCy - minCy, maxCz - minCz, 0) + 3;
  const ox = minCx - 1;
  const oy = minCy - 1;
  const oz = minCz - 1;
  const key = (cx: number, cy: number, cz: number): number => (cx - ox) * B * B + (cy - oy) * B + (cz - oz);

  const grid = new Map<number, number[]>();
  for (let i = 0; i < residues.length; i++) {
    const aAtom = pairAtoms[i];
    const aPlane = planes[i];
    if (!aAtom || !aPlane) continue;
    const aBase = baseLetter(residues[i].name);
    const cx = Math.floor(aAtom.x / cell);
    const cy = Math.floor(aAtom.y / cell);
    const cz = Math.floor(aAtom.z / cell);

    // Only j < i are in the grid yet, so each pair is considered exactly once.
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = grid.get(key(cx + dx, cy + dy, cz + dz));
          if (!bucket) continue;
          for (const j of bucket) {
            const bAtom = pairAtoms[j]!;
            const bPlane = planes[j]!;
            if (Math.abs(aPlane.normal.dot(bPlane.normal)) <= MIN_PAIR_COPLANARITY) continue;
            const ddx = aAtom.x - bAtom.x;
            const ddy = aAtom.y - bAtom.y;
            const ddz = aAtom.z - bAtom.z;
            const distanceSq = ddx * ddx + ddy * ddy + ddz * ddz;
            if (distanceSq > maxPairDistanceSq) continue;
            const bBase = baseLetter(residues[j].name);
            const wc = (aBase === 'A' && (bBase === 'T' || bBase === 'U')) ||
              (bBase === 'A' && (aBase === 'T' || aBase === 'U')) ||
              (aBase === 'G' && bBase === 'C') || (aBase === 'C' && bBase === 'G');
            candidates.push({ i: j, j: i, distanceSq, kind: wc ? 'WC' : 'other' });
          }
        }
      }
    }

    let list = grid.get(key(cx, cy, cz));
    if (!list) grid.set(key(cx, cy, cz), (list = []));
    list.push(i);
  }

  // Closest first; residue order breaks ties so the grid's traversal order
  // cannot change which of two equidistant candidates wins.
  candidates.sort((left, right) =>
    left.distanceSq - right.distanceSq || left.i - right.i || left.j - right.j);
  const used = new Set<number>();
  const pairs: BasePair[] = [];
  for (const candidate of candidates) {
    if (used.has(candidate.i) || used.has(candidate.j)) continue;
    used.add(candidate.i);
    used.add(candidate.j);
    pairs.push({ a: residues[candidate.i], b: residues[candidate.j], kind: candidate.kind });
  }
  return pairs;
}

/**
 * Base pairs for a whole structure, detected once and remembered for as long as
 * that structure is loaded. Two callers want the same answer — the header's
 * "base pairs" stat and the ladder's rungs — and before this they each ran
 * their own detection over the same chains.
 */
const basePairCache = new WeakMap<Protein, BasePair[]>();

export function basePairsFor(protein: Protein): BasePair[] {
  let pairs = basePairCache.get(protein);
  if (!pairs) {
    pairs = detectBasePairs(protein.chains.filter((chain) => chain.kind === 'nucleic'));
    basePairCache.set(protein, pairs);
  }
  return pairs;
}

function buildBasePairRungs(pairs: BasePair[]): THREE.InstancedMesh {
  const positions: Array<{ a: THREE.Vector3; b: THREE.Vector3 }> = [];
  for (const pair of pairs) {
    const a = fitBasePlane(pair.a);
    const b = fitBasePlane(pair.b);
    if (a && b) positions.push({ a: a.centroid, b: b.centroid });
  }
  const geometry = new THREE.CylinderGeometry(0.11, 0.11, 1, 8);
  const material = new THREE.MeshBasicMaterial({ color: 0xe8e8e8 });
  const mesh = new THREE.InstancedMesh(geometry, material, positions.length);
  const matrix = new THREE.Matrix4();
  const midpoint = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const quaternion = new THREE.Quaternion();
  for (let i = 0; i < positions.length; i++) {
    const { a, b } = positions[i];
    direction.subVectors(b, a);
    const length = direction.length();
    if (!Number.isFinite(length) || length < 1e-6) continue;
    direction.multiplyScalar(1 / length);
    quaternion.setFromUnitVectors(yAxis, direction);
    midpoint.addVectors(a, b).multiplyScalar(0.5);
    matrix.compose(midpoint, quaternion, new THREE.Vector3(1, length, 1));
    mesh.setMatrixAt(i, matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.name = 'nucleic-base-pairs';
  return mesh;
}

/** Include the final anchor so the terminal residue owns trace vertices too. */
function appendTerminalSample(samples: RibbonSample[], position: THREE.Vector3, owner: Residue): void {
  const previous = samples[samples.length - 1];
  samples.push({
    position: position.clone(),
    tangent: previous.tangent.clone(),
    normal: new THREE.Vector3(),
    binormal: new THREE.Vector3(),
    owner,
    taperFactor: 1,
  });
}

/** Build closed rectangular solids for all fitted bases in one backbone segment. */
function buildSlabMesh(
  planes: BasePlane[],
  thickness: number,
  opts: NucleicOptions,
  material: THREE.Material,
): THREE.Mesh | null {
  if (!planes.length) return null;
  const verticesPerSlab = 8;
  const positions = new Float32Array(planes.length * verticesPerSlab * 3);
  const colors = new Float32Array(planes.length * verticesPerSlab * 3);
  const residueIds = opts.residueIdOf ? new Float32Array(planes.length * verticesPerSlab) : null;
  const indices: number[] = [];
  const relative = new THREE.Vector3();
  const corner = new THREE.Vector3();
  const halfThickness = thickness / 2;

  for (let p = 0; p < planes.length; p++) {
    const plane = planes[p];
    let extentU = 0;
    let extentV = 0;
    for (const atom of plane.ringAtoms) {
      relative.set(atom.x, atom.y, atom.z).sub(plane.centroid);
      extentU = Math.max(extentU, Math.abs(relative.dot(plane.u)));
      extentV = Math.max(extentV, Math.abs(relative.dot(plane.v)));
    }
    extentU += BASE_SLAB_PAD;
    extentV += BASE_SLAB_PAD;

    const color = opts.colorOf(plane.residue);
    const residueId = opts.residueIdOf ? opts.residueIdOf(plane.residue) : 0;
    const baseVertex = p * verticesPerSlab;
    const signs: ReadonlyArray<readonly [number, number]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    for (let face = 0; face < 2; face++) {
      const normalSign = face === 0 ? 1 : -1;
      for (let c = 0; c < signs.length; c++) {
        const [su, sv] = signs[c];
        corner
          .copy(plane.centroid)
          .addScaledVector(plane.u, su * extentU)
          .addScaledVector(plane.v, sv * extentV)
          .addScaledVector(plane.normal, normalSign * halfThickness);
        const vertex = baseVertex + face * 4 + c;
        positions[vertex * 3] = corner.x;
        positions[vertex * 3 + 1] = corner.y;
        positions[vertex * 3 + 2] = corner.z;
        colors[vertex * 3] = color.r;
        colors[vertex * 3 + 1] = color.g;
        colors[vertex * 3 + 2] = color.b;
        if (residueIds) residueIds[vertex] = residueId;
      }
    }

    // Two faces, wound outward along +n and -n.
    indices.push(baseVertex, baseVertex + 1, baseVertex + 2, baseVertex, baseVertex + 2, baseVertex + 3);
    indices.push(baseVertex + 4, baseVertex + 6, baseVertex + 5, baseVertex + 4, baseVertex + 7, baseVertex + 6);
    // Four rim quads. The top-to-bottom winding points away from the slab.
    for (let side = 0; side < 4; side++) {
      const next = (side + 1) % 4;
      const top = baseVertex + side;
      const topNext = baseVertex + next;
      const bottom = baseVertex + 4 + side;
      const bottomNext = baseVertex + 4 + next;
      indices.push(top, bottom, bottomNext, top, bottomNext, topNext);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (residueIds) geometry.setAttribute('residueId', new THREE.BufferAttribute(residueIds, 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'nucleic-slabs';
  return mesh;
}

/** One instanced draw call for glycosidic sticks and backbone-to-C1′ stubs. */
function buildAttachmentMesh(planes: BasePlane[]): THREE.InstancedMesh | null {
  const atoms: Atom[] = [];
  const bonds: BondPair[] = [];
  const addStick = (from: Atom, to: Atom): void => {
    const offset = atoms.length;
    atoms.push(from, to);
    bonds.push({ a: offset, b: offset + 1 });
  };

  for (const plane of planes) {
    const { residue } = plane;
    const c1 = residue.c1;
    if (!c1) continue;
    const ring = nearestRingAtom(c1, plane.ringAtoms);
    if (ring) addStick(c1, ring);
    if (residue.anchor) addStick(residue.anchor, c1);
  }
  if (!bonds.length) return null;

  const mesh = buildBondMesh(atoms, bonds, { radius: 0.13, color: 0xd8d8d8 });
  mesh.name = 'nucleic-attachments';
  return mesh;
}

function nearestRingAtom(c1: Atom, ringAtoms: Atom[]): Atom | null {
  let nearest: Atom | null = null;
  let nearestDistanceSq = Infinity;
  for (const atom of ringAtoms) {
    const dx = atom.x - c1.x;
    const dy = atom.y - c1.y;
    const dz = atom.z - c1.z;
    const distanceSq = dx * dx + dy * dy + dz * dz;
    if (distanceSq < nearestDistanceSq) {
      nearest = atom;
      nearestDistanceSq = distanceSq;
    }
  }
  return nearest;
}

function coreRingAtoms(residue: Residue): Atom[] {
  const atomByName = new Map(residue.atoms.map((atom) => [atom.name, atom]));
  const names = atomByName.has('N9') ? PURINE_RING_NAMES : PYRIMIDINE_RING_NAMES;
  return names.flatMap((name) => {
    const atom = atomByName.get(name);
    return atom ? [atom] : [];
  });
}

/** Ring spheres and covalent ring bonds, each batched structure-wide. */
function buildBaseStickMeshes(residues: Residue[], opts: NucleicOptions): THREE.Mesh[] {
  const groups = new Map<number, { color: THREE.Color; atoms: Atom[] }>();
  for (const residue of residues) {
    for (const atom of coreRingAtoms(residue)) {
      const color = opts.colorOf(residue);
      const key = color.getHex();
      const group = groups.get(key) ?? { color: color.clone(), atoms: [] };
      group.atoms.push(atom);
      groups.set(key, group);
    }
  }
  if (!groups.size) return [];

  const sphereGeometry = new THREE.SphereGeometry(1, 12, 8);
  const meshes: THREE.Mesh[] = [];
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3(0.38, 0.38, 0.38);
  for (const group of groups.values()) {
    const spheres = new THREE.InstancedMesh(
      sphereGeometry,
      new THREE.MeshBasicMaterial({ color: group.color }),
      group.atoms.length,
    );
    for (let i = 0; i < group.atoms.length; i++) {
      const atom = group.atoms[i];
      position.set(atom.x, atom.y, atom.z);
      matrix.compose(position, new THREE.Quaternion(), scale);
      spheres.setMatrixAt(i, matrix);
    }
    spheres.instanceMatrix.needsUpdate = true;
    spheres.computeBoundingSphere();
    spheres.name = 'nucleic-stick-atoms';
    spheres.userData.nucleicAtomColor = group.color.getHex();
    meshes.push(spheres);
  }
  const atoms = [...groups.values()].flatMap((group) => group.atoms);
  const bonds = computeBonds(atoms);
  if (bonds.length) {
    const bondMesh = buildBondMesh(atoms, bonds, { radius: 0.1, color: 0xd8d8d8 });
    bondMesh.name = 'nucleic-stick-bonds';
    meshes.push(bondMesh);
  }
  return meshes;
}

function isFiniteVector(vector: THREE.Vector3): boolean {
  return Number.isFinite(vector.x) && Number.isFinite(vector.y) && Number.isFinite(vector.z);
}

/** Fail loudly in development: one NaN can silently blank an entire mesh. */
function assertFiniteMesh(mesh: THREE.Mesh): void {
  if (!import.meta.env?.DEV) return;
  for (const name of ['position', 'normal', 'color']) {
    const attribute = mesh.geometry.getAttribute(name);
    if (!attribute) continue;
    const values = attribute.array as ArrayLike<number>;
    for (let i = 0; i < values.length; i++) {
      if (!Number.isFinite(values[i])) throw new Error(`Non-finite ${name} value in nucleic geometry`);
    }
  }
}

/** Split on a missing anchor or a spatial break larger than 8.0 Å. */
function splitIntoSegments(residues: Residue[]): Residue[][] {
  const segments: Residue[][] = [];
  let current: Residue[] = [];
  let previous: Residue['anchor'] = null;

  for (const residue of residues) {
    const anchor = residue.anchor;
    if (!anchor) {
      if (current.length > 0) segments.push(current);
      current = [];
      previous = null;
      continue;
    }

    if (previous && squaredDistance(previous, anchor) > MAX_ANCHOR_DISTANCE_SQ) {
      if (current.length > 0) segments.push(current);
      current = [];
    }
    current.push(residue);
    previous = anchor;
  }

  if (current.length > 0) segments.push(current);
  return segments;
}

function squaredDistance(a: NonNullable<Residue['anchor']>, b: NonNullable<Residue['anchor']>): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  return dx * dx + dy * dy + dz * dz;
}
