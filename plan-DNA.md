# plan-DNA.md — drawing DNA and RNA

Closes **backlog 1.6** ("Nucleic acid support") and **backlog3 6.4** ("Nucleic
acids are the largest silent failure"). Written against the state of the tree at
`73fd160`, branch `DNA`.

---

## 1. What is actually broken

Load `1BNA` (B-DNA dodecamer) today and the viewer parses it correctly, then
draws almost nothing. Nothing errors. The corpus entry already admits this:

> `1BNA` — "DNA and RNA are not drawn yet — this one comes up almost empty."

The cause is a single structural assumption that runs through the whole
pipeline: **a residue is a thing with a Cα**.

`Residue.ca` ([pdb.ts:37](src/lib/pdb.ts:37)) is set only when an atom is
literally named `CA` ([pdb.ts:262](src/lib/pdb.ts:262),
[cif.ts:284](src/lib/cif.ts:284)). A nucleotide has no `CA`, so every DNA/RNA
residue carries `ca: null`, and every consumer of `ca` degrades to nothing:

| Consumer | Behaviour on 1BNA / 1EHZ |
|---|---|
| [`splitIntoSegments`](src/lib/cartoon.ts:129) | `if (!res.ca)` is a hard segment break, so **every** residue breaks the chain. Zero segments ≥ 2 → `buildCartoon` returns `[]`. |
| `rebuild()` reps `cartoon` / `backbone` / `tube` / `wireframe` ([protein.ts:907–946](src/lib/protein.ts:907)) | All four call `buildCartoon` → empty group. Four of seven representations, including both defaults (`store.ts` boots `cartoon`). |
| [`assignSSByGeometry`](src/lib/pdb.ts:117) | Runs on nucleic chains, reads `r.ca` → all `null` → every residue stays `'C'`. Snapshot records **`1BNA`: estimated, 0% H, 0% S, 100% C** — a *false provenance claim*: nothing was estimated. |
| [`selectionInfo`](src/store.ts:174) | `bFactor: '—'`, `position: (0, 0, 0)` for every nucleotide. The InfoPanel labels them "B-factor Cα" / "Position Cα". |
| [`SequenceStrip`](src/components/SequenceStrip.tsx:48) | `aminoAcidFor(res.name)?.one ?? '?'` → 24 `?` for 1BNA, 76 for 1EHZ. |
| [`residueColor`](src/lib/colors.ts:243) default branch | Falls through to `ssColor(res.ss)` → `'C'` → **every base is the same amber**. `hydrophobicity`, `charge` and `hydropathy` silently classify nucleotides as "polar" / "neutral" / KD 0. |
| [`residueCenter`](src/lib/protein.ts:1197) | Falls back to the atom centroid, so **picking does work** — you can click an invisible base. |
| [`generateFigureCaption`](src/lib/export.ts:203) | `repDescriptions` says "polypeptide backbone Cα atomic trace" for a DNA duplex. |

What *does* render: `spheres`, `ballstick` and `surface` all go through
`polymerAtoms()` and work correctly today. So 1BNA is not literally empty — the
three atomic representations are fine, the four backbone ones are blank.

### The second failure, specific to RNA

`1EHZ` (tRNA) is worse than 1BNA in a way that is easy to miss. Fourteen of its
76 residues are **modified nucleotides deposited as `HETATM`**:

```
2MG 10 · H2U 16 · H2U 17 · M2G 26 · OMC 32 · OMG 34 · YYG 37
PSU 39 · 5MC 40 · 7MG 46 · 5MC 49 · 5MU 54 · PSU 55 · 1MA 58
```

Both parsers push `HETATM` straight to `protein.hetAtoms`
([pdb.ts:249](src/lib/pdb.ts:249), [cif.ts:271](src/lib/cif.ts:271)), so those
fourteen residues are not in `chain.residues` at all. Even after a P-trace
builder exists, the tRNA backbone would come out as **15 disconnected
fragments**. This has to be fixed in the parse layer or the RNA half of the work
does not land.

(1EHZ's other hetero content — Mg²⁺ and Mn²⁺ ions, 160 waters — is drawn today
by `buildHetOverlay`, which is exactly why the corpus caveat reads "you will see
the metals and little else.")

---

## 2. Detection: composition, not a name whitelist

A residue-name whitelist (`DA DC DG DT DU A C G U`) handles 1BNA and fails 1EHZ,
because a whitelist can never be complete — the PDB chemical component
dictionary has well over a thousand modified nucleotides.

Every one of 1EHZ's fourteen modified residues was checked against the fixture,
and all fourteen carry the same atoms:

```
PSU:  N1 C2 N3 C4 C5 C6 O2 O4 C1' C2' O2' C3' C4' O3' O4' C5' O5' P OP1 OP2
YYG:  P OP1 OP2 O5' C5' C4' O4' C3' O3' C2' O2' C1' N9 C8 N7 C5 C6 O6 N1 C2 N2 N3 C3 C4 C10 …
1MA:  P OP1 OP2 O5' C5' C4' O4' C3' O3' C2' O2' C1' N9 C8 N7 C5 C6 N6 N1 CM1 C2 N3 C4
```

So the rule is structural and needs no dictionary:

> **A residue is nucleic if it has an atom named `C1'`** (or the old-style
> `C1*`). C1′ is the glycosidic carbon that joins the sugar to the base. Every
> nucleotide has one; no amino acid has one.

Ring-atom names are standard across all fourteen too (`N1 C2 N3 C4 C5 C6` for
pyrimidines, plus `N7 C8 N9` for purines), so base-plane fitting works on
modified bases without special-casing. Note **PSU is C-glycosidic** — C1′ bonds
to C5, not N1 — which affects the base-attachment stick, not the plane fit.

Purine vs pyrimidine: presence of `N9`. Deoxy vs ribo: absence of `O2'`.

---

## 3. Design

### 3.1 Parse layer — `src/lib/pdb.ts`, `src/lib/cif.ts`

Extend the model rather than replacing it. `ca` stays exactly as it is so
nothing protein-shaped changes.

```ts
export type ResidueKind = 'protein' | 'nucleic' | 'other';

export interface Residue {
  // … existing fields unchanged …
  kind: ResidueKind;
  /** Backbone anchor: Cα for protein, P for nucleic (C3' when P is absent). */
  anchor: Atom | null;
  /** C1' — the glycosidic carbon. Nucleic only. */
  c1: Atom | null;
}

export interface Chain {
  id: string;
  residues: Residue[];
  /** Dominant kind of the chain's residues; 'other' for a mixed or unrecognised chain. */
  kind: ResidueKind;
}
```

`anchor` is the load-bearing addition: it is `res.ca` for protein and `res.p ??
res.c3` for nucleic, so everything that currently reads `res.ca` for *position*
(as opposed to for *"is this a real residue"*) can read `res.anchor` instead and
work for both. A 5′-terminal residue has no P — 1BNA's residue 1 of each strand
is exactly that case — hence the C3′ fallback.

Both parsers get a shared `classifyResidue(res)` post-pass (exported from
`pdb.ts`, imported by `cif.ts`, matching how `elementFromName` and
`assignSSByGeometry` are already shared).

### 3.2 Promoting inline modified nucleotides

New post-parse pass, `promoteInlineHetResidues(protein)`, run by both parsers
before SS assignment:

1. Group `hetAtoms` into residues by `(chain, resSeq, iCode)`.
2. Drop waters and anything without `C1'` (so ions, ligands and HOH are
   untouched and keep flowing to `buildHetOverlay`).
3. A candidate is promoted into `chain.residues` when its `P` is within **2.0 Å**
   of some chain residue's `O3'`, or its `O3'` is within 2.0 Å of some chain
   residue's `P` — i.e. it is genuinely covalently in the backbone.
4. Record the count on `Provenance` as `hetPromoted`, and surface it as a badge
   in the InfoPanel, because moving a `HETATM` into the polymer is a modelling
   decision and this project's house style is to say so rather than let it look
   like it came from the file.

The 2.0 Å distance test matches the cutoff already used by
[`computeBonds`](src/lib/bonds.ts:26) — same heuristic, same number, deliberately.
A residue-number-range fallback is explicitly **not** included: numbering is
unreliable (12E8 is in the corpus precisely because of Kabat insertion codes),
and a wrong promotion is worse than a visible break.

Expected on 1EHZ: 14 promoted, chain A goes from 62 residues in 15 fragments to
76 residues in 1.

### 3.3 Honest secondary structure

[`assignSSByGeometry`](src/lib/pdb.ts:117) skips chains with `kind === 'nucleic'`.
`Provenance.ssSource` gains a third value:

```ts
ssSource: 'records' | 'estimated' | 'not-applicable';
```

`'not-applicable'` when every chain is nucleic (1BNA, 1EHZ); `'records'` /
`'estimated'` continue to describe the protein chains of a mixed structure. The
InfoPanel badge and the "shape estimated" note change accordingly, and the
residue card hides the Structure row entirely for a nucleotide rather than
printing "Coil · estimated" about a guanine.

`SNAPSHOT.md`'s "What had to be guessed" table currently claims 1BNA and 1EHZ are
`**estimated**` 100% coil. After this change they read `n/a` — the snapshot diff
is the proof the false claim is gone.

### 3.4 Shared ribbon machinery — new `src/lib/ribbon.ts`

`cartoon.ts` already contains the exact spline machinery the nucleic backbone
needs, welded to `Residue.ca` and to SS-dependent cross-sections. Rather than
copy it, lift the geometry-only parts into `ribbon.ts`:

- `sampleSpline(points, owners, samplesPerResidue)` → `RibbonSample[]`
  (the per-interval Catmull-Rom with the `t ∈ [1/3, 2/3]` central-span trick)
- `buildFrames(samples)` (the parallel transport, unchanged)
- `buildTubeMesh(samples, radiiOf, colorOf, residueIdOf, material)` — the ring
  extrusion, with the cross-section radii supplied by the caller instead of
  switched on `res.ss` internally

`cartoon.ts` then keeps only what is protein-specific: `splitIntoSegments` on
`ca`, `crossSectionRadii` on `ss`, `applyStrandTaper`, `applyHelixCoil`.

This is a pure refactor and must be landed and verified as its own commit —
`npm run snapshot:check` must show **zero drift** across all ten corpus entries
before any nucleic code is written. Every ribbon in the app depends on this code,
including the winding-order and handedness fixes documented in its comments.

### 3.5 The nucleic builder — new `src/lib/nucleic.ts`

```ts
export type NucleicStyle = 'ladder' | 'backbone' | 'sticks';

export interface NucleicOptions {
  style?: NucleicStyle;              // default 'ladder'
  colorOf: (res: Residue) => THREE.Color;
  residueIdOf?: (res: Residue) => number;
  backboneRadius?: number;           // default 0.9 Å
  slabThickness?: number;            // default 0.40 Å
  samplesPerResidue?: number;        // default 8
  radialSegments?: number;           // default 8
}

export function buildNucleic(chains: Chain[], opts: NucleicOptions): THREE.Mesh[];
```

**Backbone trace.** Segments split on a missing `anchor` *and* on an
anchor–anchor distance over **8.0 Å** (consecutive P atoms sit ~5.9–7.0 Å apart
in both A- and B-form; anything beyond 8 Å is a chain break, not a stretch).
Note this is a *distance* test where `cartoon.ts` uses a *numbering* test
(`res.num - prevNum > 1`) — numbering cannot be trusted after het promotion,
since promoted residues may not be contiguous. Then `sampleSpline` +
`buildFrames` + `buildTubeMesh` with a constant circular cross-section, painted
per-residue exactly as the cartoon is, carrying the same `residueId` attribute so
hover/selection whiteout and picking work with no changes to
[`applySurfaceWhite`](src/lib/protein.ts) or `collectSurfaceTargets`.

**Base slabs** (`ladder`, the default). Per residue:

1. Collect ring atoms by name — pyrimidine `N1 C2 N3 C4 C5 C6`, purine adds
   `N7 C8 N9 C4 C5`. Need ≥ 4 present, else fall back to `sticks` for that one
   residue.
2. Centroid `c`; plane normal `n` by Newell's method over the ring polygon
   (robust to the non-planarity real bases have, and to YYG's extra
   substituents, which are excluded because they are matched by name).
3. In-plane basis: `u` = normalised (first ring atom − c) projected into the
   plane, `v = n × u`. Extent = max |proj| along each axis over the ring atoms,
   plus 0.35 Å pad.
4. Emit a slab: two parallel hexagon/pentagon-ish polygons at `c ± n·(t/2)` plus
   a quad strip rim. An indexed `BufferGeometry`, one merged geometry per
   segment, vertex-coloured, carrying `residueId`.
5. Attachment stick: a short cylinder from `C1'` to the nearest ring atom
   (`N9` purine, `N1` pyrimidine — and `C5` for PSU, which the "nearest ring
   atom" rule handles without a special case), plus a stub from the backbone
   spline to `C1'`. Reuse [`buildBondMesh`](src/lib/bonds.ts:135) via one
   `InstancedMesh` for all sticks in the structure.

**`backbone` style**: trace only, no bases — the readable choice for a ribosome.
**`sticks` style**: ring atoms as small spheres + `computeBonds` bonds, for
looking at a single base closely.

Cost estimate: 1BNA is 24 bases → ~24 slabs × ~40 triangles ≈ 1k triangles, plus
one trace mesh per strand. Negligible. A ribosome (~5k nucleotides) is ~200k
triangles for the slabs, which is the same order as 1AON's surface (278k) and is
the reason `backbone` style exists.

### 3.6 Base pairs — `detectBasePairs(chains)`

Two bases pair when:
- the purine `N1` / pyrimidine `N3` are within **3.5 Å**, and
- the ring-plane normals are within **35°** of antiparallel (`|n₁ · n₂| > 0.82`).

Returns `Array<{ a: Residue; b: Residue; kind: 'WC' | 'other' }>`, `WC` when the
base identities are A–T / A–U / G–C. Used for three things: an optional rung
cylinder between the two slab centroids (the thing that makes a duplex read as a
double helix rather than two ropes); a `stats` row ("12 base pairs" for 1BNA);
and a `methods.ts` note, because it is a geometric heuristic and not
[DSSR](http://x3dna.org)-grade pairing.

Ship the geometry first; the rung and the stat can be a follow-up commit.

### 3.7 Colour — `src/lib/colors.ts`

New `ColorMode = 'base'` and a nucleotide palette in the existing warm-amber key:

```ts
export const BASE_COLORS: Record<string, string> = {
  A: '#e8a83c',  // adenine   — amber
  T: '#7a9bd4',  // thymine   — blue
  U: '#7a9bd4',  // uracil    — same as T, its RNA counterpart
  G: '#93b96a',  // guanine   — sage
  C: '#d9654f',  // cytosine  — warm red
};
export const MODIFIED_BASE_COLOR = '#9a948a'; // warm grey — parent base unknown
```

`residueColor` branches on `res.kind` **before** the mode switch:

| Mode | Nucleotide behaviour |
|---|---|
| `ss` | → base identity (there is no helix/strand to encode) |
| `base` (new) | base identity, for both kinds |
| `chain`, `rainbow`, `bfactor` | unchanged — all three are meaningful |
| `element` | unchanged — atomic reps colour from `elementColor` directly |
| `hydrophobicity`, `charge`, `hydropathy` | **neutral grey**, and the legend says "not defined for nucleotides" |

That last row is the point. Kyte–Doolittle is an amino-acid scale; `KD[…] ?? 0`
currently returns 0 for every base and paints the whole duplex one mid-ramp
colour that looks like a measurement. Grey plus a legend line is the honest
output, and matches how `ssSource: 'estimated'` is already surfaced.

`legendFor` gains a nucleic branch (base rows when nucleic chains are present,
appended after the protein rows for a mixed structure).

`baseLetter(resName)` maps `DA/A/ADE → 'A'`, `DT/T/THY → 'T'`, `DU/U → 'U'`,
`DG/G/GUA → 'G'`, `DC/C/CYT → 'C'`, and modified names to their parent where
known (`PSU → U`, `5MC → C`, `1MA/2MG/M2G/7MG/OMG → A`/`G`, `H2U/5MU → U`,
`OMC → C`, `YYG → G`) with a `null` fallback.

### 3.8 Viewer wiring — `src/lib/protein.ts`

`rebuild()` ([protein.ts:898](src/lib/protein.ts:898)) splits chains once:

```ts
const proteinChains = p.chains.filter((c) => c.kind !== 'nucleic');
const nucleicChains = p.chains.filter((c) => c.kind === 'nucleic');
```

and feeds each to its own builder for the four ribbon representations, with
matching thickness per representation:

| Representation | Protein | Nucleic |
|---|---|---|
| `cartoon` | `buildCartoon` (full) | `buildNucleic` `ladder`, r 0.9 |
| `backbone` | `buildCartoon` r 0.55 | `buildNucleic` `backbone`, r 0.55 |
| `tube` | `buildCartoon` r 1.1 | `buildNucleic` `backbone`, r 1.1 |
| `wireframe` | `buildCartoon` + wireframe mat | same material swap on both |
| `spheres`, `ballstick`, `surface` | unchanged — already correct | unchanged |

A protein–DNA complex therefore draws both halves in one group, and
`collectSurfaceTargets` is passed the same `true` for the ribbon reps, so
hover/selection whiteout covers the nucleic meshes too.

`residueCenter` / `residuePickRadius` switch from `res.ca` to `res.anchor`. The
centroid fallback stays, so picking behaviour on 1BNA does not regress.

The nucleic style is viewer state (`setNucleicStyle`), not a new `Representation`
value — adding "Ladder" to the main dropdown would offer an option that does
nothing on ubiquitin, and `Representation` is serialised into the share URL
([url.ts:16](src/lib/url.ts:16)), so widening the enum widens the URL contract.

### 3.9 UI

- **Sidebar** — a "Nucleic acid" sub-section, rendered only when
  `state.hasNucleic`: a Ladder / Backbone only / Sticks selector and a
  "show base pairs" checkbox. Same conditional pattern as the existing
  surface-only and ballstick-only controls
  ([Sidebar.tsx:285](src/components/Sidebar.tsx:285)).
- **SequenceStrip** — `baseLetter(res.name) ?? aminoAcidFor(res.name)?.one ?? '?'`,
  modified nucleotides lowercase with the full residue name in the existing
  `title` tooltip. 1BNA reads `CGCGAATTCGCG` on both strands, which is a
  correctness check anyone can do by eye.
- **InfoPanel** — row labels follow `kind`: "B-factor P" / "Position P" for
  nucleotides, and the Structure row is hidden rather than showing "Coil". A
  "modified nucleotide" badge on a promoted residue.
- **StructureDiagram** — nucleobase SMILES so the 2D panel works on a base.
  Add to `aminoacids.ts` (or a sibling `nucleobases.ts`, cleaner):
  adenine `Nc1ncnc2[nH]cnc12`, guanine `Nc1nc2[nH]cnc2c(=O)[nH]1`,
  cytosine `Nc1cc[nH]c(=O)n1`, thymine `Cc1c[nH]c(=O)[nH]c1=O`,
  uracil `O=c1cc[nH]c(=O)[nH]1`. Free base, not the nucleotide — the panel shows
  chemical identity, and the sugar-phosphate would dominate the layout.
- **`store.ts`** — `hasNucleic`, `nucleicStyle`, `showBasePairs`; `selectionInfo`
  reads `r.anchor` instead of `r.ca`; a "Base pairs" stat row when applicable.

### 3.10 Docs, corpus, harness

- `corpus.ts` — rewrite the `caveat` and `tests` strings for 1BNA and 1EHZ. They
  currently *advertise* the bug ("the viewer cannot draw it yet, and should say
  so"); after this they describe what the entries exercise (base-plane fitting;
  inline modified nucleotides promoted from `HETATM`).
- `snapshot.mjs` — add per-chain `kind`, nucleic residue count, promoted-het
  count and base-pair count to the recorded metrics; regenerate `SNAPSHOT.md`.
  The `ssSource` column for 1BNA/1EHZ flipping `estimated → n/a` and 1EHZ's
  residue count going 62 → 76 are the diffs that prove §3.2 and §3.3 landed.
- `methods.ts` — a `nucleic` note (base-plane fit, pairing cutoffs, the 2.0 Å
  promotion rule), in the established algorithm / params / limits shape.
- `export.ts` — `repDescriptions` for the nucleic reps; `colorDescriptions` for
  `base`; `wireframe` is missing from that map today and should be added while
  it is open.
- `README.md` — the "no nucleic acids" limit line goes (backlog3 8.2).
- `backlog.md` 1.6 and `backlog3.md` 6.4 — marked done in the annotated house
  style, recording the two things worth knowing: the C1′ composition rule, and
  that 1EHZ's fourteen inline `HETATM` nucleotides were the real work.

---

## 4. Order of work

Each phase is independently verifiable and leaves the app in a shippable state.

| Phase | Work | Done when |
|---|---|---|
| **0** | Extract `ribbon.ts` from `cartoon.ts`. Pure refactor. | `npm run snapshot:check` clean; all ten corpus entries visually identical |
| **1** | `ResidueKind`, `anchor`, `c1`, `Chain.kind`, `classifyResidue` in both parsers. Skip nucleic in `assignSSByGeometry`; `ssSource: 'not-applicable'`. | Snapshot shows 1BNA/1EHZ as `n/a`, protein entries unchanged |
| **2** | `promoteInlineHetResidues`. | 1EHZ chain A = 76 residues, `hetPromoted: 14`, het count drops by 332 − ion/water atoms |
| **3** | `nucleic.ts`: backbone trace only. Wire into `rebuild()`. | 1BNA draws two smooth strands; 1EHZ draws one continuous L |
| **4** | Base slabs + attachment sticks. | 1BNA reads as a recognisable B-form double helix |
| **5** | Colour: `base` mode, `residueColor` branch, neutral grey for the AA-only scales, legend. | Each mode on 1BNA shows something meaningful or is explicitly marked n/a |
| **6** | UI: sequence strip letters, InfoPanel labels, sidebar style control, nucleobase diagrams. | Strip reads `CGCGAATTCGCG`; clicking a base shows a purine/pyrimidine diagram |
| **7** | `detectBasePairs` + rungs + stat + methods note. | 1BNA reports 12 base pairs, all Watson–Crick |
| **8** | Docs, corpus text, snapshot regeneration, backlog entries. | `snapshot:check` clean against the regenerated baseline |

Phases 0–4 are the substance; 5–8 are what make it match the rest of the app's
standard of saying what it did.

---

## 5. Verification

**Numeric** — `npm run snapshot` before and after each phase. The expected
deltas are stated per phase above; anything else moving is a regression. In
particular no protein entry's atom count, bond count, SS composition or surface
area may move at any point.

**By eye, per phase, against the two corpus fixtures:**

- `1BNA` — twelve base pairs, ~10.5 bp per turn, ~34 Å rise per turn, minor and
  major grooves visibly different widths. Both strands must be continuous and
  antiparallel. Sequence strip reads `CGCGAATTCGCG` twice.
- `1EHZ` — the L-shape is the check. tRNA folds into an L only if all four stems
  are drawn *and* the backbone is continuous through the modified nucleotides; if
  §3.2 is wrong it comes out as a tangle of fragments, unmistakably.
- `1AON`, `1UBQ`, `4HHB` — must be pixel-unchanged throughout. These are the
  regression witnesses for the phase-0 refactor.

**Mixed structures** are the gap in the corpus: every entry is either all-protein
or all-nucleic, so nothing here exercises the split in `rebuild()`. Add one
protein–DNA complex to the corpus in phase 8 — a nucleosome (`1KX5`) or a
zinc-finger–DNA complex (`1AAY`) — otherwise the mixed path ships untested.

**Manual smoke:** load 1BNA, cycle all seven representations and all colour
modes, hover and click a base, share the URL and reload it, export a PNG and read
the generated caption for anything still describing a Cα trace.
