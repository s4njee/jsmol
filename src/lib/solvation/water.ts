/*
 * water.ts — ported from ~/projects/physics/test1/protein.js (solvation
 * section): packing a box of water at liquid density around the solute, the
 * rendered water molecule, the simulation cell, and the shared constants the
 * build message needs.
 */
import * as THREE from 'three';
import type { Solute } from './solute.js';

/** Water's collider radius. 1.4 Å puts O–O contact at 2.8 Å (real water), and
 *  contact with a backbone oxygen at 2.92 Å — the H-bond distance. The force
 *  field's well therefore has its minimum in the right place for free. */
export const WATER_R = 1.4;
const SITE = 3.104; // lattice pitch → 1 water per 29.9 Å³, liquid water at 300 K
const JITTER = 0.15; // keeps the lattice from crystallising the start state

export const GAMMA = 6.0; // Langevin friction, per solver second (Rapier linear damping)
// A solver convenience, not g/cm³: chosen so a 1.4 Å ball comes out at mass ≈ 1.
export const WATER_DENSITY = 0.087;
/** Hydration-shell classification → colour: bulk · second shell · first shell. */
export const SHELL_COLOR = [0x1d2c52, 0x3f7fc4, 0x76ecff];
export const SHELL_NAME = ['bulk', 'second shell', 'first shell'];

/** Deterministic RNG (mulberry32), shared by packing and initial velocities. */
export function mulberry32(a: number): () => number {
  let seed = a | 0;
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Shoemake: uniform on SO(3), so the start state has no orientational order
 *  for the alignment torque to inherit. */
export function randomQuat(rand: () => number): [number, number, number, number] {
  const u1 = rand();
  const u2 = rand();
  const u3 = rand();
  const a = Math.sqrt(1 - u1);
  const b = Math.sqrt(u1);
  return [
    a * Math.sin(2 * Math.PI * u2),
    a * Math.cos(2 * Math.PI * u2),
    b * Math.sin(2 * Math.PI * u3),
    b * Math.cos(2 * Math.PI * u3),
  ];
}

export interface WaterBox {
  /** Water centres (xyz interleaved), relative to the solute centroid. */
  pos: Float32Array;
  n: number;
  pad: number;
  /** Simulation cell, centred on the solute centroid. */
  box: { min: [number, number, number]; max: [number, number, number] };
  /** Bulk number density of the water actually placed — the normalising
   *  constant for g(r), so it must come from the real filled volume. */
  density: number;
  freeSites: number;
}

/* Uniform hash over the (never-moving) solute atoms, for overlap rejection. */
function atomGrid(st: Solute, cellSize: number) {
  const n = st.n;
  const p = st.pos;
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, p[i * 3]);
    x1 = Math.max(x1, p[i * 3]);
    y0 = Math.min(y0, p[i * 3 + 1]);
    y1 = Math.max(y1, p[i * 3 + 1]);
    z0 = Math.min(z0, p[i * 3 + 2]);
    z1 = Math.max(z1, p[i * 3 + 2]);
  }
  const pad = cellSize;
  x0 -= pad;
  y0 -= pad;
  z0 -= pad;
  const nx = Math.max(1, Math.ceil((x1 + pad - x0) / cellSize));
  const ny = Math.max(1, Math.ceil((y1 + pad - y0) / cellSize));
  const nz = Math.max(1, Math.ceil((z1 + pad - z0) / cellSize));
  const head = new Int32Array(nx * ny * nz).fill(-1);
  const next = new Int32Array(n).fill(-1);
  const ci = (i: number, j: number, k: number) => (j * nz + k) * nx + i;
  for (let a = 0; a < n; a++) {
    const i = Math.min(nx - 1, Math.max(0, Math.floor((p[a * 3] - x0) / cellSize)));
    const j = Math.min(ny - 1, Math.max(0, Math.floor((p[a * 3 + 1] - y0) / cellSize)));
    const k = Math.min(nz - 1, Math.max(0, Math.floor((p[a * 3 + 2] - z0) / cellSize)));
    const c = ci(i, j, k);
    next[a] = head[c];
    head[c] = a;
  }
  return { head, next, nx, ny, nz, x0, y0, z0, cellSize, ci };
}

/**
 * Fill a box around the solute with water at liquid density.
 *
 * The padding is solved for: a user asking for N waters gets a box that holds
 * exactly N at liquid density, so the water-count slider changes the box size
 * rather than the density. Bisect the padding on the count of free lattice
 * sites.
 */
export function packWaters(st: Solute, want: number, seed = 7): WaterBox {
  const maxR = Math.max(...st.rad);
  const clearance = WATER_R + JITTER * Math.sqrt(3) + 0.1; // no start-state overlap
  const grid = atomGrid(st, maxR + clearance);
  const p = st.pos;

  const occupied = (x: number, y: number, z: number): boolean => {
    const g = grid;
    const i = Math.floor((x - g.x0) / g.cellSize);
    const j = Math.floor((y - g.y0) / g.cellSize);
    const k = Math.floor((z - g.z0) / g.cellSize);
    for (let dj = -1; dj <= 1; dj++) {
      const jj = j + dj;
      if (jj < 0 || jj >= g.ny) continue;
      for (let dk = -1; dk <= 1; dk++) {
        const kk = k + dk;
        if (kk < 0 || kk >= g.nz) continue;
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          if (ii < 0 || ii >= g.nx) continue;
          for (let a = g.head[g.ci(ii, jj, kk)]; a !== -1; a = g.next[a]) {
            const dx = x - p[a * 3];
            const dy = y - p[a * 3 + 1];
            const dz = z - p[a * 3 + 2];
            const rr = st.rad[a] + clearance;
            if (dx * dx + dy * dy + dz * dz < rr * rr) return true;
          }
        }
      }
    }
    return false;
  };

  // Walk the lattice inside `pad`, either counting free sites or collecting them.
  const sweep = (pad: number, out: number[] | null): number => {
    const hx = st.ext[0] + pad;
    const hy = st.ext[1] + pad;
    const hz = st.ext[2] + pad;
    const nx = Math.floor((2 * hx) / SITE);
    const ny = Math.floor((2 * hy) / SITE);
    const nz = Math.floor((2 * hz) / SITE);
    const ox = -((nx - 1) * SITE) / 2;
    const oy = -((ny - 1) * SITE) / 2;
    const oz = -((nz - 1) * SITE) / 2;
    let count = 0;
    for (let j = 0; j < ny; j++) {
      for (let k = 0; k < nz; k++) {
        for (let i = 0; i < nx; i++) {
          const x = ox + i * SITE;
          const y = oy + j * SITE;
          const z = oz + k * SITE;
          if (occupied(x, y, z)) continue;
          count++;
          if (out) out.push(x, y, z);
        }
      }
    }
    return count;
  };

  let lo = 1.0;
  let hi = 4.0;
  while (sweep(hi, null) < want && hi < 40) hi *= 1.6; // grow until it fits
  for (let it = 0; it < 14; it++) {
    // then bisect to snug
    const mid = (lo + hi) / 2;
    if (sweep(mid, null) < want) lo = mid;
    else hi = mid;
  }
  const pad = hi;

  const sites: number[] = [];
  const free = sweep(pad, sites);
  const nSite = sites.length / 3;

  // Shuffle before truncating, so asking for fewer waters than the box holds
  // thins the liquid uniformly instead of leaving a filled slab and a vacuum.
  const rand = mulberry32(seed);
  const order = new Int32Array(nSite);
  for (let i = 0; i < nSite; i++) order[i] = i;
  for (let i = nSite - 1; i > 0; i--) {
    const j = (rand() * (i + 1)) | 0;
    const t = order[i];
    order[i] = order[j];
    order[j] = t;
  }

  const n = Math.min(want, nSite);
  const pos = new Float32Array(n * 3);
  for (let w = 0; w < n; w++) {
    const s = order[w] * 3;
    pos[w * 3] = sites[s] + (rand() * 2 - 1) * JITTER;
    pos[w * 3 + 1] = sites[s + 1] + (rand() * 2 - 1) * JITTER;
    pos[w * 3 + 2] = sites[s + 2] + (rand() * 2 - 1) * JITTER;
  }

  const half: [number, number, number] = [st.ext[0] + pad, st.ext[1] + pad, st.ext[2] + pad];
  return {
    pos,
    n,
    pad,
    box: { min: [-half[0], -half[1], -half[2]], max: half },
    density: n / (free * SITE * SITE * SITE),
    freeSites: free,
  };
}

/**
 * One water molecule as a single instanced geometry.
 *
 * A rigid-body engine gives one collider and one transform per body, so water
 * is a single sphere to the solver. But orientation is the whole point of a
 * hydration shell, so the RENDERED molecule is a real three-atom water whose
 * dipole runs along local +Y — the force field applies a torque to that axis,
 * and the shell's dipole ordering is visible. Built in units of the collider
 * radius, since BodyList scales a ball's unit mesh by its radius.
 */
export function waterGeometry(): THREE.BufferGeometry {
  const BOND = 0.9572 / WATER_R; // real O–H, in collider radii
  const HALF = (104.52 / 2) * Math.PI / 180;
  const O_R = 0.6;
  const H_R = 0.3;

  const parts = [
    { g: new THREE.SphereGeometry(O_R, 16, 12), at: [0, 0, 0], c: [1.0, 1.0, 1.0] },
    { g: new THREE.SphereGeometry(H_R, 10, 8), at: [Math.sin(HALF) * BOND, Math.cos(HALF) * BOND, 0], c: [0.72, 0.78, 0.92] },
    { g: new THREE.SphereGeometry(H_R, 10, 8), at: [-Math.sin(HALF) * BOND, Math.cos(HALF) * BOND, 0], c: [0.72, 0.78, 0.92] },
  ];

  let nv = 0;
  let ni = 0;
  for (const pt of parts) {
    nv += pt.g.attributes.position.count;
    ni += pt.g.index?.count ?? 0;
  }
  const pos = new Float32Array(nv * 3);
  const nrm = new Float32Array(nv * 3);
  const col = new Float32Array(nv * 3);
  const idx = new Uint16Array(ni);
  let vo = 0;
  let io = 0;

  for (const pt of parts) {
    const P = pt.g.attributes.position.array as Float32Array;
    const N = pt.g.attributes.normal.array as Float32Array;
    const idxAttr = pt.g.index;
    if (!idxAttr) continue;
    const I = idxAttr.array as Uint16Array;
    const cnt = pt.g.attributes.position.count;
    for (let i = 0; i < cnt; i++) {
      pos[(vo + i) * 3] = P[i * 3] + pt.at[0];
      pos[(vo + i) * 3 + 1] = P[i * 3 + 1] + pt.at[1];
      pos[(vo + i) * 3 + 2] = P[i * 3 + 2] + pt.at[2];
      nrm[(vo + i) * 3] = N[i * 3];
      nrm[(vo + i) * 3 + 1] = N[i * 3 + 1];
      nrm[(vo + i) * 3 + 2] = N[i * 3 + 2];
      col[(vo + i) * 3] = pt.c[0];
      col[(vo + i) * 3 + 1] = pt.c[1];
      col[(vo + i) * 3 + 2] = pt.c[2];
    }
    for (let i = 0; i < I.length; i++) idx[io + i] = I[i] + vo;
    vo += cnt;
    io += I.length;
    pt.g.dispose();
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  // Per-vertex colour shades H against O; the per-INSTANCE colour on top of it
  // carries the hydration-shell classification. three multiplies them.
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

/** The simulation cell, drawn as an unlit wireframe so the box reads as a
 *  boundary condition rather than as an object in the scene. */
export function cellWireframe(box: { min: [number, number, number]; max: [number, number, number] }): THREE.LineSegments {
  const [ax, ay, az] = box.min;
  const [bx, by, bz] = box.max;
  const v = [
    [ax, ay, az],
    [bx, ay, az],
    [bx, by, az],
    [ax, by, az],
    [ax, ay, bz],
    [bx, ay, bz],
    [bx, by, bz],
    [ax, by, bz],
  ];
  const e = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];
  const arr = new Float32Array(e.length * 3);
  e.forEach((vi, i) => {
    arr[i * 3] = v[vi][0];
    arr[i * 3 + 1] = v[vi][1];
    arr[i * 3 + 2] = v[vi][2];
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  const m = new THREE.LineBasicMaterial({ color: 0x3b4668, transparent: true, opacity: 0.55 });
  const lines = new THREE.LineSegments(g, m);
  lines.frustumCulled = false;
  return lines;
}
