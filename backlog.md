# Backlog

Feature ideas for The Protein Viewer, grouped by theme. Each item notes the
files it touches and roughly what it costs. Nothing here is committed work —
it's a menu.

Sizes: **S** ≈ an afternoon · **M** ≈ a day or two · **L** ≈ a week+ / needs a
design decision first.

---

## 1. Format & data coverage

The single biggest limitation today: the viewer only reads legacy PDB text, so
a large and growing slice of the PDB simply cannot be opened.

| # | Idea | Size | Notes |
|---|---|---|---|
| 1.1 | **mmCIF / PDBx parser** | L | `files.rcsb.org/download/{ID}.cif` is the only format for post-2019 depositions and anything with >62 chains or >99,999 atoms. Today `loadById` fails with a "try an older ID" message ([store.ts:123](src/store.ts:123)). A minimal mmCIF loop parser (`_atom_site`, `_struct_conf`, `_struct_sheet_range`, `_entity`) would remove the hard ceiling. Add it as a sibling of [pdb.ts](src/lib/pdb.ts) behind a shared `parseStructure(text, format)`. **✅ done (2026-08-08)** — `src/lib/cif.ts` + `parseStructure()` format detection + PDB→CIF fetch fallback in `fetchStructure()` (also accepts RCSB's 5-char IDs). Verified with 10JV (cif-only, 1 442 residues). Gotchas recorded: `label_alt_id` is `.` (not blank) for no-conformer atoms; `;`-text fields close on a line *starting* with `;`; `_struct_conf` columns are `beg_auth_*` (not `begin_*`); `_exptl.method` is a key-value, not a loop. |
| 1.2 | **Binary CIF / MMTF fast path** | M | For big assemblies, text parsing dominates load time. Optional, only worth it after 1.1. |
| 1.3 | **All MODEL records, not just the first** | M | ~~[pdb.ts:159](src/lib/pdb.ts:159) hard-skips `model > 1`, so every NMR ensemble silently shows one conformer.~~ **Correction (2026-08-18):** it did not. The `MODEL` serial was read from the wrong columns, so the guard never fired and *every* model was parsed and merged into the same residues — 1L2Y came out as 20 residues holding 11,552 atoms. Fixed under backlog3 1.9; the ensemble now really does show one conformer, which is what makes this item a feature request. Parse all models, then add a model selector + "play through models" in the sidebar. Pairs naturally with 4.4. |
| 1.4 | **Alternate-location conformers** | S | [pdb.ts:219](src/lib/pdb.ts:219) keeps only altLoc `''`/`A`. Expose a picker (A/B/C) or at least surface in the info panel that a residue has alternates. |
| 1.5 | **Biological assembly generation** | L | Apply `REMARK 350` / `_pdbx_struct_assembly_gen` matrices so a viral capsid or a homotetramer shows as the biological unit rather than the asymmetric unit. Big visual payoff for structures like 4HHB. |
| 1.6 | **Nucleic acid support** | M | **✅ done (2026-08-19)** — Nucleic chains use P/C3′ anchors, fitted base planes and ladder/stick/backbone styles. The C1′ composition rule is deliberately name-whitelisted but cannot be complete; 1EHZ’s fourteen inline `HETATM` nucleotides were the real parser work. |
| 1.7 | **Structure caching** | S | Cache fetched PDB text in IndexedDB keyed by ID so revisits and reloads are instant and offline-tolerant. [rcsb.ts](src/lib/rcsb.ts) is the single choke point. |
| 1.8 | **Fetch AlphaFold models by UniProt ID** | S | `alphafold.ebi.ac.uk/files/AF-{acc}-F1-model_v4.pdb` serves legacy PDB with pLDDT in the B-factor column — which makes item 3.1 (B-factor coloring) immediately meaningful for predicted structures. |
| 1.9 | **Insertion codes are parsed and then thrown away** | M | Both parsers key residues by `resSeq:iCode` ([pdb.ts:232](src/lib/pdb.ts:232), [cif.ts:268](src/lib/cif.ts:268)) but `Residue` has no `iCode` field ([pdb.ts:33](src/lib/pdb.ts:33)), so 100 / 100A / 100B become three residues that are indistinguishable everywhere downstream: they sort as equal ([pdb.ts:253](src/lib/pdb.ts:253)), the sequence strip gives them the same `data-num` ([SequenceStrip.tsx:87](src/components/SequenceStrip.tsx:87)), selection matching compares `chain` + `num` only ([SequenceStrip.tsx:51](src/components/SequenceStrip.tsx:51)), and `HELIX`/`SHEET` ranges match on the bare number ([pdb.ts:261](src/lib/pdb.ts:261)). Antibodies (Kabat numbering) are full of them. Carry `iCode` on `Residue` and make the residue key a first-class value. |
| 1.10 | **Crystal symmetry & unit cell** | M | `CRYST1` / `_symmetry` / `_cell` are not parsed at all — no grep hit anywhere in `src/`. Parsing the cell and space group buys a unit-cell wireframe box and, with the space-group operators, crystal-packing symmetry mates. Distinct from 1.5: that one applies the deposited *biological* assembly matrices, this one regenerates the *crystallographic* neighbours. |
| 1.11 | **Show hydrogens** | S | Hydrogens are parsed but filtered out of every render path — [protein.ts:489](src/lib/protein.ts:489) for spheres/sticks/surface and [bonds.ts:31](src/lib/bonds.ts:31) for bonding — so a neutron or NMR structure with explicit H can never display it. Same shape as the water toggle (3.7); the two belong in one "show also…" group. |

---

## 2. Selection & inspection

Today exactly one residue can be pinned, and the only way to reach it is to hit
it with the mouse in 3D.

| # | Idea | Size | Notes |
|---|---|---|---|
| 2.1 | **Sequence viewer strip** | M | A per-chain one-letter sequence ribbon under the canvas, colored by the active scheme, with the selected residue highlighted. Click a letter → select + focus that residue. `AMINO_ACIDS[…].one` already gives the one-letter codes ([aminoacids.ts:16](src/lib/aminoacids.ts:16)). Probably the highest usability-per-effort item in the whole list. **✅ done (2026-08-08)** — `SequenceStrip` under the canvas (per-chain rows, scheme-coloured, amber ring on selection, auto-scroll), wired to `viewer.selectResidue()`. |
| 2.2 | **Multi-select** | M | Shift-click to add residues, drag-rectangle to box-select. `selRes` is a single field in [protein.ts:83](src/lib/protein.ts:83) and `SelectionInfo` is a single object in [types.ts:27](src/lib/types.ts:27) — both would become sets. Prerequisite for 2.3, 2.6 and 5.2. |
| 2.3 | **Selection expressions** | L | A PyMOL-ish mini-language: `chain A and resi 10-40`, `within 5 of ligand`, `hydrophobic`. Small parser + evaluator over the residue list. Very much the "PyMOL-style" promise in the README. |
| 2.4 | **Occlusion-correct picking** | S | The pick mesh sets `depthTest = false` ([protein.ts:446](src/lib/protein.ts:446)), so clicking selects residues buried behind the surface you're actually looking at. Enabling depth test against the rendered geometry (or picking off a GPU id-buffer) makes clicks land where the user aims. Quality bug dressed as a feature. |
| 2.5 | **Per-residue pick spheres** | S | Every residue uses a fixed 2.1 Å pick radius ([protein.ts:455](src/lib/protein.ts:455)), so tryptophan is as hard to hit as glycine and neighbours overlap. Size the sphere from the residue's actual atom extent. **✅ done (2026-08-08)** — `residuePickRadius()` uses farthest atom + 0.5 Å pad, clamped [2.0, 5.0]. |
| 2.6 | **Show side chains for the selection** | M | Classic workflow: cartoon everywhere, sticks on the residues you care about. Needs 2.2 plus a per-selection sub-representation in `rebuild()`. |
| 2.7 | **Ligand & hetero-group list** | S | Het atoms are parsed and rendered ([protein.ts:395](src/lib/protein.ts:395)) but never listed. Group `hetAtoms` by `resName`+`resSeq`, list them in the info panel, click to focus. Show binding-site residues (everything within ~4.5 Å). |
| 2.8 | **Richer residue card** | S | The card shows name/chain/SS/B-factor/xyz ([InfoPanel.tsx:29](src/components/InfoPanel.tsx:29)). Add: one-letter code, hydrophobicity class, charge, φ/ψ angles, neighbours in space. The 2D structure diagram is already the nicest thing on the panel — lean into that side. |
| 2.9 | **Hover shouldn't destroy the pinned selection** | S | The card renders `state.hover ?? state.selection` ([InfoPanel.tsx:20](src/components/InfoPanel.tsx:20)), so the moment the pointer crosses any other residue the thing you deliberately pinned disappears — you cannot pin a residue and then look at it. Keep the pinned card as the panel's subject and show hover as a secondary line (or a second, dimmer card). One-line fix, disproportionate payoff. |

---

## 3. Representation & color

| # | Idea | Size | Notes |
|---|---|---|---|
| 3.1 | **B-factor / pLDDT coloring** | S | The data is already parsed (`Atom.bFactor`) and already displayed per-residue. A blue→red ramp over the per-structure min/max is ~20 lines in [colors.ts](src/lib/colors.ts) plus a legend row. With 1.8 this doubles as AlphaFold confidence coloring. **✅ done (2026-08-08)** — `bfactorColor()` blue→red ramp, per-structure min/max computed on load. |
| 3.2 | **Hydrophobicity / residue-type coloring** | S | Kyte-Doolittle ramp, or a discrete polar/nonpolar/acidic/basic palette. Same shape as 3.1. **✅ done (2026-08-08)** — discrete residue-class palette (hydrophobic/polar/acidic/basic/special) via `residueType()`. |
| 3.3 | **Custom per-selection color** | M | "Color this selection amber." Needs 2.2 and a color-override map consulted by `resColor()` ([protein.ts:352](src/lib/protein.ts:352)). |
| 3.4 | **Molecular surface representation** | L | SES/SAS via marching cubes over a Gaussian density grid. The most-requested representation the viewer doesn't have, and the most expensive to build well — needs a web worker (see 6.2). **✅ done (2026-08-09)** — `src/lib/surface.ts`: Gaussian field ρ = Σ exp(−s·((d/R)² − 1)) at ρ = 1, per-atom vdW radius + 0.5 Å probe, marched with THREE.MarchingCubes; geometry cached per structure so a colour-scheme change only rewrites vertex colours. Vertices carry `color` + `residueId`, so the existing hover/selection white-out works unchanged. Measured: 1UBQ 33 k tris / 0.60 Å / 69 ms, 4HHB 154 k tris / 0.63 Å / 263 ms, 1B7T 44 k tris / 1.67 Å / 87 ms. **The two gotchas that make it look clipped and offset, both about THREE.MarchingCubes:** (a) it emits vertices in a cube spanning **[−1, 1]** — index i comes back as f = 2i/S − 1, so the inverse is (f+1)·S/2, and reading it as [0, 1] leaves the mesh at 2× size a whole grid away; (b) `update()` only visits cells 1 … S−3, so the grid must be padded past the point where the field has decayed, and `maxPolyCount` must clear the real triangle count (4HHB needs side²·9.4) or the mesh truncates mid-triangle. Grid is capped at side 128 — MarchingCubes allocates three side³ buffers, so that is already ~60 MB transient, and it is why a 170 Å structure like 1B7T drops to a 1.67 Å grid. |
| 3.5 | **Licorice / sticks-only, and tube** | S | Cheap wins: `buildAtomSpheres(0.15)` + fatter bonds gives licorice; the cartoon builder already produces a tube when `helixCoil`/`flattenStrands` are off ([protein.ts:315](src/lib/protein.ts:315)). Mostly a matter of exposing presets. **✅ done (2026-08-08)** — Tube shipped; Licorice was built then removed at the user's request. |
| 3.6 | **Per-chain representation & visibility** | M | Toggle chains on/off, and give each chain its own representation (cartoon protein + spheres ligand). The chain rows in the info panel are the natural home for the checkboxes. |
| 3.7 | **Water toggle** | S | Waters are unconditionally dropped ([protein.ts:112](src/lib/protein.ts:112)). A "show waters" switch is trivial and occasionally essential. |
| 3.8 | **Disulfide bonds & hydrogen bonds** | M | Bonding is a flat 2.0 Å distance cutoff ([bonds.ts:25](src/lib/bonds.ts:25)) — element-aware covalent radii would fix both missed S–S bridges and spurious close contacts. Then draw disulfides as highlighted sticks and backbone H-bonds as dashed lines. |
| 3.9 | **Real DSSP secondary structure** | M | `assignSSByGeometry` is a kappa-angle heuristic used whenever `HELIX`/`SHEET` are absent ([pdb.ts:97](src/lib/pdb.ts:97)) — and it never assigns coil in the interior, so NMR structures look wrong. A proper backbone H-bond DSSP pass is a well-specified, self-contained algorithm. **Now measured (2026-08-19, backlog3 2.2):** the fallback agrees with a reference assignment on **61.3%** of 12,229 residues, and the "never assigns coil in the interior" suspicion is an understatement — it emitted coil **once** in the whole corpus, calling 4,377 reference-coil residues helix or strand. See [fixtures/SS-AGREEMENT.md](fixtures/SS-AGREEMENT.md); a real DSSP pass has to beat those numbers. Also lets the viewer override bad/missing records everywhere. |
| 3.10 | **Element legend overflow** | S | Element mode caps the legend at 8 rows and silently drops the rest ([colors.ts:159](src/lib/colors.ts:159)). Sort by abundance and add an "+N more" affordance. |
| 3.11 | **The ligand legend row is a lie** | S | Under the SS scheme the legend shows a `HET_COLOR` amber swatch labelled "Ligand / hetero" ([colors.ts:186](src/lib/colors.ts:186)) — but `HET_COLOR` is referenced nowhere else in `src/`, because the het overlay colors its atoms by element ([protein.ts:599](src/lib/protein.ts:599)). Nothing in the scene is ever that color. Either color het atoms by `HET_COLOR` under non-element schemes, or replace the row with the elements actually on screen. |
| 3.12 | **Ligands ignore the chosen representation** | S | `buildHetOverlay()` is unconditionally appended to every rebuild ([protein.ts:453](src/lib/protein.ts:453)) as ball-and-stick, whatever the polymer is drawn as. In Surface mode the ligand is *also* inside the marched envelope ([protein.ts:526](src/lib/protein.ts:526)), so it's drawn twice; in Spheres mode it's the only thing that isn't a sphere. Give het its own representation setting — the ligand list (2.7) is the natural home for the control. |
| 3.13 | **Per-chain rainbow** | S | `rainbow` ramps over the global residue index ([colors.ts:165](src/lib/colors.ts:165)), so in a multi-chain structure each chain gets a *slice* of the spectrum rather than its own N→C sweep — 4HHB's four globins come out as four flat-ish bands. Pass a per-chain index/count in `ColorCtx` and offer both (PyMOL's `spectrum` vs `util.rainbow` distinction). |
| 3.14 | **Background & depth-cue controls** | S | The background is read once from `--dc-bg` at init and the fog is locked to it ([protein.ts:262](src/lib/protein.ts:262)), with density derived from the structure radius and never adjustable afterwards ([protein.ts:380](src/lib/protein.ts:380)). A light-background option is table stakes for figure-making (pairs with 5.2), and a fog slider is the cheapest depth cue there is. |
| 3.15 | **Ambient occlusion** | M | The composer runs with `bloomEnabled` and nothing else by default ([protein.ts:330](src/lib/protein.ts:330)). SSAO is the single biggest readability win for the surface representation — pockets and grooves currently flatten out under the Lambert shading. `postprocessing` already ships an SSAO/N8AO-style pass, so this is mostly wiring plus a quality/perf toggle. **⚠️ attempted twice and backed out (2026-08-19)** — "mostly wiring" is wrong. `SSAOEffect` was wired correctly both times (RenderPass → NormalPass → EffectPass, normal and depth buffers bound, camera settings copied) and produced no visible occlusion at any setting. Measured properly on the second attempt: with the control flipped on and off on a 4HHB surface in figure mode, the rendered image differed by **at most 2/255, with zero pixels changing by more than 2**. Two traps for whoever retries: (a) `radius` is a fraction of the render resolution, documented range [1e-6, 1] — both attempts passed world-scale values (12.0, 0.22) that silently mean a ~100px sampling radius; (b) the occlusion cutoffs are normalised depth between the camera's near and far planes, and this viewer derives `far` from the structure radius, so the library defaults work out to well under an ångström and reject every sample. Fixing both still produced nothing. Use N8AO as a separate dependency rather than debugging this further, and gate it on a screenshot diff — the effect's own `renderTarget` is not the live buffer and reports identical numbers whatever you change. Figure mode gets its depth cue from a sky/ground light rig instead. |

---

## 4. Camera, navigation & scene

| # | Idea | Size | Notes |
|---|---|---|---|
| 4.1 | **Reset view / focus selection** | S | `frameCamera()` exists and is already gated behind a `framed` flag ([protein.ts:261](src/lib/protein.ts:261)) — expose it as a button, plus a "zoom to selection" variant that frames the picked residue. Add a keyboard shortcut. |
| 4.2 | **Clipping plane / slab** | M | Slice into the structure to see a buried active site. A near-plane slider on the camera is the cheap version; a proper slab needs clipping planes on the materials. |
| 4.3 | **Turntable spin** | S | Auto-rotate toggle. `controls.autoRotate` is one line, and it makes the viewer demo itself. |
| 4.4 | **Animation & recording** | L | Spin/model-cycling into a GIF or WebM. Nice given the post-fx stack, but it's a whole feature. Depends on 1.3 for model cycling. |
| 4.5 | **Orthographic camera toggle** | S | Standard in molecular viewers for figure-making. |
| 4.6 | **WebGL context-loss recovery** | S | No `webglcontextlost` handler today; a lost context leaves a blank canvas with no explanation. Catch it and rebuild, or at minimum show a "reload the view" message. |
| 4.7 | **Make the axis gizmo clickable** | S | `drawAxesGizmo()` already projects and labels the world axes every frame ([protein.ts:889](src/lib/protein.ts:889)), but it's a 2D canvas that ignores input. Hit-testing the three arrows and animating the camera onto ±X/±Y/±Z gives the standard "snap to a canonical view" affordance for free, and reuses the framing math from 4.1. |

---

## 5. Sharing & output

| # | Idea | Size | Notes |
|---|---|---|---|
| 5.1 | **URL state** | S | `?pdb=4HHB&rep=cartoon&color=ss&sel=A:63` — makes every view shareable and every bug report reproducible. The store is a single object ([store.ts:43](src/store.ts:43)), so serializing it is straightforward. Also lets the default structure stop being hard-coded in [App.tsx:13](src/App.tsx:13). **✅ done (2026-08-10)** — `src/lib/url.ts` (`parseUrlView` / `viewParams` / `findResidue`), a store `syncUrl()` (live `history.replaceState`, never on hover, so no history spam) and `initFromUrl()` boot in App. Params: `pdb` (RCSB loads only — a local-file view isn't reproducible from a URL, so it isn't written), `rep`, `color`, `sel=CHAIN:NUM`. Unknown `rep`/`color` values are ignored so stale links can't flip settings; `?` is the single-chain placeholder; hand-typed raw `sel=A:40` works. Programmatic selections now also light up in 3D, not just the panels (Canvas effect guarded by `lastSelKey` against the viewer↔store round-trip). Sidebar gained a "Copy shareable link" button. |
| 5.2 | **High-res PNG export** | S | Render at 2–4× into an offscreen target and download. The post-fx look is genuinely distinctive — people will want to keep the image. |
| 5.3 | **Example structure gallery** | S | Six to eight curated cards (hemoglobin, ubiquitin, GFP, a ribosome subunit, an antibody, a membrane channel) with a thumbnail and one line of "why this one is interesting". Turns a blank input box into an invitation. Note the sidebar placeholder says `1UBQ` while the app boots `4HHB` ([Sidebar.tsx:48](src/components/Sidebar.tsx:48), [App.tsx:13](src/App.tsx:13)) — a gallery makes that inconsistency moot. |
| 5.4 | **Search RCSB by name** | M | Most people know "hemoglobin", not "4HHB". RCSB's search API returns IDs for a text query; show the top hits with title and resolution. **✅ done (2026-08-08)** — `searchRcsb()` (full-text terminal query → IDs → per-entry metadata) + a Search section in the sidebar. |
| 5.5 | **Session save/load** | M | Export the full view state (structure, selections, colors, camera) as JSON. Superset of 5.1. |
| 5.6 | **Export the geometry, not just a picture** | M | Two different asks, one code path. (a) Download the *shown* coordinates as PDB text — the parsed model already excludes waters, alt-conformers and models >1, which is exactly the subset people want to hand to another tool. (b) Export the built meshes via three's `GLTFExporter` / `STLExporter`: the cached surface mesh ([protein.ts:525](src/lib/protein.ts:525)) is already a plain indexed `BufferGeometry` with per-vertex colours, so a 3D-printable ribbon or surface is close to free once the button exists. |

---

## 6. Performance & robustness

| # | Idea | Size | Notes |
|---|---|---|---|
| 6.1 | **Don't rebuild geometry on color change** | M | `setColorMode` triggers a full `rebuild()` ([protein.ts:129](src/lib/protein.ts:129)) — every ribbon mesh is regenerated just to repaint vertices. The color attributes and their base-color snapshots are already tracked for the hover highlight ([protein.ts:524](src/lib/protein.ts:524)); reuse that machinery to repaint in place. Bonds are already cached this way, so the pattern exists. |
| 6.2 | **Parse & build in a web worker** | M | Parsing and cartoon-mesh construction are synchronous on the main thread, so a large structure freezes the UI with no progress indication (the "Loading…" overlay can't even paint). Move parse + geometry build off-thread and transfer the typed arrays. Prerequisite for 3.4 and for anything ribosome-sized. |
| 6.3 | **Level of detail for big structures** | M | Sphere geometry is 18×14 segments per atom ([protein.ts:410](src/lib/protein.ts:410)) and cartoon samples 8 per residue — fine for hemoglobin, not for 100k atoms. Scale tessellation with atom count, and consider impostor spheres. |
| 6.4 | **Incremental hover recolor** | S | `applySurfaceWhite()` walks every vertex of every mesh on each hover change ([protein.ts:558](src/lib/protein.ts:558)). Keep a residue→vertex-range index and touch only the two affected ranges. |
| 6.5 | **Fetch timeout & retry** | S | [rcsb.ts](src/lib/rcsb.ts) has no timeout — a hanging request leaves the UI stuck on "Fetching…" forever. Add `AbortSignal.timeout`, and cancel an in-flight load when a new one starts. |
| 6.6 | **Every mmCIF-only entry pays for a guaranteed 404** | S | `fetchStructure` always tries `.pdb` first and only falls back to `.cif` ([rcsb.ts:21](src/lib/rcsb.ts:21)), so exactly the modern entries that 1.1 was built for eat a full failed round-trip before anything starts. A 5-character ID can go straight to `.cif`; for 4-character IDs, race both requests and take the first that answers with atoms. |
| 6.7 | **Fetch the gzipped file** | S | `files.rcsb.org` serves `.cif.gz` / `.pdb.gz`, and mmCIF is verbose — a large entry is several MB of text over the wire for no reason. `DecompressionStream('gzip')` is available in every browser this app already requires, so this is a few lines in [rcsb.ts](src/lib/rcsb.ts) for a ~5× smaller download. Compounds with 1.7 (caching) — cache the decompressed text once. |
| 6.8 | **Cache the het overlay and the polymer-atom list** | S | Polymer bonds are cached per structure ([protein.ts:508](src/lib/protein.ts:508)) but the het overlay re-runs `computeBonds` on every single rebuild ([protein.ts:600](src/lib/protein.ts:600)) — including every colour-scheme change — and `polymerAtoms()` re-walks and re-allocates the whole atom array 3–4× per rebuild ([protein.ts:487](src/lib/protein.ts:487), called from the sphere, bond, surface and hover-target paths). Both are the same fix as 6.1: derive once per structure, reuse. |
| 6.10 | **Base-pair detection was quadratic** | S | **✅ done (2026-08-19)** — `detectBasePairs` compared every nucleotide with every other *and* re-fitted the partner's base plane inside the inner loop, so the work grew as n² in plane fits. No fixture could show it (the corpus tops out at 76 nucleotides) and it ran unconditionally on load from two places — the header's stat ([store.ts:203](src/store.ts:203)) and the viewer. Measured by replicating 1EHZ: 608 nt 278 ms, 1,216 nt 1,088 ms, 2,432 nt 4,787 ms — a clean 4× per doubling, extrapolating to **~18 s for a 4,700-nucleotide ribosome, before a single triangle was built**. Now one plane fit per residue up front plus the same uniform-grid hash `computeBonds` uses: **4,864 nt in 22 ms**, and the output is byte-identical on 1BNA, 1EHZ and 1AAY (ties broken by residue order so the grid's traversal cannot change the result). `basePairsFor(protein)` memoises per structure so the stat and the rungs share one detection, and the viewer only asks when rungs are actually drawn. The cost is now a column in [SNAPSHOT.md](fixtures/SNAPSHOT.md). |
| 6.11 | **Picking raycast every instance of an invisible mesh** | S | **✅ done (2026-08-19)** — hover picking raycast an `InstancedMesh` of one 8×6 sphere per residue with `frustumCulled = false`, i.e. ~1M triangle intersections per pick on 1AON, up to fifteen times a second. Nothing ever drew that mesh — `colorWrite` was off, and the SVG export had to explicitly hide it — so it existed only to be intersected. Replaced with an analytic ray-sphere scan over the `pickCenter`/`pickRadius` arrays that were already being built: **0.573 ms → 0.034 ms per pick (17×)**, no allocation, and one less scene child for the SVG exporter to project. Checked against the old raycast over 441 sample rays: identical on 109 of 118 hits, 3 hits the faceted mesh missed, 0 misses it caught, and all 6 disagreements are cases where the new pick's sphere is genuinely nearer (the old low-poly sphere is inscribed, so it fell short at grazing angles). |
| 6.9 | **Density fetch races the structure it belongs to** | S | `loadById` fires `void loadDensity(clean)` without awaiting or cancelling it ([store.ts:156](src/store.ts:156)), and `loadDensity` writes `densityMaps` unconditionally when it resolves ([store.ts:242](src/store.ts:242)). Load A then quickly load B and A's map lands on B — contoured in B's coordinate frame, which will look like a bug in 2.1 rather than in the store. Guard the write with the request's ID (or an abort token), same as 6.5 wants for structures. |

---

## 7. Project health

Not features, but the things that make the features above cheap to build.

| # | Idea | Size | Notes |
|---|---|---|---|
| 7.1 | **Unit tests** | M | There is no test runner at all. The pure functions are unusually testable and unusually easy to get subtly wrong: `parsePdb` column offsets, `computeBonds` spatial hashing (it must match the naive O(n²) result exactly), `rChainDirection` graph walking, `assignSSByGeometry`. Vitest + a couple of small fixture PDBs. |
| 7.2 | **Wire the smoke tests into npm scripts** | S | [scripts/verify.mjs](scripts/verify.mjs) and [scripts/pick-test.mjs](scripts/pick-test.mjs) are only documented in prose, aren't in `package.json`, and hard-code a macOS Chrome path plus port 5199. Add `npm run verify`, make the browser path configurable, and let the script own the dev server. |
| 7.3 | **Pick one package manager** | S | Both `package-lock.json` and `pnpm-lock.yaml` are checked in and can drift. Delete one. |
| 7.4 | **Lint + format** | S | No ESLint or Prettier config. With four contributors' worth of inline styles in the components, a formatter would pay for itself. |
| 7.5 | **Port `postfx.js` to TypeScript** | M | 822 lines of untyped JS shimmed by a 27-line hand-written `.d.ts` ([postfx.d.ts](src/lib/postfx.d.ts)) — the effect names are stringly-typed on both sides ([protein.ts:636](src/lib/protein.ts:636)), so a typo fails silently. |
| 7.6 | **Extract inline styles** | M | Every component is styled with inline `style=` strings; the design tokens in [index.css](src/index.css) are barely used. Moving to token-driven classes would make items 8.1 and 8.2 tractable. |
| 7.7 | **Error boundary** | S | A parse or render throw currently blanks the app. A boundary around the canvas that shows the error and offers "load a different structure" is cheap insurance. |
| 7.8 | **The project isn't under version control** | S | `git rev-parse` says "not a git repository". Every item in both backlogs assumes a diff to review and a state to revert to; right now there is neither, and the only history of the mmCIF/surface/density work is the prose in these tables. `git init` + a first commit is ten minutes and unblocks everything in this section (7.3's lock-file question in particular is unanswerable without history). Also add `.wrangler/` to [.gitignore](.gitignore) — `dist` is listed, that isn't. |
| 7.9 | **README has drifted** | S | [README.md](README.md) lists four representations and four colour schemes; the app ships seven and six ([Sidebar.tsx:21](src/components/Sidebar.tsx:21)). Unmentioned entirely: the sequence strip, RCSB name search, density overlay, scale bar and axis gizmo. The Layout tree omits `parse.ts`, `cif.ts`, `surface.ts`, `map.ts`, `density.ts`, `aminoacids.ts`, `SequenceStrip.tsx` and `StructureDiagram.tsx` — over a third of `src/`. It also still says the default is 1B7T *myosin*, which is right, but the sidebar placeholder says 1UBQ (see 5.3). |
| 7.10 | **Derived structure stats are computed in two places** | S | The B-factor min/max loop exists identically in the store ([store.ts:114](src/store.ts:114)) and in the viewer ([protein.ts:137](src/lib/protein.ts:137)), and residue/atom counts are recomputed again in [SequenceStrip.tsx:33](src/components/SequenceStrip.tsx:33). One `deriveStats(protein)` next to the parsers, called once on load, removes three chances for the sequence strip's colours to disagree with the 3D view's. |

---

## 8. UI & accessibility

| # | Idea | Size | Notes |
|---|---|---|---|
| 8.1 | **Responsive layout** | M | The two side panels are fixed at 316 px and 268 px with `height:100vh` ([App.tsx:18](src/App.tsx:18)) — below ~900 px wide the canvas is unusable. Collapsible panels, or a tabbed layout on narrow screens. |
| 8.2 | **Keyboard navigation** | M | Everything except the post-fx hotkeys is mouse-only. Arrow keys to step along the sequence, `Esc` to clear the selection, `f` to focus. Also: the option buttons need focus styles and ARIA state. |
| 8.3 | **Hotkey help overlay** | S | The post-fx keys are listed in the sidebar ([Sidebar.tsx:135](src/components/Sidebar.tsx:135)) but nothing else is discoverable. A `?` overlay listing every shortcut. |
| 8.4 | **Loading progress** | S | The overlay is a static "Loading…" ([Canvas.tsx:94](src/components/Canvas.tsx:94)). Report fetch bytes, then parse and build phases — especially once 6.2 lands and the stages are actually observable. |
| 8.5 | **Better empty state** | S | On a failed load the canvas is just black with a red status line. Show the file-drop target and the example gallery (5.3) instead. |
| 8.6 | **The default colour scheme is red/green** | S | Secondary structure — the scheme the app boots into — paints helices `#ff0000` and strands `#00ff41` ([colors.ts:13](src/lib/colors.ts:13)), the exact pair that deuteranopes and protanopes cannot separate, at maximum saturation. Roughly 1 in 12 men sees the app's primary distinction as one colour. Offer a colourblind-safe SS palette (blue/orange/grey reads correctly under all three common types) and make it a global preference, since 3.2's class palette has a milder version of the same problem. |
| 8.7 | **Respect `prefers-reduced-motion`** | S | Loading a structure fires a glitch effect unprompted ([protein.ts:154](src/lib/protein.ts:154)), and the hue cycle and databend/scanline passes animate the whole viewport continuously. Nothing consults `prefers-reduced-motion`, and there's no way to turn the post-fx stack off wholesale — bloom is documented as permanent ([Sidebar.tsx:253](src/components/Sidebar.tsx:253)). Gate the automatic glitch on the media query and add an "effects off" switch. |
| 8.8 | **Sequence-strip ruler and gaps** | S | The strip is an undifferentiated run of letters whose only position cue is a hover tooltip ([SequenceStrip.tsx:84](src/components/SequenceStrip.tsx:84)) — finding residue 340 means counting. Add a tick + number every 10 residues, and render unresolved stretches as a visible gap rather than closing over them (the cartoon builder already splits segments on exactly that condition, [cartoon.ts:117](src/lib/cartoon.ts:117)). Overlaps backlog2 2.3, which wants the same breaks marked in 3D. |
| 8.9 | **Virtualize the sequence strip** | M | One `<button>` per residue with inline styles ([SequenceStrip.tsx:86](src/components/SequenceStrip.tsx:86)) is fine for ubiquitin and fatal for anything ribosome-sized — a 30k-residue entry builds 30k DOM nodes on load and rebuilds their style strings on every colour-scheme change. Render only the visible window. Effectively a prerequisite for 6.3 to matter, since the strip would freeze the UI even after the 3D side is fast. **✅ done (2026-08-19)** — both axes are windowed: chain rows against the strip's own scroll, and each row's letters against its horizontal scroll. 1AON renders **235** buttons instead of 8,015, and the count stays flat as structures grow. The other half was not the node count at all: the row memo read `state.hover`, so every hover rebuilt all 8,015 `Letter` objects for `<For>` to reconcile, and moving the read onto each letter merely traded that for 235 style rewrites per hover. Hover and selection are now two absolutely-positioned boxes over the row, so a hover mutates one element. Measured on 1AON: **0 strip mutations** per hover change, and the store→DOM cost of a hover fell from **6.96 ms to 0.03 ms** when the hovered residue is the same amino acid as the last (see 8.10 for the rest). |
| 8.10 | **The amino-acid diagram redraws on every hover** | S | With the strip windowed (8.9), the whole remaining cost of a hover is [StructureDiagram.tsx](src/components/StructureDiagram.tsx) rebuilding its SVG whenever the hovered residue's *type* changes: 3.86 ms per hover on 1AON against 0.03 ms when the type is unchanged, at up to fifteen hovers a second. The diagram depends only on the residue name — there are twenty of them. Cache the built SVG per amino acid, or skip the rebuild when the name has not changed. |

---

## Suggested first slice

The original slice is largely spent: **1.1** (mmCIF), **2.1** (sequence viewer),
**3.1** / **3.2** (B-factor and residue-type coloring), **3.4** (surface),
**3.5** (tube), **2.5** (pick spheres), **5.4** (search) and **5.1** (URL state)
have all shipped. What's left of it — **4.1 reset/focus view**, and **7.1 unit
tests** for `parsePdb` / `computeBonds` — is still the right next work, since a
second parser now exists with no spec to hold it to.

For the round after that, the cheapest visible improvement is a cluster of
one-line-to-one-afternoon corrections rather than any new feature:

1. **2.9 hover vs. pinned selection** — you currently cannot pin a residue and
   then look at it. Fix it before building anything else on selection.
2. **8.6 colourblind-safe SS palette** + **3.11 the ligand legend row** — the
   default view mis-communicates to a fixed fraction of users, and the legend
   describes a colour that is not in the scene.
3. **6.6 / 6.7 fetch path** — skip the guaranteed 404 and gzip the download; the
   two together are the whole perceived load time for modern entries.
4. **7.8 `git init`** — every other item on this page assumes a diff to review.

And if the goal is a new capability rather than repair: **1.5 biological
assembly** has the largest visual payoff per unit of work now that the surface
and mmCIF paths both exist.
