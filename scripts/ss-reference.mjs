/*
 * scripts/ss-reference.mjs — cache an independent secondary-structure reference
 * for the corpus (backlog3 2.2).
 *
 * The viewer decides helix/strand/coil two ways: it reads the depositor's own
 * HELIX/SHEET records when the file has them, and falls back to a kappa-angle
 * guess when it does not. Neither has ever been checked against anything. This
 * fetches a reference assignment so that check can be made.
 *
 * The reference is PDBe's computed secondary structure, not the deposited
 * records — verified by inspection: it contains single-residue strands and
 * two-residue helices, which curators do not write and a per-residue algorithm
 * does. It is DSSP-derived rather than a local `mkdssp` run, so it is one step
 * removed from the canonical tool; swapping in real DSSP later means changing
 * only this file, because everything downstream reads the cached JSON.
 *
 * Cached and committed for the same reason the structures are (2.1): a
 * comparison whose reference can change under it is not a regression test.
 *
 *   node scripts/ss-reference.mjs [--force]
 */
import { writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadViewer, FIXTURES } from './harness.mjs';

const force = process.argv.includes('--force');
const { CORPUS } = await loadViewer();
const DIR = join(FIXTURES, 'ss-reference');
mkdirSync(DIR, { recursive: true });

for (const entry of CORPUS) {
  const path = join(DIR, `${entry.id}.json`);
  if (existsSync(path) && !force) {
    console.log(`  have  ${entry.id}`);
    continue;
  }
  const url = `https://www.ebi.ac.uk/pdbe/api/pdb/entry/secondary_structure/${entry.id.toLowerCase()}`;
  const res = await fetch(url);
  if (!res.ok) {
    // A 404 is a real answer for an entry with no protein in it at all.
    console.log(`  none  ${entry.id} (HTTP ${res.status})`);
    writeFileSync(path, JSON.stringify({ id: entry.id, source: url, chains: {}, note: `HTTP ${res.status}` }, null, 2) + '\n');
    continue;
  }
  const json = await res.json();
  const molecules = json[entry.id.toLowerCase()]?.molecules ?? [];

  /* Flatten to { chainId: [ {ss, start, end}, … ] } in author numbering, which
     is what the viewer's Residue.num holds. */
  const chains = {};
  for (const mol of molecules) {
    for (const chain of mol.chains ?? []) {
      const ss = chain.secondary_structure ?? {};
      const ranges = [];
      for (const h of ss.helices ?? []) {
        ranges.push({ ss: 'H', start: h.start.author_residue_number, end: h.end.author_residue_number });
      }
      for (const st of ss.strands ?? []) {
        ranges.push({ ss: 'S', start: st.start.author_residue_number, end: st.end.author_residue_number });
      }
      if (ranges.length) chains[chain.chain_id] = ranges;
    }
  }
  writeFileSync(path, JSON.stringify({ id: entry.id, source: url, chains }, null, 2) + '\n');
  const nH = Object.values(chains).flat().filter((r) => r.ss === 'H').length;
  const nS = Object.values(chains).flat().filter((r) => r.ss === 'S').length;
  console.log(`  got   ${entry.id}  ${Object.keys(chains).length} chains · ${nH} helices · ${nS} strands`);
}

console.log('\nNow run:  npm run ss-agreement');
