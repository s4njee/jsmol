# Backlog 3 — the credibility bar

`backlog.md` is about capability (what the viewer can open and draw) and
`backlog2.md` is about analysis (what it can measure). This one is about a
third axis neither covers: **would a structural biologist, a crystallographer
or a computational chemist trust this thing, and would they open it twice.**

The viewer is already better-looking than most of the field. That is not the
gap. The gap is that almost everything a professional uses to decide whether a
tool is serious — stated units, stated methods, agreement with a reference
implementation, a figure that survives a reviewer, a view someone else can
reproduce — is currently either absent or lives only in a source comment.

Graduate researchers sit at the same credibility bar but have an additional
need: the tool should help them turn exploration into a traceable piece of
work. It should make a sound workflow easier to learn without hiding the
assumptions an expert needs to inspect. Section 9 covers that shared
professional-and-training layer.

Two working rules for everything below:

- **A number on screen is a claim.** If the viewer prints `300 K` it is
  claiming kelvin. If it prints an Å it is claiming ångström. Every printed
  quantity needs either a real unit or an explicit "arbitrary units" label.
- **Honest in a comment is not honest.** `forcefield.ts` opens with "It is NOT
  molecular dynamics" ([forcefield.ts:5](src/lib/solvation/forcefield.ts:5))
  and the button says "Simulate solvent"
  ([Sidebar.tsx](src/components/Sidebar.tsx)). The user never reads the
  first one.

As in backlog2, entries here are not repeated from the other two files. Where a
professional framing changes the *priority* of an existing item rather than
adding a new one, it's cross-referenced (e.g. "→ backlog 1.5"), not restated.

Sizes: **S** ≈ an afternoon · **M** ≈ a day or two · **L** ≈ a week+ / needs a
design decision first.

---

## 1. Say what the numbers mean

This is the section that decides whether the viewer is a demo or an instrument,
and it is almost entirely cheap.

| # | Idea | Size | Notes |
|---|---|---|---|
| 1.1 | **The solvation panel reads as molecular dynamics, and isn't** | S | The button says "Simulate solvent" ([Sidebar.tsx](src/components/Sidebar.tsx)), the slider says "Temperature … K" over a 20–1200 K range ([Sidebar.tsx](src/components/Sidebar.tsx)), and the readout says "first shell / bulk" ([Sidebar.tsx](src/components/Sidebar.tsx)) — the exact vocabulary of an explicit-solvent MD run. What actually runs is a Langevin-thermostatted rigid-body model with a hand-tuned attractive well, and the code says so plainly ([forcefield.ts:1-18](src/lib/solvation/forcefield.ts:1)). A professional who takes the panel at face value and then reads the source will stop trusting the *whole app*, not just this panel. Fix: rename to something structural ("Hydration shell model"), put a persistent one-line "structural model, not MD — [methods]" note in the panel, and make the methods link open 1.5. This single item is the highest-risk thing in the repo. **✅ done (2026-08-18)** — The section is now "Hydration shell", the button reads "Model hydration shell", and a non-dismissible `.model-flag` above it states "structural model of water ordering — not molecular dynamics … read shape and persistence off it, never energies, rates or residence times". Crystallographic waters were split into their own section so observed coordinates no longer sit under the model's caveat and inherit a warning that does not apply to them. Methods link opens 1.5. |
| 1.2 | **Units audit** | S | `rmsV` is printed as `Å/s` ([Sidebar.tsx](src/components/Sidebar.tsx)) — real water is ~10¹³ Å/s, so this is scene units wearing a physical label. Same for the Langevin friction `GAMMA = 6.0 // 1/s` ([water.ts:17](src/lib/solvation/water.ts:17)), the target speed `v0at300 = 15.0 … Å/s` ([forcefield.ts:130](src/lib/solvation/forcefield.ts:130)), the well depths declared "in acceleration units (Å/s²)" ([forcefield.ts:104](src/lib/solvation/forcefield.ts:104)), and `WATER_DENSITY = 0.087 // → mass ≈ 1` ([water.ts:18](src/lib/solvation/water.ts:18)), which is a solver convenience, not g/cm³. Sweep every user-visible quantity; either convert to real units with a stated scale factor, or label them `a.u.` and stop implying kelvin. **✅ done (2026-08-18)** — The fake `Å/s` is gone: `rmsV` is reported as `speed 1.28 × v₀(300 K)`, a ratio to the reference it is actually meaningful against, and `v0Ref` was added to `FieldReport` / `SolvationReadout` to carry the denominator. Temperature is labelled "Temperature (nominal)". Source comments that created the confusion were corrected too — well depths and `GAMMA` now say "solver units" / "per solver second", and `WATER_DENSITY` says "a solver convenience, not g/cm³". Elsewhere: the residue card gained `Å²` on B-factor and `Å` on position, and both are now labelled `Cα` because that is the atom they come from; a `LEGEND_UNITS` line under the legend states what each colour scheme encodes and in what units (B-factor Å², hydropathy dimensionless, charge in e, rainbow a residue index). |
| 1.3 | **The radial distribution function is computed and then thrown away** | S | The worker builds a properly normalised g(r) — bin, then divide by `grSamples · nPolar · 4π · dr · density · r²` ([forcefield.ts:587](src/lib/solvation/forcefield.ts:587)) — ships it in `FieldReport.gr` ([forcefield.ts:71](src/lib/solvation/forcefield.ts:71)), and `sim.ts` never forwards it: `SolvationReadout` has no `gr` field ([types.ts:71](src/lib/types.ts:71)) and the two `onReadout` calls drop it ([sim.ts:289](src/lib/solvation/sim.ts:289), [sim.ts:344](src/lib/solvation/sim.ts:344)). g(r) is the one plot that would let a reader judge the solvation model for themselves — first peak position and height against ~2.8 Å — and it is already sitting there, finished, behind a struct field. Plot it live under the sliders. Biggest credibility-per-line item in the file. **✅ done (2026-08-18)** — Plotted live under the sliders (`src/components/Rdf.tsx`): inline SVG, a bulk-water reference line, a first-peak marker, and a caption in plain English ("water is 3.4× as crowded as normal at 2.9 Å out"). `sim.ts` now forwards `gr` / `grMax` / `grPeak` / `grPeakR` / `grSamples`, copied out of the transferred buffer into a plain array since it lands in a Solid store. **Three things it immediately exposed, none of which were visible before:** (a) the curve needs tens of seconds to settle — read early it reports 14× on one structure and 0.3× on another, both noise — so the sample count now travels with the plot and a thin run is drawn dimmed and labelled; (b) the histogram accumulated across temperature changes, so a curve could be a blend of every temperature the slider had visited — `tune()` now clears it when the temperature actually changes; (c) **the real finding** — settled, 1UBQ gives a first peak of 3.4× bulk at 2.94 Å, which is a defensible hydration shell, while 1B7T gives 17–22× at the same distance with a second shell of *8 waters against 821 in contact*. That is not a bad model, it is an under-solvated box: 1200 waters cannot solvate a 170 Å structure, so nearly every water is stuck against the surface and there is no bulk phase left for g(r) to be normalised against. The panel now detects that (second shell < 15% of first) and says so in red instead of quoting a meaningless peak. The water-count slider having no relationship to solute size is a real gap — it belongs to section 2. |
| 1.4 | **`order` is reported and never shown** | S | The same pipeline computes a shell orientation order parameter and smooths it ([forcefield.ts:521](src/lib/solvation/forcefield.ts:521)); it *does* reach `SolvationReadout.order` ([types.ts:83](src/lib/types.ts:83)) and then no component reads it. Either display it with a definition (what's the reference axis, what does 0 vs 1 mean) or delete it — a field carried through three layers and dropped at the UI is a maintenance liability either way. **✅ done (2026-08-18)** — Displayed, with the definition attached: `dipole order 0.31 ⟨cos θ⟩ over 537 first-shell waters`, and a line under it saying θ is the angle between a water's dipole and the direction its neighbouring polar atoms prefer (1 aligned, 0 random). `orderN` is forwarded too and gates the row, so it never shows a number computed from nothing. |
| 1.5 | **A "how this was computed" note per derived feature** | M | Every non-trivial thing the viewer draws is a choice: surface is a Gaussian field at ρ = 1 with a 0.5 Å probe on a grid capped at side 128 ([surface.ts](src/lib/surface.ts)), density is a σ-scaled contour ([density.ts](src/lib/density.ts)), SS may be file records *or* a kappa heuristic ([pdb.ts:120](src/lib/pdb.ts:120)), bonds are a flat 2.0 Å cutoff ([bonds.ts:25](src/lib/bonds.ts:25)). All of this is documented in comments and in `backlog.md`'s tables — i.e. everywhere except the app. One small "ⓘ" per control opening a short methods popover (algorithm, parameters actually used, the known failure mode) turns the whole viewer from assertive to inspectable. **✅ done (2026-08-18)** — `src/lib/methods.ts` is the registry — six notes (solvation, surface, density, ss, bonds, element), each in three fixed parts: what it computes, the parameters actually in force, and the limits. `src/components/MethodNote.tsx` renders them as an inline disclosure rather than a popover, because the sidebar is a scroll container and a floating panel would be clipped exactly when the note is longest. Call sites append the dynamic parameters — grid spacing for this structure, water count and temperature for this run, the map and level for this contour. **House style, set here and applied to every user-facing string in §1:** the code stays technical, the notes do not. Anyone curious enough to open one should follow it without a computational background, so jargon is either defined where it first appears or replaced with an ordinary word — "each atom is treated as a fuzzy cloud" rather than "Gaussian field", "how much each atom wobbles" rather than "B-factor, Å²" alone, "the protein's grip on the water" rather than "well depth". No claim was weakened to achieve it; plain is not vague. |
| 1.6 | **Surface the heuristics at the point of use, not just in the popover** | S | Three specific places where the viewer silently presents a guess as data: (a) secondary structure falls back to kappa angles when `HELIX`/`SHEET` are missing and nothing on screen says so; (b) bonds are distance-only, so a 2.05 Å S–S is dropped and a close non-bonded contact becomes a stick; (c) the element column fallback is genuinely ambiguous — a right-justified `FE` with no element column resolves to fluorine ([pdb.ts:89-74](src/lib/pdb.ts:89)). Each wants a small badge or a line in the info panel: "SS: estimated (no HELIX/SHEET records)", "element inferred for 12 atoms". **✅ done (2026-08-18)** — Both parsers now carry a `Provenance` record (`ssSource`, `elementsInferred`, `elementsTotal`) through to the store. Badges: "SS: from the deposited records" / "SS: estimated from geometry" under the legend and in the info panel, plus an inline "· estimated" on the residue card's Structure row; "element inferred for N atoms" under the element legend. Bonds get a standing "bonds: 2.0 Å distance rule" badge whenever ball & stick or the always-on ligand overlay is drawn, with the disulfide consequence stated. `cif.ts` gained the same name-based element fallback the PDB parser had (it was reading mmCIF's `.` / `?` literally, so the fallback never ran) and counts it the same way. |
| 1.7 | **Show the resolution of what you're drawing** | S | The surface grid drops to 1.67 Å spacing for a 170 Å structure because of the side-128 cap (measured in backlog 3.4) — meaning the "solvent envelope" a user is looking at for a large complex is materially coarser than the one they saw for ubiquitin, with no indication. Print the effective grid spacing next to the surface control, same as a map viewer prints its grid. **✅ done (2026-08-18)** — A new `onSurface` viewer callback reports `SurfaceInfo` (spacing, grid side, triangles, truncated, ms) into the store, so it persists instead of scrolling past in the status line. The Surface control shows "1.29 Å grid · 128³ samples · 74,928 triangles", turns the spacing badge amber past 1 Å, and says features narrower than the spacing are not resolved. Verified: 1B7T hits the side-128 cap at 1.29 Å; 1UBQ resolves 0.59 Å on a 58³ grid. |
| 1.8 | **Say when a value is out of the model's range** | S | The temperature slider goes to 1200 K ([Sidebar.tsx](src/components/Sidebar.tsx)) and the force field notes the liquid "actually thins rather than just reordering" past ~300 K with a floor at 1200 ([forcefield.ts:265](src/lib/solvation/forcefield.ts:265)). A tuned-at-300 K model driven to 1200 K is extrapolation. Mark the calibrated band on the slider. **✅ done (2026-08-18)** — A calibration band under the slider marks 300 K — the model's only tuned point — with the extrapolation shaded either side, and a caption that names which of the three regimes you are in: at the reference, below it (motion scales down but well depth is held, so the shell is over-stabilised), or above it (well depth ramped, e.g. ×0.43 at 900 K, floor at 1200 K). `BIND`/`bindScale` moved out of `forcefield.ts` into `src/lib/solvation/calibration.ts` so the slider and the model cannot claim different calibrations. |
| 1.9 | **Found while wiring 1.6: the PDB parser was loading every NMR model at once** | S | **✅ done (2026-08-18)** — Not a labelling problem but a parsing one, and it surfaced the moment an atom count got a provenance badge next to it. `MODEL` carries its serial in columns 11–14, and [pdb.ts:190](src/lib/pdb.ts:190) read `slice(6, 10)` — four blanks, which `fint` turns into 0, so the `model > 1` guard below it never fired once. Every model of an ensemble was parsed and merged into the same residues: 1L2Y came back as 20 residues holding 11,552 atoms, 38 superimposed copies, and the viewer reported that atom count as fact. Both the file header and backlog 1.3 describe the opposite behaviour ("first model only" / "silently shows one conformer"), so the bug had been reasoned about twice without ever being seen. Fixed to `slice(10, 14)`; 1L2Y now reports 304 atoms. This also makes backlog 1.3 (parse all models, add a model selector) a genuine feature request again rather than something that was accidentally half-happening, badly. |

---

## 2. Agreement with a reference implementation

Nothing in this repo has ever been checked against another program. For a
viewer that computes surfaces, secondary structure, bonds and contours, that is
the single biggest unearned assumption — and the fix is mechanical.

| # | Idea | Size | Notes |
|---|---|---|---|
| 2.1 | **A fixture corpus and a numeric regression harness** | M | Six to ten structures chosen to hit the hard cases — 1UBQ (small, has a map), 4HHB (multi-chain, biological assembly), 1CRN (high resolution), an NMR ensemble, an antibody with insertion codes, an mmCIF-only entry like 10JV, a nucleic acid, a membrane protein — checked in as compressed fixtures, plus a script that records atom counts, chain counts, SS composition, bond counts, surface area/volume and B-factor ranges to a snapshot file. Not "tests pass": a diffable table of what the parsers and builders currently believe. Everything else in this section becomes cheap once it exists. Complements backlog 7.1, which wants unit tests of the pure functions; this wants end-to-end numbers. **✅ done (2026-08-18)** — Ten structures in [`src/lib/corpus.ts`](src/lib/corpus.ts), one list feeding two consumers: the sidebar dropdown and the harness, so the structures a user is nudged towards are exactly the ones with numbers behind them. Corpus: **1AON** (21 chains, 58k atoms — the size ceiling, and now the default), **1PRC** (membrane protein, ~950 cofactor atoms), **1UBQ** (baseline), **4HHB** (multi-chain, hemes), **1CRN** (high resolution), **1L2Y** (38-model NMR ensemble — the file that caught 1.9), **12E8** (antibody, insertion codes), **10JV** (mmCIF-only, drug-like ligand), **1BNA** + **1EHZ** (nucleic acids, in the corpus *because* the viewer cannot draw them). Seven of the ten have density maps. Fixtures are downloaded and committed gzipped (2.6 MB) by `npm run fixtures`, because RCSB revises entries and a harness that re-downloads would silently move its own baseline. `npm run snapshot` esbuild-bundles the app's real parsers and geometry builders and runs them under node — measuring what ships, not a reimplementation — writing [`fixtures/snapshot.json`](fixtures/snapshot.json) and a readable [`fixtures/SNAPSHOT.md`](fixtures/SNAPSHOT.md): composition, SS provenance, elements guessed, bonds, B-factor ranges, radius of gyration, surface triangles/spacing/area, and timings. `npm run snapshot:check` exits 1 on drift (timings excluded, since they are machine-dependent) and is ready for CI. **Three things it recorded on the first run:** (a) the mmCIF parser is roughly seven times slower per atom than the PDB one — 10JV's 22k atoms take 101 ms against 1AON's 58k in 79 ms, which makes backlog 6.7/1.2 a performance item and not only a bandwidth one; (b) 1BNA and 1EHZ come out as 100% coil with `ssSource: estimated`, because the kappa fallback runs over nucleic backbones that have no Cα at all — the residues parse, and then nothing whatsoever reaches the screen; (c) 1AON's surface drops to a 1.71 Å grid against 1UBQ's 0.60 Å, the side-128 cap biting exactly as 1.7 predicted. | |
| 2.2 | **Check secondary structure against DSSP** | M | The kappa heuristic "never assigns coil in the interior" (backlog 3.9), which is a known-wrong result nobody has quantified. Run `mkdssp` once over the corpus, check in the output, and report per-residue agreement as a percentage. This turns backlog 3.9 from a feature request into a measured defect — and gives the eventual DSSP implementation an acceptance criterion. |
| 2.3 | **Check bond perception against the chemical component dictionary** | M | RCSB publishes per-component bond tables. For every ligand in the corpus, compare the 2.0 Å distance heuristic's pairs against the CCD's: report missed bonds (long S–S, coordinate bonds) and spurious ones. Ligand chemistry drawn wrong is the failure a medicinal chemist notices in about four seconds, and right now the viewer has no idea how often it happens. |
| 2.4 | **Check solvent-accessible area against freesasa** | M | Pairs with backlog2 1.4. Whatever SASA implementation lands, its acceptance test is agreement with `freesasa` to a stated tolerance over the corpus, per-residue not just per-structure. A published number ("within 2% of freesasa on 8 reference structures") is worth more than the feature itself. |
| 2.5 | **Keep the density self-check and generalise it** | S | The density work already did the right thing once — sampling the map at the contour's own vertices and getting 2.61σ against a 2.5σ target (backlog2 2.1). That check is prose in a table, not code. Promote it to a test in the harness, and apply the same idea to the surface: sample the Gaussian field at the marched vertices and assert it's within tolerance of ρ = 1. |
| 2.6 | **Golden-image tests** | M | `scripts/verify.mjs` already drives headless Chrome and writes screenshots — it just never compares them. Add a stored reference image per (structure × representation × colour scheme) and a perceptual diff with a tolerance, run with post-fx off and a fixed camera so it's deterministic. This is the only defence against a geometry regression that type-checks fine, which is exactly the class of bug the surface and density work both hit. |
| 2.7 | **Publish the agreement table** | S | Once 2.2–2.5 exist, a short "Verification" section in the README with the actual numbers and the reference program versions. Professionals do not read feature lists; they look for whether anyone bothered to check. |

---

## 3. Figure mode

The post-fx stack — databend, thermal vision, scanlines, hue cycling, permanent
bloom — is the most distinctive thing about the viewer and the single fastest
way to get dismissed by the audience this backlog is about. The answer is not
to remove it. It's to make the *other* mode exist and be one click away.

| # | Idea | Size | Notes |
|---|---|---|---|
| 3.1 | **A figure preset** | M | One toggle that sets: bloom off, all fx off, no glitch on load ([protein.ts:177](src/lib/protein.ts:177)), white or user-chosen background, orthographic camera, AO on, scale bar on, labels in a serif/neutral face. Everything under it already exists or is listed elsewhere (→ backlog 3.14, 3.15, 4.5, 8.7); the *preset* is the feature, because it's the thing that makes the viewer usable for a paper without a settings tour. |
| 3.2 | **Orthographic camera** | S | Currently perspective-only ([protein.ts:344](src/lib/protein.ts:344)). Every molecular figure in every journal is orthographic — perspective makes the far side of a barrel look smaller than the near side, which is read as a claim about the structure. → backlog 4.5, but note this is a hard requirement for 3.1, not a nice-to-have. |
| 3.3 | **A shading model that survives a greyscale print** | M | `MeshLambertMaterial` throughout ([protein.ts:695](src/lib/protein.ts:695), [protein.ts:716](src/lib/protein.ts:716)) with an ambient + key + warm rim rig ([protein.ts:356-358](src/lib/protein.ts:356)). Lambert plus a warm rim reads beautifully on the dark amber background and turns to mud on white at 300 dpi. Figure mode needs its own light rig and a matte physical material, plus AO (→ backlog 3.15) which matters far more on white than on black. |
| 3.4 | **Deterministic export at print resolution** | M | → backlog 5.2 asks for 2–4× PNG. The professional requirement is stricter: an exact pixel size or a target DPI at a physical width (e.g. 85 mm single-column at 600 dpi), rendered off the animation loop so the result doesn't depend on when the button was pressed, with the post-fx chain in a known state. Journals reject figures on DPI more often than on content. |
| 3.5 | **Vector export** | L | An SVG/PDF path for the representations that are genuinely line-art — cartoon outlines, backbone traces, the sequence strip, the 2D structure diagram, any 2D plot from backlog2. Raster is fine for surfaces; it is not fine for a schematic that will be scaled in a layout program. Half of this is free: `StructureDiagram.tsx` and the sequence strip are already DOM/SVG-shaped. |
| 3.6 | **Auto-generated figure caption** | S | On export, also copy a caption stub: PDB ID and entry version, molecule name, method and resolution, chains shown, representation, colour scheme and what it encodes, and — critically — what was hidden (waters, hydrogens, alt-locs, models > 1). All of it is already in the store ([store.ts:19-47](src/store.ts:19)). This is the item that makes people use the viewer for real work, because it removes the most tedious step of making a figure. |
| 3.7 | **Colour management** | S | No `outputColorSpace` or `toneMapping` is set anywhere in `protein.ts`. Whatever the three.js defaults are, they should be a deliberate choice, and figure mode needs a linear→sRGB path that makes the exported PNG match the screen and makes a colour ramp actually monotonic in luminance (→ 7.1). |

---

## 4. Provenance and reproducibility

A view a colleague cannot reproduce is a screenshot, not a result. URL state
(backlog 5.1) got most of the way there; these are what's missing to make it
citable.

| # | Idea | Size | Notes |
|---|---|---|---|
| 4.1 | **Pin the entry version** | S | `fetchStructure` gets whatever `files.rcsb.org` serves today ([rcsb.ts:21](src/lib/rcsb.ts:21)). PDB entries are revised — coordinates change. Record the deposition/revision date already parsed into the store and show it, and let a shared link record the version it was made against so a link that silently now shows different coordinates can at least warn. |
| 4.2 | **A "what you're not seeing" panel** | S | The viewer discards, in normal operation: models > 1 ([pdb.ts:190](src/lib/pdb.ts:190)), alt-locs other than A ([pdb.ts:254](src/lib/pdb.ts:254)), hydrogens in every render path ([protein.ts:584](src/lib/protein.ts:584), [bonds.ts:31](src/lib/bonds.ts:31)), and waters unless toggled. Each of those is defensible; all of them silently is not. One panel: "1 of 20 models · 14 alt-loc atoms hidden · 0 H · 137 waters hidden". This is the counterpart to 3.6 and probably the single clearest signal to an expert that the tool was built by someone who has been burned before. |
| 4.3 | **A copyable methods paragraph** | S | A button that emits: "Structures were rendered in The Protein Viewer vX (commit abc1234). Surfaces were computed as a Gaussian density isosurface (ρ = 1, probe 0.5 Å, grid 0.63 Å). Secondary structure was taken from the deposited HELIX/SHEET records." Assembled from the same state as 3.6. Sounds like a small thing; it is the difference between a tool someone uses and a tool someone cites. |
| 4.4 | **A versioned session file** | M | → backlog 5.5 wants session save/load. The professional requirement is the schema version and forward-compatibility policy: a session saved today must still open, or fail loudly with a reason, a year from now. Without that, saved sessions are worse than none. |
| 4.5 | **Citation and provenance, wired to the figure** | S | → backlog2 3.6 wants a citation card. Connect it: the exported figure caption (3.6) and methods paragraph (4.3) should carry the primary citation and DOI automatically. |
| 4.6 | **Stamp the build** | S | No version, no commit hash, nothing in the UI or the exports. `package.json` still says `"version": "0.0.0"`. A bug report that says "it drew the surface wrong" is unactionable without knowing which build. Inject the commit at build time and print it in the about/footer and every export. |

---

## 5. Interop with the tools they already use

Nobody switches viewers. They add one, if it fits between the tools they have.

| # | Idea | Size | Notes |
|---|---|---|---|
| 5.1 | **Selection syntax people already know** | L | → backlog 2.3 proposes a "PyMOL-ish mini-language". The professional framing sharpens the spec: don't invent a dialect, implement a recognisable subset of PyMOL's (`chain A and resi 10-40 and not solvent`, `byres (within 5 of resn ATP)`) and document exactly which operators are supported and which are not. A near-miss dialect is worse than no dialect. |
| 5.2 | **Export a script that reproduces the view elsewhere** | M | Emit a PyMOL `.pml` or ChimeraX `.cxc` that loads the same entry, applies the same representation, colouring and selections, and sets the same camera. It's a text serialisation of state the store already holds, and it converts the viewer from a walled garden into a fast front end for a pipeline that ends somewhere else. |
| 5.3 | **Coordinate export that declares its subset** | S | → backlog 5.6(a) wants "download the shown coordinates". Make the emitted file self-describing: `REMARK` lines listing what was filtered (models, alt-locs, waters, H) and the source entry + version. Then the export is reproducible input for another program instead of a mystery subset. |
| 5.4 | **Embed mode and a small JS API** | M | A minimal-chrome mode plus `?embed=1`, so a lab page, a supplementary-materials page or an internal wiki can drop in a live view of one structure with one selection highlighted. This is how viewers actually spread, and the URL state work (backlog 5.1) already did the hard part. |
| 5.5 | **Accept the identifiers people paste** | S | Today: a 4/5-character RCSB ID or a name search. Also accept — and detect automatically — a UniProt accession (→ backlog 1.8, AlphaFold), an EMDB ID, a PDB-REDO entry, and a pasted RCSB/PDBe/AlphaFold URL. Pasting a URL into a search box and having it work is a disproportionate signal of care. |
| 5.6 | **Accept the files people have** | M | Local drop currently handles `.pdb`/`.ent` and (via the parsers) mmCIF. Missing and commonly needed: local CCP4/MRC maps (the reader already exists in [map.ts](src/lib/map.ts) for the network path — a crystallographer's map is on their disk, not in the PDB), `.sdf`/`.mol2` for a ligand, and multi-frame input for anything trajectory-shaped. |

---

## 6. The structures professionals actually open

The corpus in `backlog.md`'s notes is ubiquitin, hemoglobin and myosin. The
structures that matter in 2026 are cryo-EM complexes, predicted models,
assemblies and nucleic-acid machines, and several of them currently render as
nothing at all.

| # | Idea | Size | Notes |
|---|---|---|---|
| 6.1 | **A benchmark corpus with recorded budgets** | S | Extend the 2.1 fixtures with measured parse / build / first-frame times and peak memory per structure, checked in. The surface work already produced exactly this kind of number (1UBQ 69 ms, 4HHB 263 ms) and it lives in a backlog table where it will rot. Make the harness print it. |
| 6.2 | **Fail gracefully instead of freezing** | M | Parsing and mesh building are synchronous ([backlog 6.2](backlog.md)), so a large entry locks the tab with the loading overlay unable to paint. Before the worker port lands, at minimum: estimate cost from the atom count at parse time and warn ("~180k atoms — surface will take ~40 s, or switch to backbone"), with a cancel. A tool that says "this will be slow" is trusted; a tool that hangs is closed. |
| 6.3 | **Cryo-EM maps from EMDB** | L | backlog2 2.1 shipped X-ray maps from `maps.rcsb.org`, explicitly X-ray only. Cryo-EM is now the majority of new depositions of anything interesting, and EMDB serves `.map`/`.mrc` — the same decode path plus a different source and a different contour convention (no σ ramp against a resolution shell; level is absolute). Highest-value single addition in this section. |
| 6.4 | **Nucleic acids are the largest silent failure** | M | → backlog 1.6. Worth restating only for priority: a DNA/RNA chain currently renders as *nothing*, with no error. Ribosomes, riboswitches, CRISPR complexes, spliceosomes, nucleosomes — a large fraction of headline structures — open as a partial model with no warning that a chain is missing. Even before the ladder representation exists, detect nucleic residues and say so. |
| 6.5 | **Biological assemblies** | L | → backlog 1.5. Same note: a professional looking at 4HHB expects the tetramer, and viral capsids and most machines are meaningless as asymmetric units. It is the largest visual payoff still on the list. |
| 6.6 | **Glycans and branched entities** | M | mmCIF models glycans as branched entities with their own connectivity; the distance heuristic will draw them approximately and the residue-class palette has no idea what they are. Glycoproteins are most of the therapeutic-antibody world. At minimum: recognise them, group them in the ligand list, and don't colour them as "special". |
| 6.7 | **Predicted-model conventions** | S | → backlog 1.8 fetches AlphaFold models. Predicted structures need their own handling to not be misleading: pLDDT bands (not a continuous ramp — see 7.2), PAE if available, and a clear marker that this is a prediction, not an experiment. Mixing a prediction and a deposited structure in the same UI with the same styling is exactly the confusion the field spent the last few years trying to undo. |

---

## 7. Where the visual encoding lies

Colour is the viewer's primary channel for quantitative data, and the current
ramps have the two classic defects.

| # | Idea | Size | Notes |
|---|---|---|---|
| 7.1 | **The B-factor ramp is a rainbow** | S | `bfactorColor` sweeps HSL hue 240 → 0 at fixed 65% saturation and 55% lightness ([colors.ts:116-119](src/lib/colors.ts:116)). That is "jet": non-monotonic in perceived luminance, so it invents banding at the yellow/cyan crossings that reads as structure in the data, and it collapses entirely in greyscale and for the same viewers affected by backlog 8.6. Replace with a perceptually uniform sequential ramp (viridis/magma/cividis). About twenty lines, and it is the difference between a figure a reviewer accepts and one they comment on. |
| 7.2 | **Auto-scaled ramps aren't comparable, and pLDDT isn't continuous** | S | The ramp normalises to per-structure min/max ([store.ts:179](src/store.ts:179) → [colors.ts:202](src/lib/colors.ts:202)), so B = 30 is a different colour in two structures and no two figures can be compared. Offer a fixed absolute scale as well as auto. Worse under backlog 1.8: pLDDT is defined on a fixed 0–100 scale with four *meaningful* bands (>90, 70–90, 50–70, <50) and the community reads those bands by colour — auto-scaling them to a rainbow makes a confident model look like a bad one. |
| 7.3 | **The legend has no numbers** | S | `LegendRow` is `{ color, label }` ([types.ts:21](src/lib/types.ts:21)) — fine for discrete schemes, useless for continuous ones. The B-factor and hydropathy legends show two swatches with no axis. A continuous legend needs a gradient bar, end values, units (Å² for B-factor, the Kyte–Doolittle scale for hydropathy) and, ideally, the value distribution. |
| 7.4 | **Diverging data needs a diverging ramp** | S | Signed quantities must be symmetric about zero with a neutral midpoint: Fo−Fc difference density (positive/negative, currently a contour with a σ picker), net charge ([colors.ts:176](src/lib/colors.ts:176)), and any per-residue deviation from backlog2 4.2. Kyte–Doolittle hydropathy (−4.5…4.5, [colors.ts:164](src/lib/colors.ts:164)) is also naturally diverging around zero. Getting sequential-vs-diverging right is a small, mechanical, and very visible correctness fix. |
| 7.5 | **Bloom eats the ramp** | S | Bloom is permanent ([Sidebar.tsx](src/components/Sidebar.tsx) says so outright), and bloom is a non-linear function of pixel luminance — it compresses the bright end of every colour scale, so the top of the B-factor ramp is no longer distinguishable from the next value down. Any figure carrying quantitative colour must render with bloom off (→ 3.1), and the fact that the on-screen ramp is not the encoded ramp should be stated. |
| 7.6 | **State the encoding in words next to the legend** | S | "Rainbow N→C" doesn't say whether it ramps over the global residue index or per chain (it's global — → backlog 3.13, which is the bug this exposes). "Surface" doesn't say SES or SAS or Gaussian (it's Gaussian). One line of prose under each legend removes an entire class of misreading. |

---

## 8. The thirty-second judgment

Before any of the above gets evaluated, the project gets judged on whether it
looks maintained.

| # | Idea | Size | Notes |
|---|---|---|---|
| 8.1 | **A live demo link and real screenshots** | S | There is a `.wrangler/` directory and a built `dist/`, so deployment is nearly there. A URL that opens on a good structure in a good default view, plus three or four screenshots in the README, is what actually gets the tool tried. Nobody clones a repo to evaluate a viewer. |
| 8.2 | **Rewrite the README as a capability matrix plus honest limits** | M | → backlog 7.9 notes the drift (four representations documented, seven shipped, whole subsystems unmentioned). The professional version isn't just "update it": a table of formats in / features / what is approximate and how, then the verification numbers from 2.7, then the limits — no nucleic acids, no assemblies, first model only, distance-based bonds. A limits section is read as confidence, not weakness. |
| 8.3 | **A methods page** | M | The long-form home for the algorithm notes that currently live in backlog tables — the Gaussian surface formulation and its grid cap, the density transform and the two MarchingCubes traps, the SS fallback, the solvation model and its calibration. This repo has produced unusually good technical writing and buried all of it in files named `backlog*.md`. |
| 8.4 | **LICENSE, version, CHANGELOG** | S | No LICENSE file; `package.json` is `"private": true, "version": "0.0.0"`. Nobody in an institution can use, cite or contribute to an unlicensed tool, and several can't even evaluate one. Ten minutes. |
| 8.5 | **Test, lint and CI wired up** | S | → backlog 7.1/7.2/7.4 cover the pieces. The professional-signal part is that `package.json` has only `dev`/`build`/`preview`, the smoke test hard-codes a macOS Chrome path ([verify.mjs:16](scripts/verify.mjs:16)) and port, and there's no `.github/`. A green CI badge on a repo like this is worth more than two features. |
| 8.6 | **Choose a default view deliberately** | S | The app boots 1B7T myosin ([store.ts:121](src/store.ts:121)) in `backbone` with `ss` colouring ([store.ts:84-85](src/store.ts:84)) — a Cα trace of a large motor domain, which is the least impressive of the seven representations on one of the harder structures to read. The first frame is the whole pitch. Boot something that shows the cartoon and the surface off well (→ backlog 5.3's gallery makes this a choice rather than a constant).  **✅ done (2026-08-18)** — The default moved to **1AON** (GroEL–GroES) in `cartoon`, chosen off the 2.1 corpus: a 21-chain barrel with a cap on it, and a density map behind it. It is also the most expensive thing in the corpus — ~6.2 s from navigation to first paint, all of it synchronous parse-and-build on the main thread. That is a deliberate trade: the first frame is the whole pitch, and putting the slowest structure in front of every visitor turns backlog 6.2 (parse in a worker) from a large-structure concern into the most obvious defect in the app. `chain` colouring was tried first and is worse — the chain palette washes out at 21 chains, which is its own finding for backlog 3.13.|
| 8.7 | **Errors a scientist can act on** | S | A failed load is a red status line; a parse or render throw blanks the app (→ backlog 7.7). Professional-grade means the error names the cause and the next step: "10JV has no X-ray map (cryo-EM entry — see EMDB)" rather than a 404, "this entry's chain B is RNA and is not yet supported" rather than silence. Every message should tell the user whether the problem is the file, the network, or the viewer. |

---

## 9. Research workspaces and training workflows

The existing backlogs make the viewer better at seeing, measuring and
exporting one structure. Working scientists and graduate students also need a
way to carry a question across structures, data sources, meetings and analysis
tools without losing how a conclusion was reached. These items make that work
traceable without turning the viewer into an ELN or a learning-management
system.

| # | Idea | Size | Notes |
|---|---|---|---|
| 9.1 | **Import a residue-level data table** | M | Accept CSV/TSV with a documented key (`structure`, `chain`, `residue number`, insertion code) plus one or more numeric or categorical columns, then map a chosen column to colour, labels and the sequence strip. Report unmapped, duplicate and ambiguous rows before drawing anything; never silently align by row order. This is the bridge for mutational scans, conservation scores, HDX-MS, NMR shifts, cross-linking results and course datasets. It also makes backlog2 4.3 a special case of a general data-mapping path. Depends on fixing insertion codes (→ backlog 1.9) and on quantitative legends (→ 7.3/7.4). |
| 9.2 | **A project workspace, not just a viewer session** | M | Build on backlog 5.5 and backlog2 6.2: a named workspace should hold a small collection of pinned structures, their exact entry versions, selections, measurements, annotations, bookmarks, imported datasets and figure presets. Show a compact inventory and mark unsaved changes. A thesis chapter, drug target or rotation project lasts months and involves several related structures; forcing each one into an unrelated browser session loses the research context. Keep the first implementation local and exportable as one versioned bundle. |
| 9.3 | **An evidence log with explicit claims** | M | Let a user record a short claim or question against the current selection and automatically attach the structure version, view, hidden-data summary, measurements, methods version and a thumbnail. Entries should distinguish **observation** ("density is weak at A:57"), **interpretation** ("side chain may have two conformers") and **next step**. This gives professionals an audit trail and teaches graduate students not to collapse an image, a measurement and a conclusion into the same statement. Export it through backlog2 6.5 rather than inventing a second report format. |
| 9.4 | **Reusable analysis recipes** | M | Provide short, inspectable workflows for common tasks: inspect a ligand pocket, assess a mutation site, review a validation outlier, compare two conformations, or prepare a publication figure. Each recipe declares its inputs, executes only mechanical steps, pauses for judgment, records outputs and links every derived number to its method. Labs should be able to duplicate and edit recipes. This is useful onboarding for a new researcher without pretending the software can make the scientific conclusion for them. |
| 9.5 | **A batch comparison table** | L | Accept a list of PDB/AlphaFold IDs or a workspace collection and compute a user-chosen set of comparable summaries without constructing every 3D scene: chain/residue counts, method, resolution or confidence, ligand inventory, validation flags and selected backlog2 metrics. Preserve failures as rows with reasons and export CSV plus the exact settings. This supports construct triage, homolog surveys and class projects while avoiding the copy-and-paste loop of opening twenty entries individually. |
| 9.6 | **Notebook and script handoff** | M | For the current structure, selection, measurements and imported columns, generate a small machine-readable JSON export plus a ready-to-run Python snippet or notebook that fetches the pinned coordinates and recreates the tabular part of the analysis with named libraries and versions. The viewer should be the exploratory front end, not the last place the data can go. This complements the PyMOL/ChimeraX visual export in 5.2 and gives both computational professionals and graduate students a transparent path from clicking to code. |
| 9.7 | **Literature-backed residue notes** | M | Allow an annotation or evidence-log entry to carry a DOI/PMID, figure or page locator, and a short user-written summary. Render deposited annotations, imported database annotations and user interpretations with visibly different provenance. A selected catalytic residue should be able to answer "who says this, based on what?" without encouraging copied prose or presenting a database label as experimental proof. Feed the citations into the report, caption and methods exports (→ 3.6, 4.3, 4.5). |
| 9.8 | **Advisor/reviewer handoff with frozen snapshots** | L | Share or export a read-only snapshot that preserves the exact workspace state and supports comments anchored to a residue, measurement, figure or evidence entry. A later revision should show what changed and keep resolved comments in the history. This fits rotation meetings, figure review and distributed project teams. Do not begin with real-time co-editing; a frozen, diffable handoff is easier to trust and avoids two people unknowingly reviewing different entry revisions. |
| 9.9 | **Reproducible assignment and training packages** | M | An instructor or lab lead should be able to package pinned inputs, a recipe or guided tour, prompts, and permitted tools; a learner returns the versioned session, evidence log, measurements and report rather than an uncheckable screenshot. Include checksums for local files and record every automatic calculation, but do not add hidden scoring or surveillance. The same package works for onboarding exercises, journal clubs, qualifying-exam practice and method workshops. |
| 9.10 | **A clearly private, local-only path for unpublished structures** | M | Local files already parse in the browser and are deliberately excluded from shareable URLs ([store.ts:82-88](src/store.ts:82)). Turn that implementation detail into a visible promise: show whether coordinates or derived data ever leave the device, disable network enrichments by default for a private workspace, and make exports self-contained. Industry users, collaborators under embargo and students working on unpublished lab data need to know the boundary before they drag a file in, not after reading a privacy policy. |

---

## Suggested first slice

**Section 1 is done (2026-08-18).** Every quantity the viewer prints now either
carries a real unit or says it is in model units; the hydration panel says what
it is and is no longer dressed as MD; the g(r) and the dipole order parameter
the force field was already computing are on screen; each derived feature
carries a methods note and its provenance at the point it is read; the surface
states the grid it actually resolved; and the temperature slider marks its one
calibration point. Wiring the provenance badges also turned up a parser bug that
had been reasoned about twice and never seen (1.9).

The first slice took the labelling problem off the table. What section 1 left
behind is a *measurement* problem, and it now has an obvious first target:

1. **Size the water box to the solute.** The clearest thing 1.3 turned up: the
   water-count slider runs 400–2400 regardless of how big the structure is, so
   1UBQ gets a properly solvated box (first peak 3.4× bulk at 2.94 Å, second
   shell 486) and 1B7T does not (821 waters in contact, 8 in the second shell,
   no bulk phase at all). The panel now says when this has happened, which is
   the honest stopgap; deriving the count from the solute's surface area is the
   actual fix, and it is half an afternoon.
2. **2.1 + 2.5 — the fixture corpus and the self-check, aimed at g(r) first.**
   1UBQ's 3.4× peak at 2.94 Å is the first number in this repo that could be
   checked against a published water–polar-atom RDF. Pin it as a regression
   value before anything else changes, and the model stops being a thing that
   is argued about.
3. **7.1 + 7.2 — replace the jet ramp, offer an absolute scale.** Twenty lines
   against the most-looked-at quantitative encoding in the app, and a
   prerequisite for AlphaFold models reading correctly. The legend now states
   its units, which makes the ramp's non-monotonic luminance the only thing
   left wrong about it.
4. **4.2 — the "what you're not seeing" panel.** Half-built already: the
   parsers carry a `Provenance` record and 1.9 fixed the model filter, so the
   dropped-atom counts (alt-locs, models, hydrogens, waters) are the natural
   next fields on the same struct.
5. **3.1 + 3.2 — figure mode with an orthographic camera.** The point at which
   the post-fx stack stops being a liability and becomes what it should be: a
   distinctive default that a professional can switch off in one click.
6. **2.2 + 2.3 — DSSP and CCD agreement.** Section 1 made both heuristics
   visible ("SS: estimated from geometry", "bonds: 2.0 Å distance rule");
   these turn the badges from a warning into a measured error rate.

Then, if the goal is a new capability rather than credibility: **6.3 cryo-EM
maps from EMDB** is the largest single addition to what a working structural
biologist could actually do here, and it reuses the map decode and contour
machinery that already exists.
