/*
 * surface.ts — molecular surface representation (backlog 3.4).
 *
 * A Gaussian ("blobby") molecular surface. Each heavy atom contributes
 * exp(−s·((d/R)² − 1)) to a scalar field sampled on a regular grid, and the
 * ρ = 1 isosurface is extracted with THREE.MarchingCubes. A lone atom's
 * isosurface sits exactly on its van der Waals radius R; overlapping atoms
 * merge into the smooth envelope you expect from a surface representation,
 * which is what makes this cheaper and better-behaved than a true SES.
 *
 * Two things have to be right here, and both are easy to get subtly wrong —
 * they are the difference between a surface that wraps the protein and one
 * that floats beside it with its edges cut off:
 *
 *  1. Placement. THREE.MarchingCubes emits vertices in a normalised cube
 *     spanning [−1, 1]: field index i maps to f = 2i/S − 1, *not* i/S. Reading
 *     that output as [0, 1] leaves the mesh at twice its intended size and
 *     displaced by half a grid.
 *  2. Coverage. Its update() loop only visits cells 1 … S−3, so any part of the
 *     isosurface that reaches the last two layers is silently cut off. The grid
 *     is padded past the atoms far enough that the field has already decayed to
 *     zero before it gets there — and the polygon budget is sized from the grid,
 *     since overrunning it truncates the mesh mid-triangle just as visibly.
 *
 * The build is synchronous; see backlog 6.2 for moving it to a worker.
 */
import * as THREE from 'three';
import { MarchingCubes } from 'three/examples/jsm/objects/MarchingCubes.js';

/** One atom's contribution to the field. */
export interface SurfaceAtom {
  x: number;
  y: number;
  z: number;
  /** van der Waals radius, Å. */
  radius: number;
}

export interface SurfaceOptions {
  /** Added to every van der Waals radius — 1.4 Å gives a solvent-accessible surface. */
  probe?: number;
  /** Target grid spacing, Å. Smaller is smoother and much slower. */
  spacing?: number;
  /** Hard cap on the grid side. Memory and time both scale with its cube. */
  maxGrid?: number;
  /** Gaussian falloff. Higher = tighter around each atom, less blending. */
  sharpness?: number;
}

export interface SurfaceMesh {
  /** World-space vertex positions, 3 per vertex — the transform is baked in. */
  positions: Float32Array;
  normals: Float32Array;
  /** For each vertex, the index of the atom that dominates the field there. */
  atomIndex: Int32Array;
  triangles: number;
  /** Grid side and spacing actually used, for the status line. */
  gridSide: number;
  spacing: number;
  /** True if the polygon budget was hit and the mesh is incomplete. */
  truncated: boolean;
}

const ISO = 1.0;

/**
 * Where an atom's contribution falls below `eps` and can be skipped, as a
 * multiple of its radius: exp(−s·(t² − 1)) = eps  ⟹  t = √(1 + ln(1/eps)/s).
 */
function cutoffFactor(sharpness: number, eps = 0.004): number {
  return Math.sqrt(1 + Math.log(1 / eps) / sharpness);
}

/** First owning atom found in the 3×3×3 block around a grid sample, or −1. */
function nearestOwner(owner: Int32Array, side: number, side2: number, i: number, j: number, k: number): number {
  for (let dk = -1; dk <= 1; dk++) {
    const kk = k + dk;
    if (kk < 0 || kk >= side) continue;
    for (let dj = -1; dj <= 1; dj++) {
      const jj = j + dj;
      if (jj < 0 || jj >= side) continue;
      for (let di = -1; di <= 1; di++) {
        const ii = i + di;
        if (ii < 0 || ii >= side) continue;
        const o = owner[kk * side2 + jj * side + ii];
        if (o >= 0) return o;
      }
    }
  }
  return -1;
}

/**
 * Sample the Gaussian field over a padded cubic grid and march it. Returns
 * world-space geometry plus, per vertex, the atom that dominates the field
 * there — which is what lets the caller colour the surface per residue.
 */
export function buildSurface(atoms: SurfaceAtom[], opts: SurfaceOptions = {}): SurfaceMesh | null {
  const probe = opts.probe ?? 0;
  const targetSpacing = opts.spacing ?? 0.6;
  // The cap is a memory decision, not a quality one: MarchingCubes allocates
  // three side³ buffers up front, so 128 already costs ~60 MB transiently.
  const maxGrid = opts.maxGrid ?? 128;
  const sharpness = opts.sharpness ?? 2.5;
  if (!atoms.length) return null;

  const cut = cutoffFactor(sharpness);

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let maxR = 0;
  for (const a of atoms) {
    if (a.x < minX) minX = a.x;
    if (a.y < minY) minY = a.y;
    if (a.z < minZ) minZ = a.z;
    if (a.x > maxX) maxX = a.x;
    if (a.y > maxY) maxY = a.y;
    if (a.z > maxZ) maxZ = a.z;
    const r = a.radius + probe;
    if (r > maxR) maxR = r;
  }
  if (!Number.isFinite(minX)) return null;

  // The field is identically zero more than `reach` from every atom, so a cube
  // that clears the atom bounds by that much already contains the whole
  // isosurface. PAD_CELLS more keeps it off the layers update() never visits.
  const reach = maxR * cut;
  const PAD_CELLS = 3;
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ) + 2 * reach;
  const side = Math.min(maxGrid, Math.max(32, Math.ceil(span / targetSpacing) + 2 * PAD_CELLS));
  const h = span / Math.max(1, side - 2 * PAD_CELLS);

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  // Grid point (i,j,k) sits at origin + (i,j,k)·h, centred on the atom bounds.
  const ox = cx - ((side - 1) * h) / 2;
  const oy = cy - ((side - 1) * h) / 2;
  const oz = cz - ((side - 1) * h) / 2;

  // Triangle count grows with the *area* of the surface, i.e. with side², and
  // overrunning the budget truncates the mesh mid-triangle — one of the two
  // ways this ends up looking clipped. 4HHB at side 128 lands on side²·9.4, so
  // the multiplier leaves ~2.5× headroom over a real, convoluted structure;
  // `truncated` reports it if even that is not enough.
  const maxPoly = Math.min(1_000_000, Math.max(150_000, side * side * 24));
  const material = new THREE.MeshBasicMaterial();
  const mc = new MarchingCubes(side, material, false, false, maxPoly);
  mc.isolation = ISO;

  const field = mc.field;
  const owner = new Int32Array(field.length).fill(-1);
  const best = new Float32Array(field.length);
  const side2 = side * side;

  for (let n = 0; n < atoms.length; n++) {
    const a = atoms[n];
    const R = a.radius + probe;
    const invR2 = 1 / (R * R);
    const rr = R * cut;
    const rr2 = rr * rr;

    const i0 = Math.max(0, Math.ceil((a.x - rr - ox) / h));
    const i1 = Math.min(side - 1, Math.floor((a.x + rr - ox) / h));
    const j0 = Math.max(0, Math.ceil((a.y - rr - oy) / h));
    const j1 = Math.min(side - 1, Math.floor((a.y + rr - oy) / h));
    const k0 = Math.max(0, Math.ceil((a.z - rr - oz) / h));
    const k1 = Math.min(side - 1, Math.floor((a.z + rr - oz) / h));

    for (let k = k0; k <= k1; k++) {
      const dz = oz + k * h - a.z;
      const dz2 = dz * dz;
      const kOff = k * side2;
      for (let j = j0; j <= j1; j++) {
        const dy = oy + j * h - a.y;
        const zy2 = dz2 + dy * dy;
        if (zy2 > rr2) continue;
        const jOff = kOff + j * side;
        for (let i = i0; i <= i1; i++) {
          const dx = ox + i * h - a.x;
          const d2 = zy2 + dx * dx;
          if (d2 > rr2) continue;
          const v = Math.exp(-sharpness * (d2 * invR2 - 1));
          const q = jOff + i;
          field[q] += v;
          // The dominant atom at this sample owns it — that is the atom whose
          // colour the surface takes on nearby.
          if (v > best[q]) {
            best[q] = v;
            owner[q] = n;
          }
        }
      }
    }
  }

  mc.update();

  // MarchingCubes.count is a *vertex* count; positionArray holds count·3 floats.
  const verts = mc.count;
  const count = verts * 3;
  const truncated = verts / 3 > maxPoly;
  if (!verts) return null;

  // MarchingCubes works in a normalised cube spanning [−1, 1]; a vertex at
  // field index i comes back as f = 2i/S − 1, so world = origin + (f + 1)·S·h/2.
  const half = (side * h) / 2;
  const positions = new Float32Array(count);
  const normals = new Float32Array(count);
  const atomIndex = new Int32Array(verts);
  const src = mc.positionArray;
  const nsrc = mc.normalArray;

  for (let v = 0; v < verts; v++) {
    const p = v * 3;
    const wx = ox + half + src[p] * half;
    const wy = oy + half + src[p + 1] * half;
    const wz = oz + half + src[p + 2] * half;
    positions[p] = wx;
    positions[p + 1] = wy;
    positions[p + 2] = wz;
    // MarchingCubes caches the *negative* field gradient, which already points
    // out of the blob, and the world transform is a uniform scale — so the only
    // thing left is to normalise (it hands back raw central differences).
    const nx = nsrc[p];
    const ny = nsrc[p + 1];
    const nz = nsrc[p + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    normals[p] = nx / len;
    normals[p + 1] = ny / len;
    normals[p + 2] = nz / len;

    const gi = Math.min(side - 1, Math.max(0, Math.round((wx - ox) / h)));
    const gj = Math.min(side - 1, Math.max(0, Math.round((wy - oy) / h)));
    const gk = Math.min(side - 1, Math.max(0, Math.round((wz - oz) / h)));
    let o = owner[gk * side2 + gj * side + gi];
    // A vertex sits between samples, so the nearest one can (just) fall outside
    // every atom's cutoff and own nothing. Widen to its neighbours rather than
    // leave the vertex uncoloured.
    if (o < 0) o = nearestOwner(owner, side, side2, gi, gj, gk);
    atomIndex[v] = o;
  }

  material.dispose();

  return { positions, normals, atomIndex, triangles: verts / 3, gridSide: side, spacing: h, truncated };
}
