/*
 * corpus.ts — the fixture structures this viewer is checked against (backlog3 2.1).
 *
 * One list, two consumers. The sidebar dropdown offers these as a starting
 * point, and `scripts/snapshot.mjs` parses every one of them and records what
 * the parsers and builders currently believe about it — atom counts, secondary
 * structure composition, bond counts, surface area — into a diffable file. So
 * the structures a user is nudged towards are exactly the structures that have
 * regression numbers behind them.
 *
 * The corpus is not a "greatest hits". Each entry is here because it breaks
 * something different, and several of them are here precisely because the
 * viewer handles them badly — a fixture set that only contains structures that
 * work is a fixture set that cannot tell you when you have broken one.
 *
 * `why` is written for a reader who does not do this for a living, because it
 * is what the dropdown shows.
 */

export interface CorpusEntry {
  id: string;
  /** Short display name for the dropdown. */
  name: string;
  /** Plain-English reason to look at it. Shown under the dropdown. */
  why: string;
  /** What it exercises. Not shown in the UI; it is why the entry is in the corpus. */
  tests: string;
  /** Whether RCSB serves an electron-density map for it. */
  hasMap: boolean;
  /** True for entries RCSB only publishes as mmCIF. */
  cifOnly?: boolean;
  /** Set where the viewer is known to handle the entry badly. */
  caveat?: string;
}

export const CORPUS: CorpusEntry[] = [
  {
    id: '1AON',
    name: 'GroEL–GroES chaperonin',
    why: 'A barrel-shaped folding chamber that other proteins are pushed into to fold correctly. Twenty-one chains and around 58,000 atoms.',
    tests: 'the size ceiling — 21 chains, ~58k atoms, everything gets slow here',
    hasMap: true,
    caveat: 'Very large — expect the viewer to pause while it loads and builds.',
  },
  {
    id: '1PRC',
    name: 'Photosynthetic reaction centre',
    why: 'The machine that turns light into chemistry, and the first membrane protein anyone managed to solve. Packed with the coloured pigments that do the work.',
    tests: 'membrane protein, 4 chains, ~950 cofactor atoms, density map',
    hasMap: true,
  },
  {
    id: '1UBQ',
    name: 'Ubiquitin',
    why: 'The small tag cells attach to proteins they intend to destroy. Compact, tidy, and the structure everything else here gets compared against.',
    tests: 'small and well behaved, high quality, density map — the baseline',
    hasMap: true,
  },
  {
    id: '4HHB',
    name: 'Haemoglobin',
    why: 'The oxygen carrier in your blood: four chains, each cradling an iron-bearing heme. The classic picture of a protein complex.',
    tests: 'four chains, biological assembly, heme groups, no map available',
    hasMap: false,
  },
  {
    id: '1CRN',
    name: 'Crambin',
    why: 'A small seed protein, measured in unusually fine detail. About as clean as crystallography gets.',
    tests: 'very high resolution, small, three disulfide bridges',
    hasMap: false,
  },
  {
    id: '1L2Y',
    name: 'Trp-cage (NMR)',
    why: 'A tiny designed protein solved in solution rather than as a crystal, so the file holds 38 slightly different snapshots instead of one.',
    tests: '38-model NMR ensemble — the file that exposed the model-filter bug',
    hasMap: false,
  },
  {
    id: '12E8',
    name: 'Antibody Fab fragment',
    why: 'The business end of an antibody — the part that recognises a target. Numbered by an old convention that trips up most software.',
    tests: 'insertion codes (Kabat numbering), 4 chains, density map',
    hasMap: true,
  },
  {
    id: '10JV',
    name: 'CHI3L1 with an inhibitor',
    why: 'A human protein caught holding a candidate drug molecule. Deposited too recently to fit the old file format at all, so it only exists in the modern one.',
    tests: 'mmCIF-only entry (no legacy PDB file exists), drug-like ligand, ~22k atoms, density map',
    hasMap: true,
    cifOnly: true,
  },
  {
    id: '1BNA',
    name: 'B-DNA dodecamer',
    why: 'A short piece of double-helical DNA — the first one ever solved at atomic detail.',
    tests: 'base-plane fitting and duplex geometry: 12 paired bases in a two-strand DNA ladder',
    hasMap: true,
  },
  {
    id: '1EHZ',
    name: 'Transfer RNA',
    why: 'The adaptor that reads the genetic code and carries the matching amino acid. An L-shaped piece of RNA studded with metal ions.',
    tests: 'RNA base-plane fitting, four tRNA stems, and inline modified nucleotides promoted from HETATM',
    hasMap: true,
  },
  {
    id: '1AAY',
    name: 'Zinc-finger DNA complex',
    why: 'A small DNA-bound zinc-finger protein: the protein grips the DNA helix with zinc-coordinated fingers.',
    tests: 'mixed protein–DNA chain split, protein cartoon beside a DNA ladder, and zinc coordination',
    hasMap: false,
  },
];

/**
 * What loads when the URL carries no `?pdb=`.
 *
 * 1AON is the most striking thing in the corpus — a 21-chain barrel with a cap
 * on it, and a density map behind it — and it is deliberately the most
 * expensive: ~58k atoms parsed and built synchronously on the main thread, so
 * the first paint is a visible pause rather than instant. That is a considered
 * trade (the first frame is the whole pitch), not an oversight, and it is the
 * strongest possible argument for moving parse and build to a worker — see
 * backlog 6.2, which this default now makes everybody's problem rather than
 * only large-structure users'.
 */
export const DEFAULT_PDB_ID = '1AON';

export function corpusEntry(id: string): CorpusEntry | undefined {
  const clean = id.trim().toUpperCase();
  return CORPUS.find((e) => e.id === clean);
}
