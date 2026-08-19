/*
 * density.ts — contour meshes for electron-density maps (backlog2 2.1).
 *
 * The map grid (dims × dims × dims, x-fastest) is placed into a padded cubic
 * THREE.MarchingCubes field, the non-map region is pinned to a sentinel on the
 * opposite side of the isosurface so no phantom surface forms at the box edge,
 * and the extracted mesh is mapped from field coordinates back to world space
 * via the cell + axis_order permutation.
 */
import * as THREE from 'three';
import { MarchingCubes } from 'three/examples/jsm/objects/MarchingCubes.js';
import type { DensityMap } from './map';

/**
 * Fractional → orthogonal cell matrix for cell (a,b,c) and angles (α,β,γ),
 * using the standard crystallographic convention (a along x, b in the xy-plane).
 */
function cellMatrix(a: number, b: number, c: number, alphaDeg: number, betaDeg: number, gammaDeg: number): number[][] {
  const ca = Math.cos((alphaDeg * Math.PI) / 180);
  const cb = Math.cos((betaDeg * Math.PI) / 180);
  const cg = Math.cos((gammaDeg * Math.PI) / 180);
  const sg = Math.sin((gammaDeg * Math.PI) / 180);
  const vz = Math.sqrt(Math.max(0, 1 - ca * ca - cb * cb - cg * cg + 2 * ca * cb * cg)) / sg;
  return [
    [a, b * cg, c * cb],
    [0, b * sg, (c * (ca - cb * cg)) / sg],
    [0, 0, c * vz],
  ];
}

/** The map occupies grid indices PAD … PAD+dims−1, leaving a sentinel border. */
const PAD = 1;

/**
 * The world transform for a contour extracted from a padded MarchingCubes grid
 * of side S: MarchingCubes coordinate → grid index → map array voxel →
 * fractional (via axis_order) → orthogonal world (via the cell).
 *
 * The first step is the one worth spelling out. MarchingCubes emits vertices in
 * a normalised cube spanning [−1, 1], where field index i comes back as
 * f = 2i/S − 1 — so the inverse is i = (f + 1)·S/2, not f·S. Reading the output
 * as if it spanned [0, 1] puts the contour at twice its size, a whole grid away
 * from the structure it belongs to.
 */
function mapTransformMatrix(map: DensityMap, S: number): THREE.Matrix4 {
  const M = cellMatrix(map.cellSize[0], map.cellSize[1], map.cellSize[2], map.cellAngles[0], map.cellAngles[1], map.cellAngles[2]);
  const [ax0, ax1, ax2] = map.axisOrder;
  const m = new THREE.Matrix4();
  const te = m.elements;
  // voxel_i = (f_i + 1)·S/2 − PAD, fraction along that axis = origin + voxel/dims:
  //   world[r] = Σ_i M[r][axisOrder[i]] · (origin[axisOrder[i]] + c_i + k_i·f_i)
  for (let i = 0; i < 3; i++) {
    const axis = i === 0 ? ax0 : i === 1 ? ax1 : ax2;
    const k = S / (2 * map.dims[i]);
    const c = map.origin[axis] + (S / 2 - PAD) / map.dims[i];
    for (let r = 0; r < 3; r++) {
      te[i * 4 + r] = M[r][axis] * k;
      te[12 + r] += M[r][axis] * c;
    }
  }
  te[15] = 1;
  return m;
}

/**
 * Extract an isosurface at `levelSigma` σ above the map mean as a translucent
 * mesh. Reuses THREE.MarchingCubes on a cubic grid padded to the longest axis.
 */
export function buildContourMesh(map: DensityMap, levelSigma: number, color: number, opacity = 0.55): THREE.Mesh {
  const [dx, dy, dz] = map.dims;
  // MarchingCubes.update() only visits cells 1 … S−3, so the map needs a border
  // it can be clipped against instead of losing its own outermost voxels.
  const S = Math.max(dx, dy, dz) + 2 * PAD;
  const level = map.mean + levelSigma * map.sigma;

  const material = new THREE.MeshStandardMaterial({
    color,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    depthWrite: false,
    roughness: 0.7,
    metalness: 0.0,
  });
  const mc = new MarchingCubes(S, material, false, false, 400000);
  mc.isolation = level;

  // Pin non-map cells to the opposite side of the isosurface so no phantom
  // shell forms where the map box ends.
  const sentinel = level > 0 ? -1e6 : 1e6;
  mc.field.fill(sentinel);

  const values = map.values;
  for (let k = 0; k < dz; k++) {
    const foff = (k + PAD) * S * S;
    const moff = k * dx * dy;
    for (let j = 0; j < dy; j++) {
      const f = foff + (j + PAD) * S + PAD;
      const mv = moff + j * dx;
      for (let i = 0; i < dx; i++) mc.field[f + i] = values[mv + i];
    }
  }

  mc.update();
  mc.matrixAutoUpdate = false;
  mc.matrix.copy(mapTransformMatrix(map, S));
  mc.name = 'density';
  return mc;
}
