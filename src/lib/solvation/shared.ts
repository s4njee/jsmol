/*
 * shared.ts — ported from ~/projects/physics/test1/shared.js.
 * Body-description format shared by the page and the physics worker. The page
 * builds a BodyList and packs it into transferable typed arrays; the worker
 * instantiates Rapier bodies from the packed form. Dependency-free.
 */

export const SHAPE = { CUBOID: 0, BALL: 1, CAPSULE: 2, CYLINDER: 3, CONVEX: 4 };
export const BTYPE = { FIXED: 0, DYNAMIC: 1, KINEMATIC: 2 };
// PINNED = always active, never retired. STATIC = fixed forever — it never
// enters the wake grid and nothing can activate it. Solute atoms are STATIC: a
// protein that can be knocked over is not a protein.
export const FLAG = { CCD: 1, PINNED: 2, NOGRAB: 4, STATIC: 8 };

/*
  Rapier collision groups: high 16 bits = membership, low 16 = filter. Two
  colliders interact only if each one's membership is in the other's filter.
*/
export const GROUP_ALL = 0xffffffff;
export const GROUP_NONE = 0x00020000; // member of group 2, collides with nothing
export function groups(membership: number, filter: number): number {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

export interface Policy {
  wake: boolean;
  retire: boolean;
  sleepV: number;
  sleepW: number;
  sleepTime: number;
  moverSpeed: number;
  wakeTravel: number;
  cell: number;
  iterStill: number;
  iterActive: number;
  iterOverBudget: number;
  budgetMs: number;
  /** Solver stabilization iterations; 0 in a liquid (no stacks to sink). */
  stabilize?: number;
}

export const DEFAULT_POLICY: Policy = {
  wake: true,
  retire: true,
  sleepV: 0.25,
  sleepW: 0.5,
  sleepTime: 0.3,
  moverSpeed: 1.2,
  wakeTravel: 0,
  cell: 0.7,
  iterStill: 6,
  iterActive: 3,
  iterOverBudget: 1,
  budgetMs: 11,
};

export function quatFromAxisAngle(x: number, y: number, z: number, angle: number): [number, number, number, number] {
  const l = Math.hypot(x, y, z) || 1;
  const s = Math.sin(angle / 2);
  return [(x / l) * s, (y / l) * s, (z / l) * s, Math.cos(angle / 2)];
}

/** Bounding radius, used to size the wake query for a body. */
export function boundingRadius(shape: number, s0: number, s1: number, s2: number): number {
  switch (shape) {
    case SHAPE.CUBOID:
      return Math.hypot(s0, s1, s2);
    case SHAPE.BALL:
      return s0;
    case SHAPE.CAPSULE:
    case SHAPE.CYLINDER:
      return s0 + s1;
    case SHAPE.CONVEX:
      return s0;
    default:
      return Math.max(s0, s1, s2);
  }
}

// How a unit mesh must be scaled to render this body, and which mesh to use.
export function meshKeyAndScale(
  shape: number,
  s0: number,
  s1: number,
  s2: number,
): [string, [number, number, number]] {
  switch (shape) {
    case SHAPE.CUBOID:
      return ['cuboid', [s0 * 2, s1 * 2, s2 * 2]];
    case SHAPE.BALL:
      return ['ball', [s0, s0, s0]];
    case SHAPE.CAPSULE:
      return [`capsule:${s0.toFixed(4)}:${s1.toFixed(4)}`, [1, 1, 1]];
    case SHAPE.CYLINDER:
      return [`cylinder:${s0.toFixed(4)}:${s1.toFixed(4)}`, [1, 1, 1]];
    case SHAPE.CONVEX:
      return ['convex', [1, 1, 1]];
    default:
      return ['cuboid', [1, 1, 1]];
  }
}

export interface BodyAdd {
  shape?: number;
  size?: number[];
  pos?: [number, number, number];
  quat?: [number, number, number, number];
  type?: number;
  density?: number;
  friction?: number;
  restitution?: number;
  linDamp?: number;
  angDamp?: number;
  ccd?: boolean;
  pinned?: boolean;
  noGrab?: boolean;
  static?: boolean;
  lvel?: [number, number, number];
  avel?: [number, number, number];
  groups?: number;
  hull?: Float32Array | null;
  meshKey?: string;
  color?: number;
  scale?: [number, number, number];
}

/** The packed, transferable body description the worker's `build` consumes. */
export interface PackedBodies {
  n: number;
  shape: Uint8Array<ArrayBuffer>;
  size: Float32Array<ArrayBuffer>;
  pos: Float32Array<ArrayBuffer>;
  quat: Float32Array<ArrayBuffer>;
  btype: Uint8Array<ArrayBuffer>;
  mat: Float32Array<ArrayBuffer>;
  flags: Uint8Array<ArrayBuffer>;
  lvel: Float32Array<ArrayBuffer>;
  avel: Float32Array<ArrayBuffer>;
  groups: Uint32Array<ArrayBuffer>;
  rad: Float32Array<ArrayBuffer>;
  hullData: Float32Array<ArrayBuffer>;
  hullOff: Uint32Array<ArrayBuffer>;
}

export class BodyList {
  shape: number[] = [];
  size: number[] = [];
  pos: number[] = [];
  quat: number[] = [];
  btype: number[] = [];
  mat: number[] = [];
  flags: number[] = [];
  lvel: number[] = [];
  avel: number[] = [];
  groups: number[] = [];
  hull: (Float32Array | null)[] = [];
  hullTotal = 0;
  // render-side only (unused by the worker)
  meshKey: string[] = [];
  color: number[] = [];
  scale: number[] = [];

  get length(): number {
    return this.shape.length;
  }

  add(o: BodyAdd): number {
    const i = this.shape.length;
    const s = o.size ?? [0.5, 0.5, 0.5];
    const shape = o.shape ?? SHAPE.CUBOID;
    const s0 = s[0] ?? 0.5;
    const s1 = s[1] ?? s0;
    const s2 = s[2] ?? s1;

    this.shape.push(shape);
    this.size.push(s0, s1, s2);
    this.pos.push(...(o.pos ?? [0, 0, 0]));
    this.quat.push(...(o.quat ?? [0, 0, 0, 1]));
    this.btype.push(o.type ?? BTYPE.FIXED);
    this.mat.push(
      o.density ?? 1,
      o.friction ?? 0.9,
      o.restitution ?? 0,
      o.linDamp ?? 0.05,
      o.angDamp ?? 0.12,
    );
    this.flags.push(
      (o.ccd ? FLAG.CCD : 0) | (o.pinned ? FLAG.PINNED : 0) |
        (o.noGrab ? FLAG.NOGRAB : 0) | (o.static ? FLAG.STATIC : 0),
    );
    this.lvel.push(...(o.lvel ?? [0, 0, 0]));
    this.avel.push(...(o.avel ?? [0, 0, 0]));
    this.groups.push(o.groups ?? GROUP_ALL);
    const hull = shape === SHAPE.CONVEX ? (o.hull ?? null) : null;
    this.hull.push(hull);
    if (hull) this.hullTotal += hull.length;

    const [key, scale] = meshKeyAndScale(shape, s0, s1, s2);
    this.meshKey.push(o.meshKey ?? key);
    this.scale.push(...scale);
    this.color.push(o.color ?? 0xffffff);
    return i;
  }

  /** Typed arrays for the worker. Transfer the returned `transfer` list. */
  packPhysics(): { p: PackedBodies; transfer: ArrayBuffer[] } {
    const n = this.length;
    const rad = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      rad[i] = boundingRadius(this.shape[i], this.size[i * 3], this.size[i * 3 + 1], this.size[i * 3 + 2]);
    }
    // Hulls are ragged, so they travel as one packed buffer plus start offsets.
    const hullData = new Float32Array(this.hullTotal);
    const hullOff = new Uint32Array(n + 1);
    let ho = 0;
    for (let i = 0; i < n; i++) {
      hullOff[i] = ho;
      const h = this.hull[i];
      if (h) {
        hullData.set(h, ho);
        ho += h.length;
      }
    }
    hullOff[n] = ho;

    const p: PackedBodies = {
      n,
      shape: Uint8Array.from(this.shape),
      size: Float32Array.from(this.size),
      pos: Float32Array.from(this.pos),
      quat: Float32Array.from(this.quat),
      btype: Uint8Array.from(this.btype),
      mat: Float32Array.from(this.mat),
      flags: Uint8Array.from(this.flags),
      lvel: Float32Array.from(this.lvel),
      avel: Float32Array.from(this.avel),
      groups: Uint32Array.from(this.groups),
      rad,
      hullData,
      hullOff,
    };
    const transfer = [
      p.shape.buffer,
      p.size.buffer,
      p.pos.buffer,
      p.quat.buffer,
      p.btype.buffer,
      p.mat.buffer,
      p.flags.buffer,
      p.lvel.buffer,
      p.avel.buffer,
      p.groups.buffer,
      p.rad.buffer,
      p.hullData.buffer,
      p.hullOff.buffer,
    ];
    return { p, transfer };
  }
}
