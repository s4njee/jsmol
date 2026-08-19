/*
 * scripts/fixtures.mjs — download the corpus and check it in (backlog3 2.1).
 *
 * The snapshot has to describe the same bytes every time it runs, so the corpus
 * is stored rather than fetched. RCSB revises entries; a harness that downloads
 * fresh each run would silently change its own baseline and report a code
 * regression the first time a depositor corrected a coordinate.
 *
 *   node scripts/fixtures.mjs           # download anything missing
 *   node scripts/fixtures.mjs --force   # re-download everything
 */
import { gzipSync } from 'node:zlib';
import { writeFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadViewer, ensureFixtureDir, fixtureName, FIXTURES } from './harness.mjs';

const force = process.argv.includes('--force');
const { CORPUS } = await loadViewer();
ensureFixtureDir();

let downloaded = 0;
let total = 0;

for (const entry of CORPUS) {
  const name = fixtureName(entry);
  const path = join(FIXTURES, name);
  if (existsSync(path) && !force) {
    total += statSync(path).size;
    console.log(`  have  ${name.padEnd(16)} ${(statSync(path).size / 1024).toFixed(0).padStart(6)} kB`);
    continue;
  }
  const ext = entry.cifOnly ? 'cif' : 'pdb';
  const url = `https://files.rcsb.org/download/${entry.id}.${ext}`;
  const res = await fetch(url);
  if (!res.ok) {
    console.error(`  FAIL  ${entry.id}: HTTP ${res.status} from ${url}`);
    process.exitCode = 1;
    continue;
  }
  const text = await res.text();
  // Level 9: these are checked in and read far more often than written.
  const gz = gzipSync(Buffer.from(text, 'utf8'), { level: 9 });
  writeFileSync(path, gz);
  downloaded++;
  total += gz.length;
  console.log(
    `  got   ${name.padEnd(16)} ${(gz.length / 1024).toFixed(0).padStart(6)} kB  (from ${(text.length / 1024).toFixed(0)} kB)`,
  );
}

console.log(`\n${CORPUS.length} fixtures, ${downloaded} downloaded, ${(total / 1024 / 1024).toFixed(2)} MB on disk.`);
console.log(`Now run:  node scripts/snapshot.mjs`);
