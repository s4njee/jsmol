/*
 * scripts/harness.mjs — shared plumbing for the fixture corpus (backlog3 2.1).
 *
 * The parsers and geometry builders are TypeScript modules written for the
 * browser, and both corpus scripts need to run them under node. esbuild (already
 * present as a Vite dependency) bundles them to a temporary ESM file which is
 * then imported normally, so the harness measures exactly the code the app
 * ships rather than a reimplementation of it. three's marching-cubes runs
 * headless — it only builds geometry, it never touches a GL context.
 */
import * as esbuild from 'esbuild';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const FIXTURES = join(ROOT, 'fixtures');

/** Bundle the viewer's own modules and import them. */
export async function loadViewer() {
  const dir = mkdtempSync(join(tmpdir(), 'proteins-harness-'));
  const outfile = join(dir, 'viewer.mjs');
  await esbuild.build({
    stdin: {
      contents: [
        "export { CORPUS, corpusEntry, DEFAULT_PDB_ID } from './src/lib/corpus';",
        "export { parseStructure } from './src/lib/parse';",
        "export { computeBonds } from './src/lib/bonds';",
        "export { buildSurface } from './src/lib/surface';",
        "export { residueBFactor } from './src/lib/colors';",
        "export { assignSSByGeometry } from './src/lib/pdb';",
        "export { detectBasePairs } from './src/lib/nucleic';",
      ].join('\n'),
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile,
    logLevel: 'error',
  });
  return import(pathToFileURL(outfile).href);
}

export function ensureFixtureDir() {
  mkdirSync(FIXTURES, { recursive: true });
}

/** Fixture filename for an entry, e.g. `1UBQ.pdb.gz`. */
export function fixtureName(entry) {
  return `${entry.id}.${entry.cifOnly ? 'cif' : 'pdb'}.gz`;
}
