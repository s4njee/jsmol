/*
 * physics-worker.ts — ported from ~/projects/physics/test1/physics-worker.js
 * and trimmed to the solvation scene. Owns the Rapier world, the active set,
 * and the force field, and nothing else.
 *
 * The page never touches a rigid body. It sends a scene description (solute +
 * waters + cell) and receives transform snapshots plus field readouts, so a
 * heavy solver step costs the renderer nothing: the page keeps painting at
 * display rate on one core while this thread grinds on another.
 *
 * Solvation policy: water is spheres in a box with no gravity — the cheapest
 * contact topology there is, and every body is dynamic all the time — so the
 * solver is nearly free and the force field is the expensive part. wake/retire
 * are off and iterations stay low.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { SHAPE, FLAG, DEFAULT_POLICY } from './shared.js';
import type { PackedBodies, Policy } from './shared.js';
import { createField } from './forcefield.js';
import type { FieldTune, ForceField } from './forcefield.js';

const PHYS_HZ = 60;
const H = 1 / PHYS_HZ;
const MAX_BALLS = 24;

/* ------------------------------ state ------------------------------ */
let world: RAPIER.World | null = null;
let policy: Policy = { ...DEFAULT_POLICY };
let capacity = 0;
let gen = 0; // build generation, echoed so stale snapshots can be dropped

interface BodyRecord {
  body: RAPIER.RigidBody;
  state: number;
  still: number;
  rad: number;
  pinned: boolean;
  static: boolean;
  kinematic: boolean;
  ox: number;
  oy: number;
  oz: number;
}

const bodies: BodyRecord[] = [];
const active: number[] = [];
let maxRad = 0.5;
let field: ForceField | null = null;
let fieldEvery = 8;
let fieldTick = 0;

let stepMs = 0.5;
let fieldMs = 0;
let simT = 0;
let simAcc = 0;
let lastT = 0;
let running = false;

/* snapshot buffer pool (handed back by the page after it reads them) */
const pool: Float32Array[] = [];
let bufFloats = 0;

/* ------------------------------ world ------------------------------ */
function setIterations(n: number): void {
  try {
    world!.maxVelocityIterations = n;
    world!.maxVelocityFrictionIterations = Math.max(1, n >> 1);
    // Stabilization exists to stop resting stacks from sinking under their own
    // weight. With no gravity there is no weight and no stack, so it is pure
    // cost — and in a liquid, where every body is permanently in contact, that
    // cost is the largest single line in the step.
    if (policy.stabilize != null) world!.maxStabilizationIterations = policy.stabilize;
  } catch {
    /* older bindings keep defaults */
  }
}

function colliderFor(p: PackedBodies, k: number): RAPIER.ColliderDesc {
  const shape = p.shape[k];
  const s0 = p.size[k * 3];
  const s1 = p.size[k * 3 + 1];
  const s2 = p.size[k * 3 + 2];
  switch (shape) {
    case SHAPE.BALL:
      return RAPIER.ColliderDesc.ball(s0);
    case SHAPE.CAPSULE:
      return RAPIER.ColliderDesc.capsule(s0, s1);
    case SHAPE.CYLINDER:
      return RAPIER.ColliderDesc.cylinder(s0, s1);
    case SHAPE.CONVEX: {
      const a = p.hullOff[k];
      const b = p.hullOff[k + 1];
      if (b > a) {
        const cd = RAPIER.ColliderDesc.convexHull(p.hullData.subarray(a, b));
        if (cd) return cd;
      }
      const e = s0 * 0.577; // inscribed cube, last resort
      return RAPIER.ColliderDesc.cuboid(e, e, e);
    }
    default:
      return RAPIER.ColliderDesc.cuboid(s0, s1, s2);
  }
}

// Instantiate bodies[k] from packed arrays at offset k.
function makeBody(p: PackedBodies, k: number): void {
  const bt = p.btype[k];
  const fl = p.flags[k];
  const m = k * 5;

  let desc: RAPIER.RigidBodyDesc;
  if (bt === 1) desc = RAPIER.RigidBodyDesc.dynamic();
  else if (bt === 2) desc = RAPIER.RigidBodyDesc.kinematicPositionBased();
  else desc = RAPIER.RigidBodyDesc.fixed();

  desc.setTranslation(p.pos[k * 3], p.pos[k * 3 + 1], p.pos[k * 3 + 2])
    .setRotation({ x: p.quat[k * 4], y: p.quat[k * 4 + 1], z: p.quat[k * 4 + 2], w: p.quat[k * 4 + 3] })
    .setLinearDamping(p.mat[m + 3])
    .setAngularDamping(p.mat[m + 4]);
  if (fl & FLAG.CCD) desc.setCcdEnabled(true);
  // Pinned bodies must never fall asleep — a fixed water count means they are
  // thermostatted, and sleeping would freeze a shell in place.
  if (fl & FLAG.PINNED) desc.setCanSleep(false);
  if (bt === 1) {
    desc.setLinvel(p.lvel[k * 3], p.lvel[k * 3 + 1], p.lvel[k * 3 + 2]);
  }

  const body = world!.createRigidBody(desc);
  const cd = colliderFor(p, k)
    .setFriction(p.mat[m + 1])
    .setRestitution(p.mat[m + 2])
    .setDensity(p.mat[m])
    .setCollisionGroups(p.groups[k]);
  world!.createCollider(cd, body);

  if (bt === 1) {
    const ax = p.avel[k * 3];
    const ay = p.avel[k * 3 + 1];
    const az = p.avel[k * 3 + 2];
    if (ax || ay || az) body.setAngvel({ x: ax, y: ay, z: az }, true);
  }

  const idx = bodies.length;
  const rad = p.rad[k];
  const isStatic = !!(fl & FLAG.STATIC);
  if (!isStatic && rad > maxRad) maxRad = rad;
  const pinned = !!(fl & FLAG.PINNED);
  const state = bt === 1 ? 1 : bt === 2 ? 2 : 0;
  bodies.push({
    body,
    state,
    still: 0,
    rad,
    pinned,
    static: isStatic,
    kinematic: bt === 2,
    ox: p.pos[k * 3],
    oy: p.pos[k * 3 + 1],
    oz: p.pos[k * 3 + 2],
  });

  if (state !== 0) active.push(idx);
}

function build(msg: BuildMsg): void {
  if (world) world.free();
  bodies.length = 0;
  active.length = 0;
  pool.length = 0;
  field = null;
  maxRad = 0.5;
  simT = 0;

  policy = { ...DEFAULT_POLICY, ...(msg.policy || {}) };
  capacity = msg.capacity;
  gen = msg.gen;
  bufFloats = capacity * 8 + MAX_BALLS * 7 + 4;

  const g = msg.gravity || { x: 0, y: -9.81, z: 0 };
  world = new RAPIER.World(g);
  world.timestep = H;
  setIterations(policy.iterStill);

  if (msg.ground !== false) {
    const gb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(400, 0.5, 400)
        .setTranslation(0, -0.5, 0)
        .setFriction(1.0)
        .setRestitution(0),
      gb,
    );
  }

  /*
    A closed simulation cell: six slabs, as colliders on one fixed body rather
    than as bodies, so the walls never appear in the page's world. A solvation
    box is a boundary condition, not scenery.
  */
  if (msg.cell) {
    const { min, max } = msg.cell;
    const T = 2;
    const c = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const hf = [(max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2];
    const wb = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    for (let ax = 0; ax < 3; ax++) {
      for (const sgn of [-1, 1]) {
        const h = [hf[0] + T, hf[1] + T, hf[2] + T];
        h[ax] = T;
        const t = [c[0], c[1], c[2]];
        t[ax] = c[ax] + sgn * (hf[ax] + T);
        world.createCollider(
          RAPIER.ColliderDesc.cuboid(h[0], h[1], h[2])
            .setTranslation(t[0], t[1], t[2])
            .setFriction(0)
            .setRestitution(0),
          wb,
        );
      }
    }
  }

  const p = msg.p;
  for (let k = 0; k < p.n; k++) makeBody(p, k);

  if (msg.field) {
    field = createField({ ...msg.field, bodies });
    // Every solvent body has the same collider and density, so one mass lookup
    // converts the field's accelerations into impulses for all of them.
    field.setMass(bodies[msg.field.wat0].body.mass());
    fieldEvery = msg.field.reportEvery || 8;
    fieldTick = 0;
  }

  simAcc = 0;
  lastT = performance.now();
  running = true;
  self.postMessage({ t: 'built', count: bodies.length, gen });
}

/* ------------------------------ snapshots ------------------------------ */
function takeBuffer(): Float32Array {
  return pool.length ? pool.pop()! : new Float32Array(bufFloats);
}

// Every solvent body is dynamic and pinned, so the active set is the waters in
// index order — the page maps record n to water n directly.
function postSnapshot(): void {
  const buf = takeBuffer();
  let o = 0;
  for (let n = 0; n < active.length; n++) {
    const i = active[n];
    const b = bodies[i].body;
    const t = b.translation();
    const r = b.rotation();
    buf[o] = i;
    buf[o + 1] = t.x;
    buf[o + 2] = t.y;
    buf[o + 3] = t.z;
    buf[o + 4] = r.x;
    buf[o + 5] = r.y;
    buf[o + 6] = r.z;
    buf[o + 7] = r.w;
    o += 8;
  }
  self.postMessage(
    {
      t: 'snap',
      buf,
      nBodies: active.length,
      stepMs,
      fieldMs,
      total: bodies.length,
      gen,
    },
    [buf.buffer],
  );
}

/* ------------------------------ loop ------------------------------ */
function stepOnce(): void {
  // Forces must land before the solver runs: this writes impulses that
  // world.step() then integrates alongside the contacts.
  if (field) {
    const f0 = performance.now();
    field.apply(H);
    fieldMs += (performance.now() - f0 - fieldMs) * 0.1;
  }
  setIterations(
    !active.length ? policy.iterStill : stepMs > policy.budgetMs ? policy.iterOverBudget : policy.iterActive,
  );
  const t0 = performance.now();
  world!.step();
  stepMs += (performance.now() - t0 - stepMs) * 0.1;
  simT += H;
}

function loop(): void {
  if (!running) return;
  const now = performance.now();
  let dt = (now - lastT) / 1000;
  lastT = now;
  if (dt > 0.25) dt = 0.25;

  // Never let physics debt compound: run at most as many steps as fit the
  // budget, then drop the remainder. Overload becomes slow motion, not a spiral.
  const maxSteps = Math.max(1, Math.min(3, Math.floor(policy.budgetMs / Math.max(0.05, stepMs))));
  simAcc += dt;
  let steps = 0;
  while (simAcc >= H && steps < maxSteps) {
    simAcc -= H;
    stepOnce();
    steps++;
  }
  if (simAcc > H) simAcc = H;

  if (steps) postSnapshot();
  // Field readouts are big (a byte per solvent body) and change slowly compared
  // to a transform, so they ride their own slower channel.
  if (steps && field && ++fieldTick >= fieldEvery) {
    fieldTick = 0;
    const r = field.report();
    self.postMessage({ t: 'field', gen, ...r }, [r.shell.buffer, r.gr.buffer]);
  }
  setTimeout(loop, 0);
}

/* ------------------------------ messages ------------------------------ */
interface BuildMsg {
  t: 'build';
  gen: number;
  capacity: number;
  gravity?: { x: number; y: number; z: number };
  ground?: boolean;
  cell?: { min: number[]; max: number[] };
  policy?: Partial<Policy>;
  p: PackedBodies;
  field?: {
    wat0: number;
    nWat: number;
    waterR: number;
    apos: Float32Array;
    arole: Uint8Array;
    arad: Float32Array;
    box: { min: number[]; max: number[] };
    density: number;
    nPolar: number;
    tune?: FieldTune;
    reportEvery?: number;
  };
}

self.onmessage = (ev: MessageEvent) => {
  const m = ev.data as { t: string };
  switch (m.t) {
    case 'init':
      RAPIER.init()
        .then(() => self.postMessage({ t: 'ready' }))
        .catch((e) => self.postMessage({ t: 'error', message: String((e && (e as Error).message) || e) }));
      break;
    case 'build':
      build(m as BuildMsg);
      loop();
      break;
    case 'buf': {
      const bm = m as unknown as { buf: Float32Array };
      if (bm.buf.length === bufFloats) pool.push(bm.buf);
      break;
    }
    case 'tune':
      if (field) field.tune(m as FieldTune);
      break;
    case 'stop':
      running = false;
      break;
  }
};
