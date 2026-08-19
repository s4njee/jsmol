/*
 * bonds.ts — distance-based covalent bond detection and instanced rendering.
 *
 * Bonding here is a viewer-grade heuristic: any two heavy atoms closer than a
 * cutoff are treated as covalently bonded. Real chemistry (hybridization,
 * formal charges, residue templates) is out of scope. Bonds are rendered as
 * one instanced cylinder per pair, so a whole protein costs a single draw call.
 */

import * as THREE from 'three';
import type { Atom } from './pdb';

/** An unordered covalent pair: indices into the `atoms` array passed to computeBonds. */
export interface BondPair {
  a: number;
  b: number;
}

/**
 * Distance-based covalent bond detection (a viewer-grade heuristic, not a
 * proper valence model). Skips hydrogen entirely. Returns each pair once.
 * @param atoms  atoms to bond (caller passes the heavy atoms it wants shown)
 * @param cutoff  bonding distance in Å, default 2.0
 */
export function computeBonds(atoms: Atom[], cutoff = 2.0): BondPair[] {
  // Keep only heavy atoms, preserving input order. The returned pairs index
  // THIS filtered array — pass the same filtered array to buildBondMesh so
  // pair indices and atom positions stay aligned.
  const heavy: Atom[] = [];
  for (const atom of atoms) {
    if (atom.element !== 'H') heavy.push(atom);
  }

  const cutoffSq = cutoff * cutoff;
  const cell = cutoff;
  const pairs: BondPair[] = [];

  // Uniform-grid spatial hash: atoms are bucketed by floor(coord / cell) and
  // each atom only tests the already-inserted atoms in its 27 neighboring
  // cells. Any pair within cutoff shares or adjoins cells, so bucketing can
  // never lose a pair. This turns the O(n²) all-pairs scan into ~O(n):
  // hemoglobin (~4.4k heavy atoms) drops from ~10M distance tests to a few
  // hundred thousand.
  //
  // Bucket keys are a mixed-radix integer of the cell index with a per-call
  // base `B` chosen from the axis bounds (plus ±1 slack for the neighbor
  // search). Injective by construction, so each bucket is visited at most once
  // per atom and no dedupe pass is needed.
  let minCx = Infinity;
  let maxCx = -Infinity;
  let minCy = Infinity;
  let maxCy = -Infinity;
  let minCz = Infinity;
  let maxCz = -Infinity;
  for (const a of heavy) {
    const cx = Math.floor(a.x / cell);
    const cy = Math.floor(a.y / cell);
    const cz = Math.floor(a.z / cell);
    if (cx < minCx) minCx = cx;
    if (cx > maxCx) maxCx = cx;
    if (cy < minCy) minCy = cy;
    if (cy > maxCy) maxCy = cy;
    if (cz < minCz) minCz = cz;
    if (cz > maxCz) maxCz = cz;
  }
  const B = Math.max(maxCx - minCx, maxCy - minCy, maxCz - minCz) + 3;
  const ox = minCx - 1;
  const oy = minCy - 1;
  const oz = minCz - 1;
  const key = (cx: number, cy: number, cz: number) => (cx - ox) * B * B + (cy - oy) * B + (cz - oz);

  const grid = new Map<number, number[]>();

  for (let i = 0; i < heavy.length; i++) {
    const a = heavy[i];
    const cx = Math.floor(a.x / cell);
    const cy = Math.floor(a.y / cell);
    const cz = Math.floor(a.z / cell);

    // Only j < i are in the grid, so every emitted pair has a < b and the
    // output order is deterministic: ascending b, then each b's a's in cell
    // scan order — the same shape as the old nested loop.
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const cellList = grid.get(key(cx + dx, cy + dy, cz + dz));
          if (!cellList) continue;
          for (const j of cellList) {
            const b = heavy[j];
            const ddx = a.x - b.x;
            const ddy = a.y - b.y;
            const ddz = a.z - b.z;
            if (ddx * ddx + ddy * ddy + ddz * ddz <= cutoffSq) pairs.push({ a: j, b: i });
          }
        }
      }
    }

    let list = grid.get(key(cx, cy, cz));
    if (!list) grid.set(key(cx, cy, cz), (list = []));
    list.push(i);
  }

  return pairs;
}

// The unit cylinder the shared geometry is built from is centered on the
// origin and extends along +Y; every instance is a rigid transform of that.
const UP = new THREE.Vector3(0, 1, 0);

// Reused temporaries: a large protein has thousands of bonds, and per-bond
// allocation churns the GC. Safe to share — writeBondMatrix reads only its
// inputs and writes only the output matrix.
const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();

/**
 * Write one bond's instance matrix into `m`: translate to the bond midpoint,
 * rotate the unit cylinder's +Y axis onto the bond direction, then scale to
 * (radius, length, radius).
 * @returns the bond length in Å, or 0 when both endpoints coincide — in that
 *   case `m` is left untouched and the caller should skip the bond.
 */
function writeBondMatrix(m: THREE.Matrix4, p: THREE.Vector3, q: THREE.Vector3, radius: number): number {
  _dir.subVectors(q, p);
  const length = _dir.length();
  if (length === 0) return 0;
  _dir.divideScalar(length);
  _mid.addVectors(p, q).multiplyScalar(0.5);
  _quat.setFromUnitVectors(UP, _dir);
  _scale.set(radius, length, radius);
  m.compose(_mid, _quat, _scale);
  return length;
}

/**
 * Instanced cylinder mesh: one cylinder per bond, centered on the bond
 * midpoint, oriented along the bond, radius ~0.12 Å, height = bond length.
 * @param options.radius  cylinder radius, default 0.12
 * @param options.color   hex color, default 0x8b7a65 (a dim warm gray)
 */
export function buildBondMesh(
  atoms: Atom[],
  bonds: BondPair[],
  options?: { radius?: number; color?: number },
): THREE.InstancedMesh {
  const radius = options?.radius ?? 0.12;
  const color = options?.color ?? 0x8b7a65;

  // Unit-radius, unit-height, 6-sided prism centered on the origin; the same
  // geometry is shared by every instance and reposed per bond.
  const geometry = new THREE.CylinderGeometry(1, 1, 1, 6, 1);
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.0 });
  const mesh = new THREE.InstancedMesh(geometry, material, bonds.length);
  mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);

  // Reused matrix across all instances (setMatrixAt copies its contents).
  const matrix = new THREE.Matrix4();

  // `bonds` index `atoms` — the same heavy-atom array computeBonds returned
  // its pairs against — so bond.a / bond.b line up with atom positions.
  const pa = new THREE.Vector3();
  const pb = new THREE.Vector3();
  let written = 0;
  for (const bond of bonds) {
    const a = atoms[bond.a];
    const b = atoms[bond.b];
    pa.set(a.x, a.y, a.z);
    pb.set(b.x, b.y, b.z);
    const length = writeBondMatrix(matrix, pa, pb, radius);
    if (length === 0) continue; // identical coordinates — nothing to render
    mesh.setMatrixAt(written, matrix);
    written++;
  }

  // A skipped (zero-length) bond leaves fewer instances than pairs; trim the
  // count so the buffer holds exactly the rendered cylinders.
  mesh.count = written;
  mesh.instanceMatrix.needsUpdate = true;

  // Bounds must reflect the placed instances rather than the unit geometry,
  // or a far protein could be frustum-culled away by an early distance check.
  mesh.computeBoundingSphere();

  return mesh;
}
