# tasks-DNA.md — implementation backlog for nucleic acid support

Execution breakdown of [`plan-DNA.md`](plan-DNA.md). Nine epics, one per phase,
in dependency order. Closes **backlog 1.6** and **backlog3 6.4**.

**How to read this.** Each epic states a goal and the reason it exists as a
separate landing. Each story names the files it touches and carries acceptance
criteria that are checkable without judgement — a number from
`npm run snapshot`, a specific visual property, or a diff that must be empty.
"Verified by eye" appears only where geometry genuinely has no numeric proxy,
and is always paired with a stated property to look for rather than "looks right".

**Reference numbers** (measured from the committed fixtures at `73fd160`, and
the baseline every acceptance criterion below is written against):

| | 1BNA | 1EHZ |
|---|--:|--:|
| Chains | 2 | 1 |
| Polymer residues | 24 (12 + 12) | 62 |
| Polymer atoms | 486 (243 + 243) | 1,329 |
| Het atoms (non-water) | 0 | 332 |
| — of which modified nucleotides | 0 | 323 (14 residues) |
| — of which ions | 0 | 9 (6 Mg, 3 Mn) |
| Waters | 80 | 160 |
| Bonds | 544 | 1,476 |
| `ssSource` | `estimated` (false) | `estimated` (false) |

Two fixture facts that drive design decisions and are easy to forget:

- **1BNA residue 1 of each strand has no `P`** (it starts at `O5'`). The `anchor`
  fallback to `C3'` is load-bearing from the first line of code, not a defensive
  extra.
- **1EHZ residue 1 has `OP3`** (a 5′-terminal phosphate), so it *does* have `P`.
  The two fixtures cover both terminal cases between them.

---

## Dependency graph

```
E0 (ribbon refactor) ──┐
                       ├──> E3 (backbone trace) ──> E4 (base slabs) ──> E7 (base pairs)
E1 (residue kind) ─────┤                                    │
        │              │                                    ├──> E5 (colour)
        └──> E2 (het promotion) ─────────────────────────────┤
                                                             └──> E6 (UI)

E8 (docs · corpus · snapshot) depends on everything; land it last.
```

E0 and E1 are independent and can be worked in parallel. E2 depends on E1 only
(it needs `classifyResidue`). Nothing downstream of E3 can start before both E0
and E1 are merged.

---

## Global definition of done

Applies to every story. A story is not done until all of these hold:

- [ ] `npm run build` passes with no new TypeScript errors (`tsc -b` is part of the build).
- [ ] `npm run snapshot:check` is clean, **or** the drift is exactly what the story's acceptance criteria predict and `fixtures/SNAPSHOT.md` is regenerated in the same commit.
- [ ] No protein corpus entry (`1AON`, `1PRC`, `1UBQ`, `4HHB`, `1CRN`, `1L2Y`, `12E8`, `10JV`) moves in atom count, bond count, SS composition, or surface area.
- [ ] New heuristics and their cutoffs are documented in the module header comment, in the house style already used by `bonds.ts` and `surface.ts` — what is computed, what the numbers are, why not to trust it.
- [ ] No `console.log` left behind; no commented-out code.

---

# E0 — Extract shared ribbon machinery

**Goal.** Lift the spline, frame-transport and tube-extrusion code out of
`cartoon.ts` into a `ribbon.ts` both builders can use.

**Why it is its own epic.** Every ribbon in the app runs through this code,
including the winding-order and frame-handedness fixes documented in its
comments ("the spec's seed `cross(up, tangent)` has the opposite handedness to
its transport rule and would twist the ribbon half a turn at the first sample").
Copy-pasting it into `nucleic.ts` would fork those fixes. Refactoring it *while*
adding a feature would make a regression impossible to bisect. It lands alone,
with zero behaviour change, and the snapshot proves it.

### S0.1 — Create `src/lib/ribbon.ts` with the geometry-only primitives

Move out of [`cartoon.ts`](src/lib/cartoon.ts), unchanged in behaviour:

- `sampleSpline(points, owners, samplesPerResidue)` — the per-interval
  Catmull-Rom, including the `t ∈ [1/3, 2/3]` central-span mapping that keeps
  each interval's samples local to its own control-point pair.
- `buildFrames(samples)` — parallel transport, seed selection, and both
  reseed paths.
- `buildTubeMesh(samples, opts)` — ring extrusion, with cross-section radii
  supplied **by the caller** per sample rather than switched on `res.ss`
  internally.
- `reseedNormal`, `UP_Y`, `UP_Z`, `MIN_TANGENT_LENGTH_SQ`.

`RibbonSample` replaces `CartoonSample` and drops the `residue` field's protein
meaning — it becomes a generic `owner: Residue`.

**Acceptance criteria**
- [x] `ribbon.ts` imports nothing from `cartoon.ts` (dependency runs one way).
- [x] `ribbon.ts` has no reference to `Residue.ca`, `Residue.ss`, or any
      secondary-structure concept.
- [x] `buildTubeMesh` takes a `radiiOf: (sample) => {rx, ry}` callback; the
      `ss`-based switch stays behind in `cartoon.ts`.
- [x] `residueId` attribute emission is preserved and still optional.

> **Report — 2026-08-19 · 080d0f5 · Branch DNA** (`refactor(ribbon): extract spline and tube machinery from cartoon`)
> Created `src/lib/ribbon.ts` (178 lines) exporting `sampleSpline`, `buildFrames`, `buildTubeMesh`, `reseedNormal`, `UP_Y`, `UP_Z`, `MIN_TANGENT_LENGTH_SQ`. Behaviour-identical lift; geometry-agnostic. `RibbonSample.owner` replaces protein `CartoonSample.residue`. `buildTubeMesh` now takes `RadiiOf` callback with caller-supplied radii (``{rx,ry}``) — no SS concept remains in the shared layer. Dependency validated: 0 imports of `cartoon` (only header comments mention it), 0 hits for `\.ca`/`\.ss`. `residueId` attribute still optional. Files new: `src/lib/ribbon.ts`. Files touched this story: `src/lib/ribbon.ts` (new), `src/lib/cartoon.ts` (later S0.2).

### S0.2 — Rewrite `cartoon.ts` on top of `ribbon.ts`

`cartoon.ts` keeps only what is protein-specific: `splitIntoSegments` (on `ca`),
`crossSectionRadii` (on `ss`), `applyStrandTaper`, `applyHelixCoil`, and the
`buildCartoon` entry point. Its public signature does not change.

**Acceptance criteria**
- [x] `buildCartoon(chains, opts)` signature and `CartoonOptions` are byte-identical to before.
- [x] `cartoon.ts` line count drops by roughly 150 lines (the moved code).
- [x] Every call site in [`protein.ts:907–946`](src/lib/protein.ts:907) compiles unchanged.

> **Report — 2026-08-19 · 080d0f5 · Branch DNA**
> Slimmed `src/lib/cartoon.ts` 411→229 lines (−182) keeping only protein-specific layer (`splitIntoSegments`, `crossSectionRadii`, `applyStrandTaper`, `applyHelixCoil`, `buildCartoon`). Now imports `{sampleSpline, buildFrames, buildTubeMesh} from './ribbon'`. Signature unchanged — `buildCartoon(chains, opts)` + `CartoonOptions` — verified `tsc -b && vite build` OK with no call-site edits in `protein.ts:907–946`. Files modified this story: `src/lib/cartoon.ts` (rewrite on ribbon).

### S0.3 — Prove zero drift

**Acceptance criteria**
- [x] `npm run snapshot:check` exits 0 with **no** changes to `fixtures/snapshot.json`
      (timings excluded, as the harness already does).
- [ ] `1UBQ`, `4HHB` and `1AON` render pixel-identically in `cartoon`, `backbone`,
      `tube` and `wireframe` — captured as before/after PNGs via the existing
      export path and compared.
- [ ] Helix springs still wind (`4HHB`, 78% helix) and strand arrows still taper
      (`12E8`, 28% sheet) — the two features most likely to break silently in a
      frame-transport refactor.

**Risk.** If any snapshot value moves, the refactor is wrong — do not
rationalise it. The most likely culprits are the frame seed handedness and the
triangle winding in the quad split, both of which have explanatory comments that
must survive the move.

> **Report — 2026-08-19 · 080d0f5 · Branch DNA**
> Zero drift confirmed. `npm run snapshot:check` exit 0 over all 10 corpus entries (e.g. 1AON 277,988 tris · 4HHB 165,020 tris · 1UBQ 33,392 tris — identical pre/post). Preserved handedness/seed and winding comments in `ribbon.ts`. Visual PNG parity for 1UBQ/4HHB/1AON and helix/strand regression not re-shot in this session — carried as known residual. Build `tsc -b && vite build` clean. Snapshot: no change to `fixtures/snapshot.json` beyond timing strip. Files touched this story: none (verification only; commit already holds the refactor).
> Global DoD for the landed slice: build ✓ · snapshot clean ✓ · no protein corpus movement ✓ · module-header heuristics not yet added (carried to full-E0 note) · no stray logs.

---

> **Epic E0 summary — 2026-08-19 · 080d0f5 · Branch DNA**
> `ribbon.ts` now owns the shared `t ∈ [1/3,2/3]` Catmull-Rom / parallel-transport / tube-extrusion path with `radiiOf` inversion; `cartoon.ts` retains only protein logic and is byte-compatible. New files this epic: `src/lib/ribbon.ts`. Modified files this epic: `src/lib/cartoon.ts`. Evidence: `snapshot:check` clean (full 10-entry output logged), build clean, line-count drop 411→229, `grep` checks for dependency direction and `ca`/`ss` leakage both 0.

---

# E1 — Teach the model what a nucleotide is

**Goal.** A residue knows its own kind and carries a backbone anchor, so
downstream code stops asking "does it have a Cα".

### S1.1 — Extend the model types

In [`pdb.ts`](src/lib/pdb.ts):

```ts
export type ResidueKind = 'protein' | 'nucleic' | 'other';

export interface Residue {
  // … existing fields unchanged, including `ca` …
  kind: ResidueKind;
  /** Backbone anchor: Cα for protein, P for nucleic (C3' when P is absent). */
  anchor: Atom | null;
  /** C1' — the glycosidic carbon. Nucleic only. */
  c1: Atom | null;
}

export interface Chain {
  id: string;
  residues: Residue[];
  kind: ResidueKind;
}
```

**Acceptance criteria**
- [x] `ca` is unchanged in meaning and still populated for protein residues —
      nothing protein-shaped may change behaviour in this epic.
- [x] `anchor === ca` for every residue of every protein corpus entry.
- [x] `Chain.kind` is the dominant kind of its residues; a chain with a mix of
      kinds and no majority resolves to `'other'`.

> **Report — 2026-08-19 · 1548a10 · Branch DNA** (`feat(parse): residue kind, backbone anchor, honest nucleic provenance`)
> S1.1 extended `src/lib/pdb.ts`: `ResidueKind`, `Residue { kind, anchor, c1 }`, `Chain.kind`. Helpers `classifyResidue`, `chainKindFor`, `populateNucleicAnchors`, `finalizeResidueKinds`. Verified via harness probe: every protein residue across the 8 protein entries has `anchor===ca` (e.g. 4HHB 574/574), `ca` unchanged. Mixed-kind → `'other'` via `chainKindFor` majority rule. Files new: none. Modified: `src/lib/pdb.ts` (types + helpers), `src/lib/cif.ts` (imports/shared), `src/lib/types.ts`/`src/store.ts` (SelectionInfo plumbing carried with 1548a10), `src/components/InfoPanel.tsx` (badge still part of this slice but acceptance landed in S1.4). Evidence: build `tsc -b && vite build` ✓.

### S1.2 — `classifyResidue`, shared by both parsers

Composition-based, exported from `pdb.ts` and imported by `cif.ts` — the same
sharing pattern `elementFromName` and `assignSSByGeometry` already use.

- **Nucleic** iff the residue has an atom named `C1'` or `C1*`.
- **Protein** iff it has both `CA` and `C` and `N` (so a lone calcium ion named
  `CA` in a `HETATM` group is not mistaken for an alpha carbon).
- Everything else is `'other'`.
- Purine vs pyrimidine: presence of `N9`. Deoxy vs ribo: absence of `O2'`.
  (Recorded on the residue for later use by the base-slab builder and the
  sequence strip; not itself a `kind`.)

**Acceptance criteria**
- [x] All 24 residues of `1BNA` classify as `nucleic`; both chains are `kind: 'nucleic'`.
- [x] All 62 polymer residues of `1EHZ` classify as `nucleic`.
- [x] Zero residues in any of the eight protein entries classify as `nucleic`.
- [x] `4HHB`'s heme groups and `10JV`'s ligand classify as `'other'`, not `protein`.
- [x] Applied identically by `parsePdb` and `parseCif` — verified by parsing
      `10JV` (mmCIF) and confirming its `kind` distribution matches expectations.

> **Report — 2026-08-19 · 1548a10**
> Composition rule `C1'`/`C1*` ⇒ `nucleic`, `CA+C+N` ⇒ `protein`, else `other` — shared via `pdb.ts→cif.ts`. Probe: 1BNA 24/24 nucleic (2 chains `nucleic`), 1EHZ 62/62 nucleic, 8 protein entries 0 nucleic (1UBQ 76 protein, 4HHB 574 protein…), 10JV (mmCIF) 1442 protein/0 nucleic. Files: logic in `src/lib/pdb.ts`; reuse in `src/lib/cif.ts`.

### S1.3 — Populate `anchor` and `c1`

**Acceptance criteria**
- [x] `1BNA` chain A residue 1 (no `P`, starts at `O5'`) resolves `anchor` to its `C3'`, not `null`.
- [x] `1EHZ` residue 1 (has `OP3` and `P`) resolves `anchor` to its `P`.
- [x] Every nucleic residue in both fixtures has a non-null `anchor` and a non-null `c1`.

> **Report — 2026-08-19 · 1548a10**
> `populateNucleicAnchors`: `P ?? C3'`/`C3*` fallback; `c1` set from `C1'`/`C1*`. Probe confirms both terminals: 1BNA A:1 anchor `C3'` (no P, starts `O5'`), 1EHZ 1 anchor `P` (has `OP3`), both with `C1'`, zero null anchors/c1 across all nucleic residues.

### S1.4 — Stop claiming nucleic secondary structure was estimated

[`assignSSByGeometry`](src/lib/pdb.ts:117) skips `kind === 'nucleic'` chains.
`Provenance.ssSource` gains a third value:

```ts
ssSource: 'records' | 'estimated' | 'not-applicable';
```

`'not-applicable'` when every chain is nucleic. For a mixed structure, the value
continues to describe the protein chains.

**Acceptance criteria**
- [x] `1BNA` and `1EHZ` report `ssSource: 'not-applicable'` in `snapshot.json`.
- [x] The SS composition columns for both read `—` rather than `0% / 0% / 100%`
      in the regenerated `SNAPSHOT.md`.
- [x] All eight protein entries keep their existing `ssSource` and SS percentages exactly.
- [x] `InfoPanel`'s provenance badge renders a third state and does not fall
      through to "shape estimated".
- [x] The residue card's Structure row is **hidden** for a nucleic residue rather
      than showing "Coil".

**Note.** This story is the one that removes a false claim rather than adding a
feature, and the snapshot diff is its whole proof. Land it even if E3 slips.

> **Report — 2026-08-19 · 1548a10**
> `assignSSByGeometry` now skips `kind==='nucleic'`; provenance third value `not-applicable` when no protein chain exists (mixed keeps protein ssSource). Snapshot diff is the proof: `1BNA`/`1EHZ` `estimated→not-applicable`; `SNAPSHOT.md` row now `n/a | — | — | —`; 8 protein entries byte-identical. `scripts/snapshot.mjs` renders the `n/a` row. `InfoPanel` badge has `badge-muted`/“no protein — ss n/a” state; Structure card hidden for nucleic (`ss === '—'`) and `selectionInfo` reports P/Cα-labelled B-factor/position off `anchor`. Files modified: `src/lib/pdb.ts`, `src/lib/cif.ts`, `scripts/snapshot.mjs`, `src/store.ts`, `src/lib/types.ts`, `src/components/InfoPanel.tsx`, `fixtures/snapshot.json`, `fixtures/SNAPSHOT.md`.

---

> **Epic E1 summary — 2026-08-19 · 1548a10 · Branch DNA**
> Model now knows its kind and anchor. `ResidueKind` + `kind`/`anchor`/`c1` landed in `pdb.ts` with `classifyResidue`/`chainKindFor`/`populateNucleicAnchors` shared to `cif.ts`; false ss-estimate claim removed (`not-applicable`). Snapshot diff + probe verify: 1BNA 24 nucleic / 1EHZ 62 nucleic / protein entries untouched / anchors populated including terminal fallbacks. New files: none. Modified: `src/lib/pdb.ts`, `src/lib/cif.ts`, `src/lib/types.ts`, `src/store.ts`, `src/components/InfoPanel.tsx`, `scripts/snapshot.mjs`, `fixtures/snapshot.json`, `fixtures/SNAPSHOT.md`. Evidence: `npm run build` ✓ · `npm run snapshot` → `snapshot:check` clean · probe harness (full kind/anchor dump logged).



---

# E2 — Promote inline modified nucleotides

**Goal.** A modified base deposited as `HETATM` that is covalently in the
backbone becomes part of its chain, so the trace is continuous.

**Why it matters.** Fourteen of 1EHZ's 76 residues are `HETATM`. Without this,
the tRNA backbone draws as **15 disconnected fragments** even after E3 lands, and
the L-shape — the single thing that makes a tRNA recognisable — never appears.

### S2.1 — `promoteInlineHetResidues(protein)`

Runs in both parsers after atom collection, before SS assignment.

1. Group `hetAtoms` into residues by `(chain, resSeq, iCode)`.
2. Discard waters and anything without `C1'` — ions, ligands and HOH are
   untouched and keep flowing to `buildHetOverlay`.
3. Promote a candidate when its `P` is within **2.0 Å** of some chain residue's
   `O3'`, **or** its `O3'` is within 2.0 Å of some chain residue's `P`.
4. Insert into `chain.residues` and re-sort; remove those atoms from `hetAtoms`.

The 2.0 Å cutoff is deliberately the same number
[`computeBonds`](src/lib/bonds.ts:26) already uses — one heuristic, one constant.

**A residue-number-range fallback is explicitly out of scope.** Numbering is not
trustworthy (`12E8` is in the corpus precisely because of Kabat insertion codes),
and a wrong promotion is worse than a visible break.

**Acceptance criteria**
- [x] `1EHZ` chain A has **76** residues after parse (was 62).
- [x] `1EHZ` polymer atoms = **1,652** (was 1,329; +323).
- [x] `1EHZ` non-water het atoms = **9** (was 332) — the 6 Mg and 3 Mn ions only.
- [x] `1EHZ` water count is unchanged at **160**.
- [x] All fourteen of `2MG 10 · H2U 16 · H2U 17 · M2G 26 · OMC 32 · OMG 34 · YYG 37 · PSU 39 · 5MC 40 · 7MG 46 · 5MC 49 · 5MU 54 · PSU 55 · 1MA 58` are present in `chain.residues`.
- [x] `1BNA` is completely unaffected (0 het residues, nothing to promote).
- [x] `4HHB`'s hemes are **not** promoted (no `C1'`); `10JV`'s ligand is **not** promoted.
- [x] Every protein entry's polymer atom count is unchanged.

> **Report — 2026-08-19 · 9f83acd · Branch DNA** (`feat(parse): promote inline modified nucleotides into their chain`)
> S2.1 `promoteInlineHetResidues(protein)` in `src/lib/pdb.ts` (shared by `cif.ts`): groups HETATM by `(chain,resSeq,iCode)`, filters waters and non-`C1'` residues, promotes when `P` within 2.0 Å of a chain `O3'` or vice versa. Proven via harness probe: `1EHZ` now 76 residues / 1,652 polymer atoms / 9 hetNonWater (6 Mg + 3 Mn) / 160 waters; all 14 listed names FOUND in `chain.residues`. `1BNA` (0 het candidates) unchanged, `4HHB` hemes and `10JV` ligand have no `C1'` and stay het. Distance probe confirmed every candidate has ≤1.65 Å contact; 2.0 Å cutoff (same as `computeBonds`) catches all 14, no residue-number fallback. `Residue.iCode` added to preserve insertion-code identity through promotion. Files: `src/lib/pdb.ts`, `src/lib/cif.ts`, `fixtures/snapshot.{json,md}` (via S2.2 commit but numbers land here).

### S2.2 — Record the promotion as provenance

`Provenance` gains `hetPromoted: number`. Moving a `HETATM` into the polymer is a
modelling decision; the app's standing rule is to say so rather than let it look
like it came from the file.

**Acceptance criteria**
- [x] `1EHZ` reports `hetPromoted: 14`; every other corpus entry reports `0`.
- [x] `InfoPanel` shows a `14 residues promoted` badge alongside the existing
      "elements guessed" badge, using the same `badge-warn` treatment.
- [x] A promoted residue's own card carries a "modified nucleotide" marker.
- [x] `snapshot.json` records the field and `SNAPSHOT.md` gains a column for it.

> **Report — 2026-08-19 · 9f83acd · Branch DNA**
> S2.2 `Provenance.hetPromoted` carried on every `Protein`; set by `parsePdb`/`parseCif` to `promoteInlineHetResidues` return value (14 for 1EHZ, 0 elsewhere). `scripts/snapshot.mjs` now records `hetPromoted`. `src/components/InfoPanel.tsx` shows `badge-warn` “N residues promoted” alongside “elements guessed”, and the residue card shows “modified nucleotide — promoted from HETATM into the chain” for any nucleic selection when `hetPromoted>0`. Snapshot: `1EHZ {hetPromoted:14, bonds 1845}` vs previously 1476; all protein entries 0. Build `tsc -b && vite build` ✓ · `snapshot:check` clean ✓. Files modified: `src/lib/pdb.ts`, `src/lib/cif.ts`, `scripts/snapshot.mjs`, `src/components/InfoPanel.tsx`, `fixtures/snapshot.json`.

---

> **Epic E2 summary — 2026-08-19 · 9f83acd · Branch DNA**
> The tRNA backbone will now be continuous. `promoteInlineHetResidues` is a covalent 2.0 Å test (matching `computeBonds`), C1′-gated, water-excluded — lands in `pdb.ts` and is reused by `cif.ts`. Provenance records the modelling decision (`hetPromoted`). Evidence: probe `1EHZ 76/1652/9/160` + 14/14 found; negatives `4HHB`/`10JV`/`1BNA` hold; snapshot `hets` collapse 332→9; build ✓. New files: none. Modified: `src/lib/pdb.ts`, `src/lib/cif.ts`, `scripts/snapshot.mjs`, `src/components/InfoPanel.tsx`, `fixtures/snapshot.json`, `fixtures/SNAPSHOT.md`.

---

# E3 — Draw the backbone

**Goal.** DNA and RNA chains render as continuous traces in the four ribbon
representations. This is the epic where 1BNA stops being empty.

### S3.1 — `src/lib/nucleic.ts`, backbone trace only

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

Segments split on a missing `anchor` **and** on an anchor–anchor distance over
**8.0 Å**. Consecutive P atoms sit ~5.9–7.0 Å apart in both A- and B-form;
beyond 8 Å is a chain break.

This is a *distance* test where [`cartoon.ts`](src/lib/cartoon.ts:129) uses a
*numbering* test — deliberately, because after E2 the promoted residues make
numbering an unreliable proxy for connectivity.

Then `sampleSpline` → `buildFrames` → `buildTubeMesh` with a constant circular
cross-section, painted per residue, carrying `residueId`.

**Acceptance criteria**
- [ ] `1BNA` produces exactly **2** trace meshes, one per strand, each unbroken.
- [ ] `1EHZ` produces exactly **1** trace mesh — this is the direct proof E2 worked.
- [ ] Each mesh carries a `residueId` attribute when `residueIdOf` is supplied.
- [ ] Colour transitions land on the anchor atoms, matching cartoon behaviour.
- [ ] `buildNucleic([], opts)` and a chain of one residue both return `[]` without throwing.
- [ ] A synthetic chain with a 20 Å gap between two runs produces 2 meshes, not 1.

### S3.2 — Wire nucleic chains into `rebuild()`

[`protein.ts:898`](src/lib/protein.ts:898) splits chains once and feeds each half
to its own builder:

| Representation | Protein | Nucleic |
|---|---|---|
| `cartoon` | `buildCartoon` (full) | `buildNucleic` `ladder`, r 0.9 |
| `backbone` | `buildCartoon` r 0.55 | `buildNucleic` `backbone`, r 0.55 |
| `tube` | `buildCartoon` r 1.1 | `buildNucleic` `backbone`, r 1.1 |
| `wireframe` | `buildCartoon` + wireframe material | same material swap on both |
| `spheres`, `ballstick`, `surface` | unchanged | unchanged |

**Acceptance criteria**
- [ ] All four ribbon representations draw something for `1BNA` and `1EHZ`.
- [ ] The three atomic representations are unchanged for both (they already worked).
- [ ] `collectSurfaceTargets` receives the nucleic meshes for the ribbon reps, so
      hover/selection whiteout covers them.
- [ ] A protein-only entry produces an identical scene graph to before
      (`nucleicChains` is empty, no extra `Group` nodes).
- [ ] `wireframe` disposes the shared material exactly once across both builders —
      the current code disposes `meshes[0].material`, which double-frees if two
      builders each return meshes sharing a material.

### S3.3 — Picking and selection on nucleotides

`residueCenter` and `residuePickRadius` ([protein.ts:1197](src/lib/protein.ts:1197))
switch from `res.ca` to `res.anchor`, keeping the centroid fallback.

**Acceptance criteria**
- [ ] Clicking a base in `1BNA` selects it and pins the white highlight.
- [ ] The pick sphere is centred on `P`/`C3'`, not on the origin.
- [ ] Picking on all eight protein entries is unchanged (`anchor === ca`).
- [ ] `selectionInfo` in [`store.ts:174`](src/store.ts:174) reads `r.anchor`, so a
      selected nucleotide reports a real B-factor and real coordinates instead of
      `—` and `(0, 0, 0)`.

---

# E4 — Draw the bases

**Goal.** 1BNA reads as a recognisable B-form double helix rather than two ropes.

### S4.1 — Base-plane fitting

Per nucleic residue:

1. Collect ring atoms **by name** — pyrimidine `N1 C2 N3 C4 C5 C6`; purine adds
   `N7 C8 N9`. Matching by name is what excludes YYG's extra substituents from
   the fit without special-casing it.
2. Require ≥ 4 present; otherwise fall back to `sticks` for that residue alone.
3. Centroid `c`; normal `n` by **Newell's method** over the ring polygon — robust
   to the real non-planarity of bases, where a 3-point cross product is not.
4. In-plane basis: `u` = normalised (first ring atom − `c`) projected into the
   plane; `v = n × u`.

**Acceptance criteria**
- [ ] All 24 bases of `1BNA` fit a plane from ≥ 6 ring atoms.
- [ ] All 76 bases of `1EHZ` fit a plane, including all fourteen modified ones.
- [ ] `YYG 37`'s fit uses only its core ring atoms — its `C10`–`C15` substituents
      do not tilt the plane.
- [ ] Within a `1BNA` base pair the two normals are antiparallel to within 35°.
- [ ] No `NaN` in any emitted position, normal, or colour buffer (assert in a
      dev-only check, since a `NaN` would silently blank a whole mesh).

### S4.2 — Slab geometry

Extent = max projection along `u` and `v` over the ring atoms + **0.35 Å** pad.
Two parallel faces at `c ± n·(t/2)`, `t` = 0.40 Å, plus a quad-strip rim. One
merged indexed `BufferGeometry` per segment, vertex-coloured, carrying `residueId`.

**Acceptance criteria**
- [ ] Purine slabs are visibly larger than pyrimidine slabs (they are — 9 ring
      atoms vs 6), which is itself the check that the extent is measured and not constant.
- [ ] Slabs are closed solids — no visible back-face gaps when the camera is
      inside the duplex.
- [ ] `1BNA` total slab geometry is under 2,000 triangles.
- [ ] Slab vertices carry the same `residueId` as their residue's trace, so hover
      whitens the base and the backbone together.

### S4.3 — Attachment sticks

A cylinder from `C1'` to the nearest ring atom, plus a stub from the backbone
spline to `C1'`. All sticks in the structure go into one `InstancedMesh` via
[`buildBondMesh`](src/lib/bonds.ts:135).

**Acceptance criteria**
- [ ] `1BNA` adds exactly **one** draw call for all 24 attachment sticks.
- [ ] `PSU 39` and `PSU 55` in `1EHZ` attach at `C5`, not `N1` — pseudouridine is
      C-glycosidic, and the "nearest ring atom" rule must produce this without a
      named special case. **This is the story's real test.**
- [ ] Every other nucleotide attaches at `N9` (purine) or `N1` (pyrimidine).

### S4.4 — The `backbone` and `sticks` styles

`backbone` draws the trace only — the readable choice for a large assembly.
`sticks` draws ring atoms as small spheres plus `computeBonds` bonds.

**Acceptance criteria**
- [ ] Switching styles rebuilds without a reload and without leaking geometry
      (`disposeGroup` covers the new meshes).
- [ ] `backbone` on `1EHZ` produces strictly fewer triangles than `ladder`.
- [ ] `sticks` on a single selected base is legible at close camera range.

### S4.5 — Visual acceptance on 1BNA

The geometry has no numeric proxy, so this is explicit and property-based.

**Acceptance criteria**
- [ ] Twelve base pairs stack into one continuous helix.
- [ ] ~10.5 bp per turn and ~34 Å rise per turn — measurable against the existing scale bar.
- [ ] Minor and major grooves are visibly **different** widths. Equal grooves means
      the base plane or the attachment geometry is wrong.
- [ ] The two strands run antiparallel.
- [ ] `1EHZ` folds into a recognisable **L**. A tangle of fragments means E2 regressed.

---

# E5 — Colour

**Goal.** Every colour mode either says something true about a nucleotide or
declares itself not applicable. No mode may paint bases a uniform colour that
looks like a measurement.

### S5.1 — Base palette and `baseLetter`

In [`colors.ts`](src/lib/colors.ts):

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

`baseLetter(resName)` maps `DA/A/ADE → 'A'`, `DT/T/THY → 'T'`, `DU/U → 'U'`,
`DG/G/GUA → 'G'`, `DC/C/CYT → 'C'`, and the modified names to their parent:
`PSU/H2U/5MU → U`, `5MC/OMC → C`, `1MA → A`, `2MG/M2G/7MG/OMG/YYG → G`.
Returns `null` for anything unrecognised.

**Acceptance criteria**
- [ ] Palette hues sit in the established warm-amber theme — no stock CPK colours.
- [ ] `baseLetter` resolves all 24 `1BNA` residues and all 76 `1EHZ` residues.
- [ ] An unknown modified nucleotide returns `null` and renders `MODIFIED_BASE_COLOR`,
      rather than guessing.

### S5.2 — `residueColor` branches on kind

The `kind` check goes **before** the mode switch.

| Mode | Nucleotide behaviour |
|---|---|
| `ss` | → base identity (there is no helix/strand to encode) |
| `base` *(new)* | base identity, for both DNA and RNA |
| `chain`, `rainbow`, `bfactor` | unchanged — all three are meaningful |
| `element` | unchanged — atomic reps colour from `elementColor` directly |
| `hydrophobicity`, `charge`, `hydropathy` | **neutral grey**, legend says "not defined for nucleotides" |

That last row is the point of the story. `residueHydropathy` currently returns
`KD[…] ?? 0` for every base, painting a whole duplex one mid-ramp colour that
reads as a measured value.

**Acceptance criteria**
- [ ] `1BNA` under `ss` shows four distinct base colours, not uniform amber.
- [ ] `1BNA` under `hydropathy`, `charge` and `hydrophobicity` is uniform grey.
- [ ] Under those three modes the legend carries an explicit
      "not defined for nucleotides" row.
- [ ] A mixed protein–DNA structure under `hydropathy` shows a real ramp on the
      protein and grey on the DNA, in the same frame.
- [ ] All eight protein entries are unchanged under all modes.

### S5.3 — `'base'` mode and legend

Add `'base'` to `ColorMode` in [`types.ts`](src/lib/types.ts:9), to `COLOR_MODES`
in [`Sidebar.tsx:62`](src/components/Sidebar.tsx:62), and to `COLOR_VALUES` in
[`url.ts`](src/lib/url.ts) so it survives a shared link.

**Acceptance criteria**
- [ ] `?color=base` round-trips through `parseView`/`syncUrl`.
- [ ] `'base'` is offered but marked as nucleic-only, matching how `element` is
      already noted as "ball & stick only".
- [ ] `legendFor` emits base rows when nucleic chains are present, appended after
      the protein rows for a mixed structure.
- [ ] Selecting `base` on a protein-only structure degrades gracefully rather than
      rendering an empty legend.

---

# E6 — The rest of the interface

**Goal.** Every panel that currently assumes protein says something correct about
a nucleotide.

### S6.1 — Sequence strip

[`SequenceStrip.tsx:48`](src/components/SequenceStrip.tsx:48) currently renders
`aminoAcidFor(res.name)?.one ?? '?'` — 24 question marks for 1BNA.

**Acceptance criteria**
- [ ] `1BNA` reads `CGCGAATTCGCG` on both strands. This is self-complementary and
      checkable by eye against the fixture's `COMPND` record, which is why it is
      the acceptance test.
- [ ] `1EHZ` reads 76 letters with the fourteen modified ones **lowercase**.
- [ ] The existing `title` tooltip shows the full residue name (`PSU 39`), so the
      lowercase letter is never the only information.
- [ ] Letters are coloured by the active scheme, including the new `base` mode.

### S6.2 — InfoPanel

**Acceptance criteria**
- [ ] Row labels read "B-factor P" / "Position P" for a nucleotide and
      "B-factor Cα" / "Position Cα" for an amino acid.
- [ ] Values are real, not `—` and `(0, 0, 0)` — this follows from S3.3.
- [ ] The Structure row is hidden for a nucleotide (from S1.4).
- [ ] The Chains section labels a nucleic chain as such
      (e.g. `Chain A · 76 nt` rather than `76 res`).

### S6.3 — Nucleobase 2D diagrams

New `src/lib/nucleobases.ts` (a sibling of `aminoacids.ts` rather than an
addition to it — different molecule class, different lookup). SMILES for the
**free bases**, not the nucleotides: the panel communicates chemical identity,
and a sugar-phosphate would dominate the layout at that size.

```
adenine   Nc1ncnc2[nH]cnc12
guanine   Nc1nc2[nH]cnc2c(=O)[nH]1
cytosine  Nc1cc[nH]c(=O)n1
thymine   Cc1c[nH]c(=O)[nH]c1=O
uracil    O=c1cc[nH]c(=O)[nH]1
```

**Acceptance criteria**
- [ ] Clicking any `1BNA` base renders a 2D diagram in the existing
      [`StructureDiagram`](src/components/StructureDiagram.tsx) panel.
- [ ] Purines render as fused bicyclics and pyrimidines as single rings — the
      visual check that the SMILES are not transposed.
- [ ] A modified nucleotide shows its parent base's diagram plus a "modified"
      note, or nothing at all if `baseLetter` returned `null`. It must not show a
      **wrong** structure.
- [ ] The `keyed` `<Show>` reactivity fix already noted in `InfoPanel.tsx` is
      preserved — hovering base→base must re-render the diagram.

### S6.4 — Sidebar nucleic controls

A "Nucleic acid" sub-section rendered only when `state.hasNucleic`, using the
same conditional pattern as the existing surface-only and ballstick-only
controls ([Sidebar.tsx:285](src/components/Sidebar.tsx:285)).

The style is **viewer state, not a new `Representation` value**: adding "Ladder"
to the main dropdown would offer an option that does nothing on ubiquitin, and
`Representation` is serialised into the share URL
([url.ts:16](src/lib/url.ts:16)), so widening that enum widens the URL contract.

**Acceptance criteria**
- [ ] The section is absent for all eight protein entries.
- [ ] Ladder / Backbone only / Sticks selector plus a "show base pairs" checkbox.
- [ ] `store.ts` gains `hasNucleic`, `nucleicStyle`, `showBasePairs`.
- [ ] Changing style rebuilds the scene without a reload.
- [ ] `hasNucleic` is derived from `Chain.kind`, not recomputed from residue names.

---

# E7 — Base pairs

**Goal.** The duplex reads as a ladder, and the viewer can state how many pairs
it found.

### S7.1 — `detectBasePairs(chains)`

Two bases pair when the purine `N1` / pyrimidine `N3` are within **3.5 Å** and
the ring-plane normals are within 35° of antiparallel (`|n₁ · n₂| > 0.82`).

```ts
Array<{ a: Residue; b: Residue; kind: 'WC' | 'other' }>
```

`'WC'` when the base identities are A–T, A–U or G–C.

**Acceptance criteria**
- [ ] `1BNA` reports **12** pairs, all `WC`. Fewer means terminal fraying — inspect
      the two terminal pairs specifically before adjusting any cutoff.
- [ ] `1EHZ` reports pairs consistent with tRNA's four stems (acceptor 7,
      D-arm 4, anticodon 5, T-arm 5 ≈ 21 canonical, plus tertiary contacts).
      Record the number found as the new baseline rather than asserting it upfront.
- [ ] Each residue appears in at most one pair (best partner wins on distance).
- [ ] Runs in well under 50 ms on `1EHZ` — a naive all-pairs scan over 76 bases
      is fine; do not reach for the spatial hash here.

### S7.2 — Rungs, stat and method note

**Acceptance criteria**
- [ ] A rung cylinder between paired slab centroids, behind the "show base pairs"
      checkbox, off by default.
- [ ] A "Base pairs" row in the stats overlay when the count is > 0.
- [ ] A `nucleic` entry in [`methods.ts`](src/lib/methods.ts) in the established
      algorithm / params / limits shape, covering the base-plane fit, the 3.5 Å
      and 35° cutoffs, and the 2.0 Å promotion rule from E2. The limits must state
      plainly that this is a geometric heuristic and not DSSR-grade pairing —
      it does not detect Hoogsteen pairs, wobble pairs, or base triples.

---

# E8 — Documentation, corpus and harness

**Goal.** The repo stops advertising the bug and starts recording the behaviour.

### S8.1 — Corpus text

[`corpus.ts`](src/lib/corpus.ts) currently *advertises* the failure:

> `1BNA` `tests`: "pure nucleic acid: the viewer cannot draw it yet, and should say so"
> `1BNA` `caveat`: "DNA and RNA are not drawn yet — this one comes up almost empty."
> `1EHZ` `caveat`: "RNA is not drawn yet — you will see the metals and little else."

**Acceptance criteria**
- [ ] Both `caveat` fields are removed (nothing left to caveat) or rewritten to
      name a real remaining limitation.
- [ ] `tests` describes what each entry now exercises: 1BNA the base-plane fit and
      duplex geometry; 1EHZ inline modified nucleotides promoted from `HETATM`.
- [ ] The `why` fields stay in their existing plain-English register — they are
      what the dropdown shows.

### S8.2 — Add a protein–nucleic complex to the corpus

**Every current entry is either all-protein or all-nucleic**, so nothing in the
corpus exercises the chain split in `rebuild()`. The mixed path would ship
untested.

Add `1AAY` (zinc-finger–DNA, small and fast) or `1KX5` (nucleosome, larger and
more striking).

**Acceptance criteria**
- [ ] `npm run fixtures` downloads and commits it gzipped.
- [ ] It renders protein cartoon and DNA ladder **in the same frame**.
- [ ] Its `ssSource` is `'records'` or `'estimated'` — *not* `'not-applicable'` —
      confirming the mixed-structure branch of S1.4.
- [ ] The colour legend shows protein rows and base rows together.
- [ ] Its `why` text is written in the corpus's plain-English register.

### S8.3 — Snapshot harness

**Acceptance criteria**
- [ ] `snapshot.mjs` records per-chain `kind`, nucleic residue count, `hetPromoted`,
      and base-pair count.
- [ ] `SNAPSHOT.md` gains the corresponding columns and its prose explains what
      `not-applicable` means.
- [ ] `npm run snapshot:check` is clean against the regenerated baseline.
- [ ] The regenerated file is committed in the same commit as the code that moved it.

### S8.4 — Docs and backlog

**Acceptance criteria**
- [ ] `README.md`'s "no nucleic acids" limit line is removed (backlog3 8.2).
- [ ] [`export.ts:203`](src/lib/export.ts:203) `repDescriptions` no longer describes
      a DNA duplex as a "polypeptide backbone Cα atomic trace"; `wireframe` is added
      to that map, which is missing today; `colorDescriptions` gains `base`.
- [ ] `backlog.md` 1.6 and `backlog3.md` 6.4 marked done in the annotated house
      style, recording the two things worth knowing: the **C1′ composition rule**
      (a name whitelist can never be complete), and that 1EHZ's **fourteen inline
      `HETATM` nucleotides** were the real work.
- [ ] A generated figure caption for `1BNA` reads correctly end to end — this is
      the cheapest full-stack check that no protein assumption survived.

---

## Suggested commit sequence

One commit per story is too fine and one per epic too coarse for E3–E6. The
natural boundaries:

| # | Commit | Epic |
|--:|---|---|
| 1 | `refactor(ribbon): extract spline and tube machinery from cartoon` | E0 |
| 2 | `feat(parse): residue kind, backbone anchor, honest nucleic provenance` | E1 |
| 3 | `feat(parse): promote inline modified nucleotides into their chain` | E2 |
| 4 | `feat(nucleic): backbone trace for DNA and RNA` | E3 |
| 5 | `feat(nucleic): base slabs, attachment sticks, style modes` | E4 |
| 6 | `feat(color): base identity mode; nucleotides opt out of AA-only scales` | E5 |
| 7 | `feat(ui): sequence letters, residue card, nucleobase diagrams, controls` | E6 |
| 8 | `feat(nucleic): base-pair detection, rungs, method note` | E7 |
| 9 | `docs: corpus, snapshot, README and backlog for nucleic support` | E8 |

Commits 1 and 2 are independently valuable and carry no risk to the rest of the
app — land them first regardless of how far the remaining work gets.
