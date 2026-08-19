/*
 * ribbon.ts — shared spline / frame / tube machinery for ribbon builders.
 *
 * The geometry here is identical to what cartoon.ts used to own: a per-interval
 * Catmull-Rom spline sampled with a parallel-transported frame so the cross-
 * section rings never twist, then ring extrusion into a triangle mesh. Every
 * sample is painted with the owning residue's colour and can carry an integer
 * residueId attribute for hover/selection whiteout.
 *
 * Cross-section shape is supplied by the caller per sample via `radiiOf`,
 * so this module never switches on secondary structure or any other residue
 * classification — that lives in the builder that calls it (cartoon, nucleic).
 */

import * as THREE from 'three';
import type { Residue } from './pdb';

export interface RibbonSample {
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  normal: THREE.Vector3;
  binormal: THREE.Vector3;
  owner: Residue;
  taperFactor: number;
}

export const UP_Y = new THREE.Vector3(0, 1, 0);
export const UP_Z = new THREE.Vector3(0, 0, 1);
export const MIN_TANGENT_LENGTH_SQ = 1e-12;

export interface RibbonTubeOptions {
  radialSegments: number;
  radiiOf: (sample: RibbonSample) => { rx: number; ry: number };
  colorOf: (residue: Residue) => THREE.Color;
  residueIdOf?: (residue: Residue) => number;
}

/**
 * Per-interval Catmull-Rom sampling. Interval `i` runs between the anchor
 * points `p[i]` and `p[i+1]`; every sample it produces is owned by interval
 * `i`, so a colour change lands exactly on the point shared with the next
 * interval.
 */
export function sampleSpline(
  points: THREE.Vector3[],
  owners: Residue[],
  samplesPerResidue: number,
): RibbonSample[] {
  const m = points.length;
  const samples: RibbonSample[] = [];
  for (let i = 0; i < m - 1; i++) {
    const curve = new THREE.CatmullRomCurve3([
      points[Math.max(0, i - 1)],
      points[i],
      points[i + 1],
      points[Math.min(m - 1, i + 2)],
    ]);
    const owner = owners[i];
    for (let k = 0; k < samplesPerResidue; k++) {
      const t = (1 + k / samplesPerResidue) / 3;
      const position = curve.getPoint(t);
      if (!Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.z)) continue;
      const tangent = curve.getTangent(t);
      if (tangent.lengthSq() < MIN_TANGENT_LENGTH_SQ) continue;
      samples.push({
        position,
        tangent: tangent.normalize(),
        normal: new THREE.Vector3(),
        binormal: new THREE.Vector3(),
        owner,
        taperFactor: 1,
      });
    }
  }
  return samples;
}

/**
 * Parallel-transport a (tangent, normal, binormal) frame along the samples so
 * the cross-section rings stay untwisted relative to each other. The frame is
 * kept right-handed (binormal = tangent × normal) throughout — including the
 * seed — so consecutive rings never flip; the spec's seed cross(up, tangent)
 * has the opposite handedness to its transport rule and would twist the
 * ribbon half a turn at the first sample.
 */
export function buildFrames(samples: RibbonSample[]): void {
  if (samples.length === 0) return;
  const first = samples[0];
  const up = Math.abs(first.tangent.dot(UP_Y)) > 0.9 ? UP_Z : UP_Y;
  first.normal.copy(up).addScaledVector(first.tangent, -first.tangent.dot(up));
  if (first.normal.lengthSq() < MIN_TANGENT_LENGTH_SQ) first.normal.copy(reseedNormal(first.tangent));
  first.normal.normalize();
  first.binormal.crossVectors(first.tangent, first.normal).normalize();

  let prevNormal = first.normal.clone();
  for (let s = 1; s < samples.length; s++) {
    const tangent = samples[s].tangent;
    const normal = prevNormal.clone().addScaledVector(tangent, -prevNormal.dot(tangent));
    if (normal.lengthSq() < MIN_TANGENT_LENGTH_SQ) {
      normal.copy(reseedNormal(tangent));
    }
    normal.normalize();
    const binormal = new THREE.Vector3().crossVectors(tangent, normal);
    if (binormal.lengthSq() < MIN_TANGENT_LENGTH_SQ) {
      normal.copy(reseedNormal(tangent));
      binormal.crossVectors(tangent, normal);
    }
    binormal.normalize();
    samples[s].normal.copy(normal);
    samples[s].binormal.copy(binormal);
    prevNormal = normal;
  }
}

/** A unit vector perpendicular to `tangent`, seeded from a reference up axis. */
export function reseedNormal(tangent: THREE.Vector3): THREE.Vector3 {
  const up = Math.abs(tangent.y) > 0.9 ? UP_Z : UP_Y;
  return new THREE.Vector3().crossVectors(tangent, up).normalize();
}

/** Build the indexed triangle ribbon for a segment's samples. */
export function buildTubeMesh(
  samples: RibbonSample[],
  opts: RibbonTubeOptions,
  material: THREE.Material,
): THREE.Mesh | null {
  if (samples.length < 2) return null;
  const ringCount = samples.length;
  const R = opts.radialSegments;
  const positions = new Float32Array(ringCount * R * 3);
  const colors = new Float32Array(ringCount * R * 3);
  const residueIds = opts.residueIdOf ? new Float32Array(ringCount * R) : null;
  const indices: number[] = [];

  let v = 0;
  for (let s = 0; s < ringCount; s++) {
    const sample = samples[s];
    const { rx, ry } = opts.radiiOf(sample);
    const rxScaled = rx * sample.taperFactor;
    const ryScaled = ry * sample.taperFactor;
    const color = opts.colorOf(sample.owner);
    const residueId = opts.residueIdOf ? opts.residueIdOf(sample.owner) : 0;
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

  for (let i = 0; i < ringCount - 1; i++) {
    for (let j = 0; j < R; j++) {
      const j2 = (j + 1) % R;
      const a = i * R + j;
      const b = (i + 1) * R + j;
      const c = (i + 1) * R + j2;
      const d = i * R + j2;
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
