/*
 * sim.ts — the page side of the explicit-water simulation.
 *
 * Owns the physics Worker, the water InstancedMesh and the cell wireframe, and
 * the transform snapshot pipeline. The physics all runs off-thread (Rapier +
 * forcefield in physics-worker.ts); this class only packs the scene, consumes
 * snapshots on the main thread, and writes instance matrices each frame.
 *
 * Everything the worker sees is in the solute's *centred* frame (like the
 * physics project); the rendered group is offset by the centroid so the solvent
 * surrounds the protein as the viewer actually renders it.
 */
import * as THREE from 'three';
import { BodyList, DEFAULT_POLICY } from './shared.js';
import { buildSolute } from './solute.js';
import type { Solute } from './solute.js';
import { packWaters, waterGeometry, cellWireframe, randomQuat, mulberry32, WATER_R, WATER_DENSITY, GAMMA, SHELL_COLOR } from './water.js';
import type { WaterBox } from './water.js';
import type { Protein } from '../pdb.js';
import type { SolvationReadout } from '../types.js';

export interface SimBounds {
  min: [number, number, number];
  max: [number, number, number];
}

export interface SolvationSimOptions {
  onReadout?: (r: SolvationReadout) => void;
  onBuilt?: (bounds: SimBounds) => void;
  onError?: (message: string) => void;
}

const WATER_MATERIAL = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.28,
  metalness: 0.0,
  emissive: 0x0a2338,
  emissiveIntensity: 0.55,
});

export class SolvationSim {
  private scene: THREE.Scene;
  private opts: SolvationSimOptions;

  private worker: Worker | null = null;
  private ready = false;
  private enabled = false;
  private built = false;
  private gen = 0;
  private count = 1200;
  private temp = 300;

  private solute: Solute | null = null;
  private waterBox: WaterBox | null = null;

  private group: THREE.Group | null = null;
  private waterMesh: THREE.InstancedMesh | null = null;

  private snapBuf: Float32Array | null = null;
  private snapN = 0;
  private prevShell: Uint8Array | null = null;

  private dummy = new THREE.Object3D();
  private color = new THREE.Color();

  constructor(scene: THREE.Scene, opts: SolvationSimOptions = {}) {
    this.scene = scene;
    this.opts = opts;
  }

  /** The simulation cell in the viewer's (absolute) frame, for camera framing. */
  get bounds(): SimBounds | null {
    const b = this.waterBox;
    const c = this.solute?.centroid;
    if (!b || !c) return null;
    return {
      min: [b.box.min[0] + c[0], b.box.min[1] + c[1], b.box.min[2] + c[2]],
      max: [b.box.max[0] + c[0], b.box.max[1] + c[1], b.box.max[2] + c[2]],
    };
  }

  /** Feed the loaded protein. Rebuilds the running sim against the new solute
   *  (or kicks off the pending build if the sim was enabled before a load). */
  setProtein(protein: Protein): void {
    this.solute = buildSolute(protein);
    if (this.enabled) {
      if (this.built) this.build();
      else this.tryBuild();
    }
  }

  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) {
      this.ensureWorker();
      this.tryBuild();
    } else {
      this.shutdown();
    }
  }

  setTemp(temp: number): void {
    if (temp === this.temp) return;
    this.temp = temp;
    if (this.enabled && this.built) this.worker?.postMessage({ t: 'tune', temp });
  }

  setCount(count: number): void {
    if (count === this.count) return;
    this.count = count;
    if (this.enabled && this.built) this.build();
  }

  private shutdown(): void {
    this.enabled = false;
    this.built = false;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.ready = false;
    this.snapBuf = null;
    this.prevShell = null;
    this.clearScene();
  }

  /** Called from the viewer's rAF loop: write instance matrices from the
   *  latest snapshot. No per-frame allocations. */
  frame(): void {
    const buf = this.snapBuf;
    const mesh = this.waterMesh;
    if (!buf || !mesh || !this.enabled) return;
    const dummy = this.dummy;
    const scale = WATER_R;
    for (let n = 0; n < this.snapN; n++) {
      const o = n * 8;
      const idx = buf[o];
      const i = idx - this.solute!.n;
      if (i < 0 || i >= this.count) continue;
      dummy.position.set(buf[o + 1], buf[o + 2], buf[o + 3]);
      dummy.quaternion.set(buf[o + 4], buf[o + 5], buf[o + 6], buf[o + 7]);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.shutdown();
  }

  /* ------------------------------------------------ internal */

  private ensureWorker(): void {
    if (this.worker) return;
    const worker = new Worker(new URL('./physics-worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev) => this.onMessage(ev.data);
    worker.onerror = (e) => this.opts.onError?.(`solvation worker error: ${e.message}`);
    worker.postMessage({ t: 'init' });
    this.worker = worker;
  }

  private tryBuild(): void {
    if (this.enabled && this.ready && this.worker && this.solute) this.build();
  }

  private build(): void {
    const solute = this.solute!;
    const t0 = performance.now();
    const w = packWaters(solute, this.count, 7);
    const packMs = performance.now() - t0;
    this.waterBox = w;

    const list = new BodyList();
    // Solute: one static sphere per heavy atom, at its van der Waals radius.
    for (let i = 0; i < solute.n; i++) {
      list.add({
        shape: 1 /* BALL */,
        size: [solute.rad[i]],
        pos: [solute.pos[i * 3], solute.pos[i * 3 + 1], solute.pos[i * 3 + 2]],
        type: 0 /* FIXED */,
        static: true,
        noGrab: true,
        friction: 0.4,
        restitution: 0,
      });
    }
    // Solvent: dynamic, pinned (thermostatted) spheres with an initial kick.
    const rand = mulberry32(0x5eed);
    const gauss = () => (rand() + rand() + rand() - 1.5) * 2;
    const v0 = 15.0; // matches the field at 300 K
    for (let k = 0; k < w.n; k++) {
      list.add({
        shape: 1 /* BALL */,
        size: [WATER_R],
        pos: [w.pos[k * 3], w.pos[k * 3 + 1], w.pos[k * 3 + 2]],
        quat: randomQuat(rand),
        type: 1 /* DYNAMIC */,
        pinned: true,
        density: WATER_DENSITY,
        friction: 0,
        restitution: 0,
        linDamp: GAMMA,
        angDamp: 1.2,
        lvel: [gauss() * v0, gauss() * v0, gauss() * v0],
        avel: [gauss() * 3, gauss() * 3, gauss() * 3],
      });
    }

    const packed = list.packPhysics();
    const { p, transfer } = packed;
    const half = w.box.max;
    const R = Math.hypot(half[0], half[1], half[2]);
    const box = {
      min: [w.box.min[0], w.box.min[1], w.box.min[2]],
      max: [w.box.max[0], w.box.max[1], w.box.max[2]],
    };

    const gen = ++this.gen;
    this.built = true;
    this.worker!.postMessage(
      {
        t: 'build',
        gen,
        capacity: solute.n + w.n,
        gravity: { x: 0, y: 0, z: 0 },
        ground: false,
        cell: box,
        bounds: { r: R, h: half[1] * 2 },
        policy: {
          ...DEFAULT_POLICY,
          wake: false,
          retire: false,
          iterStill: 4,
          iterActive: 4,
          iterOverBudget: 2,
          budgetMs: 13,
          stabilize: 0,
        },
        p,
        field: {
          wat0: solute.n,
          nWat: w.n,
          waterR: WATER_R,
          apos: solute.pos,
          arole: solute.role,
          arad: solute.rad,
          box,
          density: w.density,
          nPolar: solute.nPolar,
          tune: { gamma: GAMMA, temp: this.temp },
          reportEvery: 6,
        },
      },
      transfer,
    );

    this.buildScene(w, gen, packMs);
  }

  /** (Re)create the water mesh + cell wireframe for the current box. */
  private buildScene(w: WaterBox, gen: number, packMs: number): void {
    this.clearScene();
    const c = this.solute!.centroid;

    const group = new THREE.Group();
    group.position.set(c[0], c[1], c[2]);

    const mesh = new THREE.InstancedMesh(waterGeometry(), WATER_MATERIAL, w.n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    for (let i = 0; i < w.n; i++) mesh.setColorAt(i, this.color.setHex(SHELL_COLOR[0]));
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.count = w.n;
    group.add(mesh);

    const cell = cellWireframe(w.box);
    group.add(cell);

    this.scene.add(group);
    this.group = group;
    this.waterMesh = mesh;
    this.snapBuf = null;
    this.prevShell = null;

    this.opts.onBuilt?.(this.bounds!);
    this.opts.onReadout?.({
      temp: this.temp,
      firstShell: 0,
      secondShell: 0,
      bulk: w.n,
      nWat: w.n,
      rmsV: 0,
      v0Ref: 1,
      order: 0,
      orderN: 0,
      gr: [],
      grMax: 0,
      grPeak: 0,
      grPeakR: 0,
      grSamples: 0,
      gen,
    });
    console.info(`[solvation] packed ${w.n} waters around ${this.solute!.n} atoms in ${packMs.toFixed(0)} ms`);
  }

  private clearScene(): void {
    if (this.group) {
      this.scene.remove(this.group);
      this.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
      });
      this.group = null;
    }
    this.waterMesh = null;
  }

  private onMessage(m: any): void {
    switch (m.t) {
      case 'ready':
        this.ready = true;
        this.tryBuild();
        break;
      case 'built':
        break; // bounds already exposed via onBuilt in buildScene
      case 'snap': {
        if (m.gen !== this.gen) return;
        if (this.snapBuf) this.worker?.postMessage({ t: 'buf', buf: this.snapBuf });
        this.snapBuf = m.buf as Float32Array;
        this.snapN = m.nBodies as number;
        break;
      }
      case 'field': {
        if (m.gen !== this.gen) return;
        this.applyShell(m.shell as Uint8Array);
        // The force field measures more than the shell counts — a normalised
        // g(r) and a dipole order parameter — and both used to stop here
        // (backlog3 1.3, 1.4). `gr` is copied out of the transferred buffer
        // into a plain array: it goes into a Solid store, which should hold
        // ordinary values rather than a view onto a buffer the worker may
        // reclaim.
        this.opts.onReadout?.({
          temp: m.temp,
          firstShell: m.firstShell,
          secondShell: m.secondShell,
          bulk: m.bulk,
          nWat: this.count,
          rmsV: m.rmsV,
          v0Ref: m.v0Ref,
          order: m.order,
          orderN: m.orderN,
          gr: Array.from(m.gr as Float32Array),
          grMax: m.grMax,
          grPeak: m.grPeak,
          grPeakR: m.grPeakR,
          grSamples: m.grSamples,
          gen: m.gen,
        });
        break;
      }
      case 'error':
        this.opts.onError?.(String(m.message));
        break;
    }
  }

  private applyShell(shell: Uint8Array): void {
    const mesh = this.waterMesh;
    if (!mesh) return;
    const prev = this.prevShell;
    const n = Math.min(shell.length, this.count);
    for (let i = 0; i < n; i++) {
      const c = shell[i];
      if (prev && prev[i] === c) continue;
      mesh.setColorAt(i, this.color.setHex(SHELL_COLOR[c]));
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.prevShell = shell;
  }
}
