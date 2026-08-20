/*
 * scripts/snapshot.mjs — what the parsers and builders currently believe
 * (backlog3 2.1).
 *
 * This is not a pass/fail test suite. It runs the viewer's own parsing and
 * geometry code over every checked-in fixture and writes down the numbers that
 * come out: atom and chain counts, secondary-structure composition, how much
 * had to be guessed, bond counts, B-factor ranges, molecular surface area. The
 * output is committed, so a change to any of it shows up as a diff in review.
 *
 * The point is that most of these numbers have never been written down. A
 * refactor of the cartoon builder or the bond hash can currently change what
 * 4HHB looks like and nothing anywhere would notice. With a snapshot, "the
 * surface area of ubiquitin moved by 4%" is a line in a pull request instead of
 * a thing somebody eventually spots.
 *
 *   node scripts/snapshot.mjs                # rewrite the snapshot
 *   node scripts/snapshot.mjs --check        # fail if it differs (for CI)
 *   node scripts/snapshot.mjs --no-surface   # skip the slow part
 */
import { gunzipSync } from 'node:zlib';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { loadViewer, fixtureName, FIXTURES } from './harness.mjs';

const check = process.argv.includes('--check');
const noSurface = process.argv.includes('--no-surface');

const { CORPUS, parseStructure, computeBonds, buildSurface, residueBFactor, detectBasePairs } = await loadViewer();

/** Same van der Waals radii the viewer uses for its surface. */
const VDW = { H: 1.1, C: 1.7, N: 1.55, O: 1.52, F: 1.47, P: 1.8, S: 1.8, CL: 1.75, FE: 2.0, ZN: 1.39, MG: 1.73, NA: 2.27, K: 2.75, CA: 2.31 };
const radiusOf = (el) => VDW[(el || '').toUpperCase()] ?? 1.7;

const isWater = (a) => a.resName === 'HOH' || a.resName === 'WAT' || a.resName === 'DOD';

/** Sum of triangle areas — a single number that moves if the surface changes. */
function surfaceArea(positions) {
  let area = 0;
  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i + 3] - positions[i];
    const ay = positions[i + 4] - positions[i + 1];
    const az = positions[i + 5] - positions[i + 2];
    const bx = positions[i + 6] - positions[i];
    const by = positions[i + 7] - positions[i + 1];
    const bz = positions[i + 8] - positions[i + 2];
    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    area += Math.hypot(cx, cy, cz) / 2;
  }
  return area;
}

function measure(entry) {
  const path = join(FIXTURES, fixtureName(entry));
  if (!existsSync(path)) {
    throw new Error(`Missing fixture ${fixtureName(entry)} — run: node scripts/fixtures.mjs`);
  }
  const gz = readFileSync(path);
  const text = gunzipSync(gz).toString('utf8');
  const sha = createHash('sha256').update(gz).digest('hex').slice(0, 12);

  const t0 = performance.now();
  const p = parseStructure(text, entry.id);
  const parseMs = Math.round(performance.now() - t0);

  const residues = p.chains.flatMap((c) => c.residues);
  const polymerAtoms = residues.flatMap((r) => r.atoms);
  const heavy = polymerAtoms.filter((a) => a.element !== 'H');
  const het = p.hetAtoms.filter((a) => !isWater(a));
  const waters = p.hetAtoms.filter(isWater);

  const ss = { H: 0, S: 0, C: 0 };
  for (const r of residues) ss[r.ss] = (ss[r.ss] ?? 0) + 1;

  let bMin = Infinity;
  let bMax = -Infinity;
  let bSum = 0;
  for (const r of residues) {
    const b = residueBFactor(r);
    if (b < bMin) bMin = b;
    if (b > bMax) bMax = b;
    bSum += b;
  }

  // Extent and radius of gyration, over polymer heavy atoms.
  let cx = 0, cy = 0, cz = 0;
  for (const a of heavy) { cx += a.x; cy += a.y; cz += a.z; }
  const n = heavy.length || 1;
  cx /= n; cy /= n; cz /= n;
  let rg = 0;
  let maxR = 0;
  for (const a of heavy) {
    const d2 = (a.x - cx) ** 2 + (a.y - cy) ** 2 + (a.z - cz) ** 2;
    rg += d2;
    if (d2 > maxR) maxR = d2;
  }
  rg = Math.sqrt(rg / n);

  const tB = performance.now();
  const bonds = computeBonds(polymerAtoms).length;
  const bondMs = Math.round(performance.now() - tB);

  const tP = performance.now();
  const basePairs = detectBasePairs(p.chains.filter((chain) => chain.kind === 'nucleic')).length;
  const basePairMs = Math.round(performance.now() - tP);

  const out = {
    id: entry.id,
    fixture: fixtureName(entry),
    sha256: sha,
    format: entry.cifOnly ? 'mmCIF' : 'PDB',
    sourceBytes: text.length,
    chains: p.chains.length,
    chainDetails: p.chains.map((chain) => ({ id: chain.id, kind: chain.kind, residues: chain.residues.length })),
    residues: residues.length,
    nucleicResidues: residues.filter((residue) => residue.kind === 'nucleic').length,
    basePairs,
    polymerAtoms: polymerAtoms.length,
    hetAtoms: het.length,
    waters: waters.length,
    ss,
    ssSource: p.provenance.ssSource,
    elementsInferred: p.provenance.elementsInferred,
    elementsTotal: p.provenance.elementsTotal,
    hetPromoted: p.provenance.hetPromoted ?? 0,
    bFactor: {
      min: +bMin.toFixed(2),
      max: +bMax.toFixed(2),
      mean: +(bSum / (residues.length || 1)).toFixed(2),
    },
    bonds,
    radiusOfGyration: +rg.toFixed(2),
    maxRadius: +Math.sqrt(maxR).toFixed(2),
    timing: { parseMs, bondMs, basePairMs },
  };

  if (!noSurface && heavy.length) {
    const tS = performance.now();
    const mesh = buildSurface(
      heavy.map((a) => ({ x: a.x, y: a.y, z: a.z, radius: radiusOf(a.element) })),
      { probe: 0.5, sharpness: 1.5 },
    );
    out.surface = mesh
      ? {
          triangles: mesh.triangles,
          spacing: +mesh.spacing.toFixed(3),
          gridSide: mesh.gridSide,
          truncated: mesh.truncated,
          areaA2: Math.round(surfaceArea(mesh.positions)),
        }
      : null;
    out.timing.surfaceMs = Math.round(performance.now() - tS);
  }

  return out;
}

const entries = [];
for (const entry of CORPUS) {
  process.stdout.write(`  ${entry.id} … `);
  const m = measure(entry);
  entries.push(m);
  console.log(
    `${m.chains} chains · ${m.residues} res · ${m.polymerAtoms} atoms · ss ${m.ssSource}` +
      (m.surface ? ` · ${m.surface.triangles.toLocaleString()} tris` : ''),
  );
}

const snapshot = { generator: 'scripts/snapshot.mjs', corpus: CORPUS.length, entries };
const json = JSON.stringify(snapshot, null, 2) + '\n';

/* ---- human-readable companion ---- */
const pct = (v, t) => (t ? ((100 * v) / t).toFixed(0) : '0');
const md = [
  '# Corpus snapshot',
  '',
  'What the parsers and geometry builders currently believe about each structure in',
  'structures in [`src/lib/corpus.ts`](../src/lib/corpus.ts). Regenerate with:',
  '',
  '```bash',
  'npm run snapshot',
  '```',
  '',
  'This file is committed on purpose. It is not a set of assertions about what is',
  '*correct* — nothing here has been checked against another program yet, which is',
  'what backlog3 2.2–2.5 are for. It is a record of what the code does today, so',
  'that a change to any of it has to be acknowledged in review instead of landing',
  'silently.',
  '',
  '## Composition',
  '',
  '| Structure | Format | Chains (kind) | Residues | Nucleic residues | Atoms | Ligand | Water | Base pairs | Bonds |',
  '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  ...entries.map(
    (e) =>
      `| \`${e.id}\` | ${e.format} | ${e.chains} (${e.chainDetails.map((c) => `${c.id || '?'}:${c.kind}`).join(', ')}) | ${e.residues.toLocaleString()} | ${e.nucleicResidues.toLocaleString()} | ${e.polymerAtoms.toLocaleString()} | ${e.hetAtoms.toLocaleString()} | ${e.waters.toLocaleString()} | ${e.basePairs.toLocaleString()} | ${e.bonds.toLocaleString()} |`,
  ),
  '',
  '## What had to be guessed',
  '',
  'The chain kind, nucleic count, promotion count, and base-pair count are derived from the same parser and geometric heuristics used by the viewer. `not-applicable` means the structure has no protein chain, so protein secondary structure was not a meaningful quantity to estimate.',
  '',
  '| Structure | Secondary structure | Helix | Sheet | Coil | Elements guessed | HETATM promoted |',
  '|---|---|--:|--:|--:|--:|--:|',
  ...entries.map((e) => {
    if (e.ssSource === 'not-applicable') {
      return `| \`${e.id}\` | n/a | — | — | — | ${e.elementsInferred.toLocaleString()} / ${e.elementsTotal.toLocaleString()} | ${e.hetPromoted.toLocaleString()} |`;
    }
    const t = e.residues || 1;
    return `| \`${e.id}\` | ${e.ssSource === 'estimated' ? '**estimated**' : 'from file'} | ${pct(e.ss.H, t)}% | ${pct(e.ss.S, t)}% | ${pct(e.ss.C, t)}% | ${e.elementsInferred.toLocaleString()} / ${e.elementsTotal.toLocaleString()} | ${e.hetPromoted.toLocaleString()} |`;
  }),
  '',
  '## Geometry and surface',
  '',
  '`Area` is the summed triangle area of the Gaussian molecular surface — not a',
  'solvent-accessible area, and not yet checked against freesasa (backlog3 2.4).',
  'It is here because it moves whenever the surface builder changes.',
  '',
  '| Structure | Rg (Å) | Max radius (Å) | B-factor min/mean/max | Grid (Å) | Triangles | Area (Å²) |',
  '|---|--:|--:|---|--:|--:|--:|',
  ...entries.map((e) => {
    const s = e.surface;
    return `| \`${e.id}\` | ${e.radiusOfGyration} | ${e.maxRadius} | ${e.bFactor.min} / ${e.bFactor.mean} / ${e.bFactor.max} | ${s ? s.spacing.toFixed(2) : '—'} | ${s ? s.triangles.toLocaleString() : '—'} | ${s ? s.areaA2.toLocaleString() : '—'} |`;
  }),
  '',
  '## Cost',
  '',
  'Wall-clock on the machine that last regenerated this file, so treat the numbers',
  'as relative to each other rather than absolute. Everything here runs',
  'synchronously on the main thread in the browser, which is what backlog 6.2 is',
  'about — and the parse column is why the default structure takes a visible',
  'moment to appear.',
  '',
  'Timings are deliberately excluded from `--check`: they move with the machine.',
  'They are recorded because scale is the thing this table is for. Base pairs is',
  'here because it did not used to be: detection was an all-pairs scan that also',
  're-fitted a base plane inside the inner loop, which no fixture is large enough',
  'to expose — the corpus tops out at 76 nucleotides, and a 4,700-nucleotide',
  'ribosome took ~18 s. If this column ever grows faster than the nucleotide',
  'count, the spatial hash in `detectBasePairs` has been lost again.',
  '',
  '| Structure | Parse | Bonds | Base pairs | Surface |',
  '|---|--:|--:|--:|--:|',
  ...entries.map(
    (e) => `| \`${e.id}\` | ${e.timing.parseMs} ms | ${e.timing.bondMs} ms | ${e.timing.basePairMs} ms | ${e.timing.surfaceMs != null ? e.timing.surfaceMs + ' ms' : '—'} |`,
  ),
  '',
  '## Structure notes',
  '',
  '`1AAY` is the mixed protein–DNA entry and exercises the chain split. `1AON` is',
  'the size ceiling, and is the current default precisely so that its cost is felt',
  'rather than filed.',
  '',
].join('\n');

const jsonPath = join(FIXTURES, 'snapshot.json');
const mdPath = join(FIXTURES, 'SNAPSHOT.md');

if (check) {
  const prev = existsSync(jsonPath) ? readFileSync(jsonPath, 'utf8') : '';
  // Timings are machine-dependent; compare everything else.
  const strip = (t) => JSON.stringify(JSON.parse(t || '{"entries":[]}').entries.map(({ timing, ...r }) => r));
  if (strip(prev) !== strip(json)) {
    console.error('\nSnapshot differs from the committed one. Review the diff, then rerun without --check.');
    process.exit(1);
  }
  console.log('\nSnapshot matches.');
} else {
  writeFileSync(jsonPath, json);
  writeFileSync(mdPath, md);
  console.log(`\nWrote fixtures/snapshot.json and fixtures/SNAPSHOT.md (${entries.length} structures).`);
}
