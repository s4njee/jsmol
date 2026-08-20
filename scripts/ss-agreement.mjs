/*
 * scripts/ss-agreement.mjs — how right is the viewer about helices and strands?
 * (backlog3 2.2)
 *
 * The viewer assigns secondary structure two ways, and until now neither had
 * ever been checked against anything:
 *
 *   records — the depositor's own HELIX/SHEET, used whenever the file has them
 *   kappa   — a virtual-bond-angle guess, used when the file has none
 *
 * Both are compared per residue against the cached reference assignment
 * (scripts/ss-reference.mjs). Two numbers come out. "Shipped" is what a user
 * actually sees for that structure. "Kappa" forces the geometric fallback onto
 * every structure, including the ones that ship with records — which is the
 * only way to measure the fallback on more than the handful of files that
 * happen to lack records.
 *
 * The specific claim being tested is backlog 3.9's: that the fallback "never
 * assigns coil in the interior". That is reported directly, as the share of
 * reference-coil residues away from the chain ends that kappa calls helix or
 * strand.
 *
 *   node scripts/ss-agreement.mjs [--check]
 */
import { gunzipSync } from 'node:zlib';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadViewer, fixtureName, FIXTURES } from './harness.mjs';

const check = process.argv.includes('--check');
const { CORPUS, parseStructure, assignSSByGeometry } = await loadViewer();

/** Residues this far from either end of a chain count as "interior". */
const END_MARGIN = 3;
const CLASSES = ['H', 'S', 'C'];

function referenceFor(id) {
  const path = join(FIXTURES, 'ss-reference', `${id}.json`);
  if (!existsSync(path)) throw new Error(`No reference for ${id} — run: npm run ss-reference`);
  const ref = JSON.parse(readFileSync(path, 'utf8'));
  const byChain = new Map();
  for (const [chainId, ranges] of Object.entries(ref.chains ?? {})) {
    const map = new Map();
    for (const r of ranges) {
      for (let n = r.start; n <= r.end; n++) map.set(n, r.ss);
    }
    byChain.set(chainId, map);
  }
  return byChain;
}

function emptyMatrix() {
  const m = {};
  for (const a of CLASSES) {
    m[a] = {};
    for (const b of CLASSES) m[a][b] = 0;
  }
  return m;
}

function measure(entry) {
  const text = gunzipSync(readFileSync(join(FIXTURES, fixtureName(entry)))).toString('utf8');
  const p = parseStructure(text, entry.id);
  const ref = referenceFor(entry.id);

  // What the viewer actually shows for this structure, before we overwrite it.
  const shipped = new Map();
  for (const c of p.chains) for (const r of c.residues) shipped.set(`${c.id}:${r.num}`, r.ss || 'C');

  // Now force the geometric fallback over everything and read it back.
  assignSSByGeometry(p.chains);
  const kappa = new Map();
  for (const c of p.chains) for (const r of c.residues) kappa.set(`${c.id}:${r.num}`, r.ss || 'C');

  const shippedMatrix = emptyMatrix();
  const kappaMatrix = emptyMatrix();
  let compared = 0;
  let skippedChains = 0;
  let interiorCoil = 0;
  let interiorCoilCalledStructured = 0;

  for (const chain of p.chains) {
    const chainRef = ref.get(chain.id) ?? ref.get(chain.id.trim());
    if (!chainRef) {
      skippedChains++;
      continue;
    }
    const n = chain.residues.length;
    chain.residues.forEach((res, i) => {
      const key = `${chain.id}:${res.num}`;
      const refSs = chainRef.get(res.num) ?? 'C';
      const shipSs = shipped.get(key) ?? 'C';
      const kapSs = kappa.get(key) ?? 'C';
      if (!CLASSES.includes(refSs) || !CLASSES.includes(shipSs) || !CLASSES.includes(kapSs)) return;
      compared++;
      shippedMatrix[refSs][shipSs]++;
      kappaMatrix[refSs][kapSs]++;
      const interior = i >= END_MARGIN && i < n - END_MARGIN;
      if (refSs === 'C' && interior) {
        interiorCoil++;
        if (kapSs !== 'C') interiorCoilCalledStructured++;
      }
    });
  }

  const agree = (m) => {
    let hit = 0;
    let all = 0;
    for (const a of CLASSES) for (const b of CLASSES) { all += m[a][b]; if (a === b) hit += m[a][b]; }
    return all ? +((100 * hit) / all).toFixed(1) : null;
  };
  const recall = (m, cls) => {
    const row = CLASSES.reduce((s, b) => s + m[cls][b], 0);
    return row ? +((100 * m[cls][cls]) / row).toFixed(1) : null;
  };

  return {
    id: entry.id,
    ssSource: p.provenance.ssSource,
    compared,
    skippedChains,
    shipped: {
      agreement: agree(shippedMatrix),
      recallH: recall(shippedMatrix, 'H'),
      recallS: recall(shippedMatrix, 'S'),
      recallC: recall(shippedMatrix, 'C'),
      matrix: shippedMatrix,
    },
    kappa: {
      agreement: agree(kappaMatrix),
      recallH: recall(kappaMatrix, 'H'),
      recallS: recall(kappaMatrix, 'S'),
      recallC: recall(kappaMatrix, 'C'),
      matrix: kappaMatrix,
    },
    interiorCoil,
    interiorCoilCalledStructured,
    interiorCoilMisassignedPct: interiorCoil
      ? +((100 * interiorCoilCalledStructured) / interiorCoil).toFixed(1)
      : null,
  };
}

const rows = [];
for (const entry of CORPUS) {
  const refPath = join(FIXTURES, 'ss-reference', `${entry.id}.json`);
  const ref = existsSync(refPath) ? JSON.parse(readFileSync(refPath, 'utf8')) : null;
  if (!ref || Object.keys(ref.chains ?? {}).length === 0) {
    console.log(`  skip  ${entry.id} — no protein in the reference`);
    continue;
  }
  const m = measure(entry);
  rows.push(m);
  console.log(
    `  ${m.id.padEnd(5)} shipped ${String(m.shipped.agreement).padStart(5)}%  ` +
      `kappa ${String(m.kappa.agreement).padStart(5)}%  (${m.compared.toLocaleString()} residues, source: ${m.ssSource})`,
  );
}

/* ---- totals, pooled over every residue rather than averaged per structure ---- */
const pool = (which) => {
  const m = emptyMatrix();
  for (const r of rows) for (const a of CLASSES) for (const b of CLASSES) m[a][b] += r[which].matrix[a][b];
  return m;
};
const pooledAgree = (m) => {
  let hit = 0;
  let all = 0;
  for (const a of CLASSES) for (const b of CLASSES) { all += m[a][b]; if (a === b) hit += m[a][b]; }
  return +((100 * hit) / all).toFixed(1);
};
const shippedPool = pool('shipped');
const kappaPool = pool('kappa');
const totalInteriorCoil = rows.reduce((s, r) => s + r.interiorCoil, 0);
const totalInteriorCoilBad = rows.reduce((s, r) => s + r.interiorCoilCalledStructured, 0);

const summary = {
  structures: rows.length,
  residues: rows.reduce((s, r) => s + r.compared, 0),
  shippedAgreement: pooledAgree(shippedPool),
  kappaAgreement: pooledAgree(kappaPool),
  interiorCoil: totalInteriorCoil,
  interiorCoilCalledStructured: totalInteriorCoilBad,
  interiorCoilMisassignedPct: +((100 * totalInteriorCoilBad) / totalInteriorCoil).toFixed(1),
};

const json = JSON.stringify({ generator: 'scripts/ss-agreement.mjs', summary, entries: rows }, null, 2) + '\n';
const jsonPath = join(FIXTURES, 'ss-agreement.json');

const pct = (v) => (v == null ? '—' : `${v}%`);
const matrixRows = (m) =>
  CLASSES.map((a) => `| reference ${a} | ${CLASSES.map((b) => m[a][b].toLocaleString()).join(' | ')} |`);

const md = [
  '# Secondary structure: how right is it?',
  '',
  'Per-residue comparison of the viewer\'s helix/strand/coil assignment against a',
  'cached reference (see `scripts/ss-reference.mjs`). Regenerate with:',
  '',
  '```bash',
  'npm run ss-agreement',
  '```',
  '',
  '**Shipped** is what a user actually sees: the depositor\'s HELIX/SHEET records',
  'where the file has them, the kappa-angle guess where it does not.',
  '**Kappa** forces the geometric fallback onto every structure, which is the only',
  'way to measure the fallback on more than the two files that happen to lack',
  'records.',
  '',
  '## Summary',
  '',
  `- **${summary.residues.toLocaleString()} residues** across **${summary.structures} structures**.`,
  `- Shipped assignment agrees with the reference **${summary.shippedAgreement}%** of the time.`,
  `- The kappa fallback agrees **${summary.kappaAgreement}%** of the time.`,
  `- Of the **${summary.interiorCoil.toLocaleString()}** residues the reference calls coil away from a chain end,`,
  `  kappa calls **${summary.interiorCoilCalledStructured.toLocaleString()} (${summary.interiorCoilMisassignedPct}%)** helix or strand.`,
  '',
  '## Per structure',
  '',
  '| Structure | SS source | Residues | Shipped | Kappa | Interior coil called structured |',
  '|---|---|--:|--:|--:|--:|',
  ...rows.map(
    (r) =>
      `| \`${r.id}\` | ${r.ssSource} | ${r.compared.toLocaleString()} | ${pct(r.shipped.agreement)} | ${pct(r.kappa.agreement)} | ${pct(r.interiorCoilMisassignedPct)} |`,
  ),
  '',
  '## Where each one goes wrong',
  '',
  'Rows are the reference, columns are what the viewer said. A perfect assignment',
  'would put every residue on the diagonal.',
  '',
  '### Shipped (what users see)',
  '',
  '| | said H | said S | said C |',
  '|---|--:|--:|--:|',
  ...matrixRows(shippedPool),
  '',
  '### Kappa fallback, forced onto every structure',
  '',
  '| | said H | said S | said C |',
  '|---|--:|--:|--:|',
  ...matrixRows(kappaPool),
  '',
  '## Caveats',
  '',
  '- The reference is PDBe\'s computed secondary structure, which is DSSP-derived',
  '  rather than a local `mkdssp` run — one step removed from the canonical tool.',
  '  Swapping in real DSSP means changing only `scripts/ss-reference.mjs`.',
  '- Reference coverage is protein chains only. Chains it does not cover (nucleic',
  '  acid, and anything with no protein at all) are excluded from the counts, and',
  '  the two nucleic-acid entries in the corpus drop out entirely.',
  '- Residues are matched on author numbering without insertion codes, which the',
  '  viewer does not carry on `Residue` (backlog 1.9). For an antibody numbered by',
  '  Kabat this can mismatch a handful of positions.',
  '',
].join('\n');

if (check) {
  const prev = existsSync(jsonPath) ? readFileSync(jsonPath, 'utf8') : '';
  if (prev !== json) {
    console.error('\nAgreement numbers differ from the committed ones. Review, then rerun without --check.');
    process.exit(1);
  }
  console.log('\nAgreement matches.');
} else {
  writeFileSync(jsonPath, json);
  writeFileSync(join(FIXTURES, 'SS-AGREEMENT.md'), md);
  console.log(`\nPooled: shipped ${summary.shippedAgreement}% · kappa ${summary.kappaAgreement}%`);
  console.log(`Interior coil called structured by kappa: ${summary.interiorCoilMisassignedPct}%`);
  console.log('Wrote fixtures/ss-agreement.json and fixtures/SS-AGREEMENT.md');
}
