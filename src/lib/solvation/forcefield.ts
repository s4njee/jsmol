/*
 * forcefield.ts — ported from ~/projects/physics/test1/forcefield.js and
 * trimmed to the solvation paths the viewer needs.
 *
 * A molecular force field layered on top of the rigid-body solver. It is NOT
 * molecular dynamics: this runs at 1/60 s steps on a rigid-body engine whose
 * job is to keep spheres from overlapping. What it reproduces is the *structure*
 * solvation is described by, from the three interactions that actually set it:
 * excluded volume (free), directional binding to polar atoms (an attractive
 * well whose minimum sits exactly at collider contact, ~2.9 Å), and water-water
 * cohesion (so the liquid holds together and the shell exchanges rather than
 * freezes). Plus a Langevin thermostat, because a hydration shell is defined by
 * what survives thermal motion.
 *
 * Dependency-free: it never imports Rapier, it only calls methods on the body
 * handles the worker passes in (see RigidBodyHandle). The constants are tuned
 * against the real Rapier solver — do not re-tune them.
 */

import { T_REF, bindScale } from './calibration.js';

/** The body-handle surface the field needs from the physics worker. */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}
export interface RigidBodyHandle {
  translation(): Vec3;
  linvel(): Vec3;
  angvel(): Vec3;
  rotation(): Quat;
  applyImpulse(i: Vec3, wake: boolean): void;
  applyTorqueImpulse(t: Vec3, wake: boolean): void;
  setLinvel(v: Vec3, wake: boolean): void;
  setAngvel(v: Vec3, wake: boolean): void;
  mass(): number;
}

export interface FieldTune {
  temp?: number;
  align?: number;
  cohesion?: number;
}

export interface FieldCfg {
  /** Index of the first water body (solute bodies are 0..wat0-1). */
  wat0: number;
  nWat: number;
  waterR: number;
  /** Solute positions, xyz interleaved, in the same frame as the bodies. */
  apos: Float32Array;
  arole: Uint8Array;
  arad: Float32Array;
  box: { min: number[]; max: number[] };
  /** Bulk water number density (g(r) normalisation). */
  density: number;
  nPolar: number;
  tune?: FieldTune;
  bodies: { body: RigidBodyHandle }[];
}

export interface FieldReport {
  shell: Uint8Array;
  gr: Float32Array;
  grMax: number;
  grPeak: number;
  grPeakR: number;
  /**
   * Histogram samples behind `gr`. A g(r) read a second after the run starts is
   * mostly noise — it was reading ~14× bulk on one structure and ~0.3× on
   * another before either had settled — so the plot has to be able to say how
   * much evidence is under it (backlog3 1.3).
   */
  grSamples: number;
  firstShell: number;
  secondShell: number;
  bulk: number;
  order: number;
  orderN: number;
  temp: number;
  /** Measured per-axis RMS speed, in solver units (see v0Ref). */
  rmsV: number;
  /** Thermostat target at the current temperature, same units as rmsV. */
  v0: number;
  /**
   * The same target at the 300 K reference the model was tuned at. rmsV and v0
   * are solver units — an "Å/s" that is eleven orders of magnitude off real
   * water — so nothing physical can be read off them directly. Their ratio to
   * this reference is the part that means something, and it is what the UI
   * reports (backlog3 1.2).
   */
  v0Ref: number;
}

export interface ForceField {
  apply(hStep: number): void;
  setMass(m: number): void;
  tune(m: FieldTune): void;
  report(): FieldReport;
  resetGr(): void;
  readonly temp: number;
}

/* Well depths, in solver units — an acceleration at this scene's scale, NOT
   kJ/mol and not convertible to one: the solver's time base is 1/60 s per step,
   not femtoseconds. Only the ratios between these numbers, and their ratio to
   the thermal noise at the 300 K reference, carry meaning (backlog3 1.2).
   Ordered the way binding strength actually orders: charged > neutral polar >
   nonpolar. */
const EPS = [
  -70, // NONPOLAR — negative: a weak push-off standing in for hydrophobicity
  260, // ACCEPTOR — backbone and hydroxyl oxygen
  240, // DONOR    — backbone and sidechain nitrogen
  540, // ANION    — Asp/Glu carboxylate
  500, // CATION   — Lys ammonium, Arg guanidinium
];
// Which way a bound water points its dipole: at an acceptor it donates an H
// (dipole toward the atom), at a donor it accepts with its lone pairs (dipole
// away). This is the ordering you can see in the shell.
const DIPOLE_SIGN = [0, +1, -1, +1, -1];

const DEFAULTS = {
  rcut: 7.0, // protein interaction cutoff, Å — also the g(r) range
  rcutW: 4.8, // water-water cutoff (last stretch contributes <10% of peak force)
  cohesion: 45, // water-water well depth (tuned; see the source file's table)
  align: 26, // dipole alignment torque gain
  spin: 15, // rotational thermal noise, sqrt(T/300) × this
  gamma: 6.0, // Langevin friction, per solver second (Rapier linear damping)
  temp: 300, // K, nominal — scales thermal motion and well depth about this reference
  v0at300: 15.0, // per-axis RMS speed at 300 K, solver units — sets the time scale
  skin: 2.6, // Verlet neighbour-list skin
  maxProteinNb: 96,
  maxWaterNb: 64,
  grBins: 56,
  rescaleEvery: 16, // field evaluations between thermostat corrections
  every: 2, // evaluate the field every N solver steps, with N× the impulse
  // Derived state, recomputed by setTemp:
  v0: 15.0, // current per-axis RMS speed target, solver units
  bind: 1, // current well binding strength (1 at 300 K → floor at 1200 K)
};

// Cheap normal deviate: three uniforms, unit variance.
function makeRandn(seed: number): () => number {
  let a = seed | 0;
  const u = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => (u() + u() + u() - 1.5) * 2;
}

export function createField(cfg: FieldCfg): ForceField {
  const o = { ...DEFAULTS, ...(cfg.tune || {}) };
  const { wat0, nWat, waterR, apos, arole, arad, box, density, nPolar } = cfg;

  const nAtom = arad.length;
  const randn = makeRandn(0x5eed);
  // Native protein positions: the solute is static in the viewer's sim, so the
  // wells read the frozen PDB coordinates (no denaturation / hinge tracking).
  const apx = new Float32Array(nAtom);
  const apy = new Float32Array(nAtom);
  const apz = new Float32Array(nAtom);
  for (let a = 0; a < nAtom; a++) {
    apx[a] = apos[a * 3];
    apy[a] = apos[a * 3 + 1];
    apz[a] = apos[a * 3 + 2];
  }
  /* ---------------- solute grid ---------------- */
  const pcell = (o.rcut + o.skin) / 2;
  const pgx0 = box.min[0] - pcell;
  const pgy0 = box.min[1] - pcell;
  const pgz0 = box.min[2] - pcell;
  const pgnx = Math.max(1, Math.ceil((box.max[0] + pcell - pgx0) / pcell));
  const pgny = Math.max(1, Math.ceil((box.max[1] + pcell - pgy0) / pcell));
  const pgnz = Math.max(1, Math.ceil((box.max[2] + pcell - pgz0) / pcell));
  const pgHead = new Int32Array(pgnx * pgny * pgnz).fill(-1);
  const pgNext = new Int32Array(nAtom).fill(-1);
  const cl = (v: number, hi: number) => (v < 0 ? 0 : v >= hi ? hi - 1 : v);
  // Solute bounding box: one slab test per water retires the bulk before it
  // pays for a 125-cell stencil that would find nothing.
  const sb = { x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity };

  function fillProtGrid(): void {
    pgHead.fill(-1);
    sb.x0 = sb.y0 = sb.z0 = Infinity;
    sb.x1 = sb.y1 = sb.z1 = -Infinity;
    for (let a = 0; a < nAtom; a++) {
      const x = apx[a];
      const y = apy[a];
      const z = apz[a];
      if (x < sb.x0) sb.x0 = x;
      if (x > sb.x1) sb.x1 = x;
      if (y < sb.y0) sb.y0 = y;
      if (y > sb.y1) sb.y1 = y;
      if (z < sb.z0) sb.z0 = z;
      if (z > sb.z1) sb.z1 = z;
      const c =
        (cl(Math.floor((y - pgy0) / pcell), pgny) * pgnz + cl(Math.floor((z - pgz0) / pcell), pgnz)) * pgnx +
        cl(Math.floor((x - pgx0) / pcell), pgnx);
      pgNext[a] = pgHead[c];
      pgHead[c] = a;
    }
  }
  fillProtGrid();

  /* ---------------- water grid: rebuilt with the neighbour lists ---------------- */
  const wcell = (o.rcutW + o.skin) / 2;
  const wx0 = box.min[0] - wcell;
  const wy0 = box.min[1] - wcell;
  const wz0 = box.min[2] - wcell;
  const wnx = Math.max(1, Math.ceil((box.max[0] + wcell - wx0) / wcell));
  const wny = Math.max(1, Math.ceil((box.max[1] + wcell - wy0) / wcell));
  const wnz = Math.max(1, Math.ceil((box.max[2] + wcell - wz0) / wcell));
  const wHead = new Int32Array(wnx * wny * wnz);
  const wNext = new Int32Array(nWat);

  /* ---------------- per-water state ---------------- */
  const px = new Float32Array(nWat);
  const py = new Float32Array(nWat);
  const pz = new Float32Array(nWat);
  const rx = new Float32Array(nWat);
  const ry = new Float32Array(nWat);
  const rz = new Float32Array(nWat); // pos at last rebuild
  const ax = new Float32Array(nWat);
  const ay = new Float32Array(nWat);
  const az = new Float32Array(nWat);
  const shell = new Uint8Array(nWat);

  const pNb = new Int32Array(nWat * o.maxProteinNb);
  const pNbN = new Int32Array(nWat);
  const wNb = new Int32Array(nWat * o.maxWaterNb);
  const wNbN = new Int32Array(nWat);

  /* ---------------- observables ---------------- */
  const gr = new Float64Array(o.grBins);
  let grSamples = 0;
  const grDr = o.rcut / o.grBins;
  let firstShell = 0;
  let secondShell = 0;
  let measuredV = 0;
  let order = 0;
  let orderN = 0;

  let needRebuild = true;
  let steps = 0;
  let subStep = 0;
  let noise = 0; // per-axis random velocity kick, set from temp
  let spinNoise = 0; // ... and its rotational counterpart
  let mass = 1;
  let torqueImpulse = true; // feature-detected on the first step

  const bodyOf = (i: number): RigidBodyHandle => cfg.bodies[wat0 + i].body;

  function setTemp(T: number): void {
    o.temp = Math.max(1, T);
    o.v0 = o.v0at300 * Math.sqrt(o.temp / T_REF);
    // Noise variance accumulates per unit time, so a stride of N steps needs
    // sqrt(N) times the kick to hold the same temperature.
    noise = o.v0 * Math.sqrt(2 * o.gamma * (o.every / 60));
    spinNoise = o.spin * Math.sqrt(o.temp / T_REF) * Math.sqrt(o.every / 60);
    // And the wells themselves melt: heating weakens the binding, so the shell
    // actually thins rather than just reordering. 1 at 300 K, floor at 1200 K.
    o.bind = bindScale(o.temp);
  }
  setTemp(o.temp);

  /* ---------------- neighbour lists ---------------- */
  function rebuildLists(): void {
    fillProtGrid();
    wHead.fill(-1);
    for (let i = 0; i < nWat; i++) {
      const ci = cl(Math.floor((px[i] - wx0) / wcell), wnx);
      const cj = cl(Math.floor((py[i] - wy0) / wcell), wny);
      const ck = cl(Math.floor((pz[i] - wz0) / wcell), wnz);
      const c = (cj * wnz + ck) * wnx + ci;
      wNext[i] = wHead[c];
      wHead[c] = i;
      rx[i] = px[i];
      ry[i] = py[i];
      rz[i] = pz[i];
    }

    const pReach = o.rcut + o.skin;
    const pReach2 = pReach * pReach;
    const wReach = o.rcutW + o.skin;
    const wReach2 = wReach * wReach;
    const pRad = Math.ceil(pReach / pcell);
    const wRad = Math.ceil(wReach / wcell);

    for (let i = 0; i < nWat; i++) {
      const x = px[i];
      const y = py[i];
      const z = pz[i];

      // --- solute neighbours ---
      let np = 0;
      const nearSolute =
        x >= sb.x0 - pReach && x <= sb.x1 + pReach &&
        y >= sb.y0 - pReach && y <= sb.y1 + pReach &&
        z >= sb.z0 - pReach && z <= sb.z1 + pReach;
      if (nearSolute) {
        const pi = cl(Math.floor((x - pgx0) / pcell), pgnx);
        const pj = cl(Math.floor((y - pgy0) / pcell), pgny);
        const pk = cl(Math.floor((z - pgz0) / pcell), pgnz);
        for (let dj = -pRad; dj <= pRad; dj++) {
          const jj = pj + dj;
          if (jj < 0 || jj >= pgny) continue;
          for (let dk = -pRad; dk <= pRad; dk++) {
            const kk = pk + dk;
            if (kk < 0 || kk >= pgnz) continue;
            const row = (jj * pgnz + kk) * pgnx;
            for (let di = -pRad; di <= pRad; di++) {
              const ii = pi + di;
              if (ii < 0 || ii >= pgnx) continue;
              for (let a = pgHead[row + ii]; a !== -1; a = pgNext[a]) {
                const dx = apx[a] - x;
                const dy = apy[a] - y;
                const dz = apz[a] - z;
                if (dx * dx + dy * dy + dz * dz > pReach2) continue;
                if (np < o.maxProteinNb) pNb[i * o.maxProteinNb + np++] = a;
              }
            }
          }
        }
      }
      pNbN[i] = np;

      // --- water neighbours (half list: j > i only, forces applied to both) ---
      let nw = 0;
      const ci = cl(Math.floor((x - wx0) / wcell), wnx);
      const cj = cl(Math.floor((y - wy0) / wcell), wny);
      const ck = cl(Math.floor((z - wz0) / wcell), wnz);
      for (let dj = -wRad; dj <= wRad; dj++) {
        const jj = cj + dj;
        if (jj < 0 || jj >= wny) continue;
        for (let dk = -wRad; dk <= wRad; dk++) {
          const kk = ck + dk;
          if (kk < 0 || kk >= wnz) continue;
          const row = (jj * wnz + kk) * wnx;
          for (let di = -wRad; di <= wRad; di++) {
            const ii = ci + di;
            if (ii < 0 || ii >= wnx) continue;
            for (let b = wHead[row + ii]; b !== -1; b = wNext[b]) {
              if (b <= i) continue;
              const dx = px[b] - x;
              const dy = py[b] - y;
              const dz = pz[b] - z;
              if (dx * dx + dy * dy + dz * dz > wReach2) continue;
              if (nw < o.maxWaterNb) wNb[i * o.maxWaterNb + nw++] = b;
            }
          }
        }
      }
      wNbN[i] = nw;
    }
    needRebuild = false;
  }

  function displacedTooFar(): boolean {
    const lim = o.skin * 0.5 * (o.skin * 0.5);
    for (let i = 0; i < nWat; i++) {
      const dx = px[i] - rx[i];
      const dy = py[i] - ry[i];
      const dz = pz[i] - rz[i];
      if (dx * dx + dy * dy + dz * dz > lim) return true;
    }
    return false;
  }

  /* ---------------- the step ---------------- */
  function apply(hStep: number): void {
    if (++subStep < o.every) return;
    subStep = 0;
    const h = hStep * o.every;

    // 1. read positions (the one unavoidable per-body read)
    for (let i = 0; i < nWat; i++) {
      const t = bodyOf(i).translation();
      px[i] = t.x;
      py[i] = t.y;
      pz[i] = t.z;
    }
    if (needRebuild || displacedTooFar()) rebuildLists();

    ax.fill(0);
    ay.fill(0);
    az.fill(0);
    const collectGr = steps % 8 === 0;
    if (collectGr) grSamples++;
    firstShell = 0;
    secondShell = 0;
    let orderSum = 0;
    let orderCnt = 0;

    // 2. water–water cohesion, over the half list
    const r0w = 2 * waterR;
    const wSpan = o.rcutW - r0w;
    for (let i = 0; i < nWat; i++) {
      const base = i * o.maxWaterNb;
      const n = wNbN[i];
      const x = px[i];
      const y = py[i];
      const z = pz[i];
      for (let k = 0; k < n; k++) {
        const j = wNb[base + k];
        const dx = px[j] - x;
        const dy = py[j] - y;
        const dz = pz[j] - z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > o.rcutW * o.rcutW || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        const u = (d - r0w) / wSpan;
        if (u < 0) continue; // inside contact: the collider owns it
        const f = (o.cohesion * 4 * u * (1 - u)) / d;
        ax[i] += dx * f;
        ay[i] += dy * f;
        az[i] += dz * f;
        ax[j] -= dx * f;
        ay[j] -= dy * f;
        az[j] -= dz * f;
      }
    }

    // 3. solute interaction, shell classification, g(r), dipole torque
    for (let i = 0; i < nWat; i++) {
      const n = pNbN[i];
      if (n === 0) {
        shell[i] = 0;
        continue;
      }
      const base = i * o.maxProteinNb;
      const x = px[i];
      const y = py[i];
      const z = pz[i];
      let tx = 0;
      let ty = 0;
      let tz = 0; // dipole target, weighted
      let minGap = Infinity;

      for (let k = 0; k < n; k++) {
        const a = pNb[base + k];
        const dx = apx[a] - x;
        const dy = apy[a] - y;
        const dz = apz[a] - z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > o.rcut * o.rcut || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        const role = arole[a];
        const r0 = arad[a] + waterR;

        const gap = d - r0;
        if (gap < minGap) minGap = gap;

        if (collectGr && role !== 0) {
          const b = (d / grDr) | 0;
          if (b < o.grBins) gr[b]++;
        }

        const u = (d - r0) / (o.rcut - r0);
        if (u < 0) continue; // inside contact: the collider owns it
        const ramp = 4 * u * (1 - u);
        const eps = EPS[role] * o.bind;
        const f = (eps * ramp) / d;
        ax[i] += dx * f;
        ay[i] += dy * f;
        az[i] += dz * f;

        const sgn = DIPOLE_SIGN[role];
        if (sgn) {
          const w = (sgn * ramp) / d;
          tx += dx * w;
          ty += dy * w;
          tz += dz * w;
        }
      }

      // The classification the renderer colours by. "First shell" is water in
      // contact with the vdW surface; the cut sits just past collider contact
      // (2.9 Å centre-to-centre for a backbone oxygen).
      shell[i] = minGap < 0.55 ? 2 : minGap < 3.2 ? 1 : 0;
      if (shell[i] === 2) firstShell++;
      else if (shell[i] === 1) secondShell++;

      // 4. dipole alignment, first shell only.
      const tl = Math.hypot(tx, ty, tz);
      if (shell[i] === 2 && tl > 1e-4 && o.align > 0) {
        const body = bodyOf(i);
        const q = body.rotation();
        // local +Y through the quaternion: the second column of R.
        const ux = 2 * (q.x * q.y - q.w * q.z);
        const uy = 1 - 2 * (q.x * q.x + q.z * q.z);
        const uz = 2 * (q.y * q.z + q.w * q.x);
        orderSum += (ux * tx + uy * ty + uz * tz) / tl;
        orderCnt++;

        const k = (o.align * o.bind) / tl;
        const cx = (uy * tz - uz * ty) * k;
        const cy = (uz * tx - ux * tz) * k;
        const cz = (ux * ty - uy * tx) * k;
        const tx2 = cx * h + randn() * spinNoise;
        const ty2 = cy * h + randn() * spinNoise;
        const tz2 = cz * h + randn() * spinNoise;
        if (torqueImpulse) {
          try {
            body.applyTorqueImpulse({ x: tx2, y: ty2, z: tz2 }, true);
          } catch {
            torqueImpulse = false; // older bindings: fall through next step
          }
        } else {
          const w = body.angvel();
          body.setAngvel({ x: w.x + tx2, y: w.y + ty2, z: w.z + tz2 }, true);
        }
      }
    }

    // Smoothed, because a single step's mean over ~600 waters is noisy.
    if (orderCnt) {
      order += (orderSum / orderCnt - order) * 0.05;
      orderN = orderCnt;
    }

    // 5. Langevin noise + the accumulated force, as one impulse per body.
    const s = noise * mass;
    for (let i = 0; i < nWat; i++) {
      bodyOf(i).applyImpulse(
        {
          x: ax[i] * h * mass + randn() * s,
          y: ay[i] * h * mass + randn() * s,
          z: az[i] * h * mass + randn() * s,
        },
        true,
      );
    }

    // 6. Thermostat correction. The noise/friction pair alone does not hold a
    //    temperature here — hard contacts and the attractive wells both pump
    //    energy in and out. So the target is enforced directly, as a clamped
    //    Berendsen rescale.
    if (steps % o.rescaleEvery === 0) {
      let sum = 0;
      const stride = Math.max(1, (nWat / 512) | 0);
      let cnt = 0;
      for (let i = 0; i < nWat; i += stride) {
        const v = bodyOf(i).linvel();
        sum += v.x * v.x + v.y * v.y + v.z * v.z;
        cnt++;
      }
      const msq = sum / Math.max(1, cnt) / 3; // per axis
      measuredV = Math.sqrt(msq);
      let lam = Math.sqrt((o.v0 * o.v0) / Math.max(1e-6, msq));
      const lo = 0.94;
      const hi = 1.06;
      if (lam > hi) lam = hi;
      else if (lam < lo) lam = lo;
      if (Math.abs(lam - 1) > 0.002) {
        for (let i = 0; i < nWat; i++) {
          const b = bodyOf(i);
          const v = b.linvel();
          b.setLinvel({ x: v.x * lam, y: v.y * lam, z: v.z * lam }, false);
        }
      }
    }

    steps++;
  }

  return {
    apply,
    setMass(m: number): void {
      mass = m || 1;
    },
    tune(m: FieldTune): void {
      if (m.temp != null) {
        const changed = m.temp !== o.temp;
        setTemp(m.temp);
        // g(r) accumulates from the start of the run, so samples taken at the
        // old temperature would keep contributing to a curve now labelled with
        // the new one. Start it over (backlog3 1.3).
        if (changed) {
          gr.fill(0);
          grSamples = 0;
        }
      }
      if (m.align != null) o.align = m.align;
      if (m.cohesion != null) o.cohesion = m.cohesion;
      // A big temperature jump moves everything at once — force a list rebuild.
      needRebuild = true;
    },
    get temp(): number {
      return o.temp;
    },
    report(): FieldReport {
      const g = new Float32Array(o.grBins);
      const norm = grSamples * nPolar * 4 * Math.PI * grDr * density;
      if (norm > 0) {
        for (let b = 0; b < o.grBins; b++) {
          const r = (b + 0.5) * grDr;
          g[b] = gr[b] / (norm * r * r);
        }
      }
      let peak = 0;
      let peakR = 0;
      for (let b = 0; b < o.grBins; b++) {
        if (g[b] > peak) {
          peak = g[b];
          peakR = (b + 0.5) * grDr;
        }
      }
      // `shell` is copied because the page receives it as a transferable.
      return {
        shell: shell.slice(),
        gr: g,
        grMax: o.rcut,
        grPeak: peak,
        grPeakR: peakR,
        grSamples,
        firstShell,
        secondShell,
        bulk: nWat - firstShell - secondShell,
        order,
        orderN,
        temp: o.temp,
        rmsV: measuredV,
        v0: o.v0,
        v0Ref: o.v0at300,
      };
    },
    resetGr(): void {
      gr.fill(0);
      grSamples = 0;
    },
  };
}
