# The Protein Viewer

A PyMOL-style 3D molecular viewer built with **Three.js + SolidJS** (Vite 8),
designed after the A* pathfinding viewer in `~/projects/astar` — same dark
warm-amber palette, Space Grotesk / IBM Plex Mono typography, three-pane
layout, and post-fx stack (bloom + hotkeys).

Load any PDB structure by ID (fetched live from RCSB) or drop a local
`.pdb` / `.ent` file onto the viewer.

## Features

- **Representations** — Cartoon (smooth ribbon: round helices, flat
  arrow-tipped strands, thin coils), Backbone (Cα trace), Spheres, Ball & stick
  (instanced atoms + distance-based bonds). Ligand/hetero atoms render as an
  always-on ball-and-stick overlay.
- **Color schemes** — Secondary structure, per-chain, rainbow N→C, element.
- **Interaction** — trackball rotation (unbounded in every direction, like
  PyMOL/ChimeraX) and zoom, hover a residue for a projected label + card,
  click to pin a selection (name, chain, secondary structure, B-factor,
  coordinates).
- **Metadata** — molecule name, method, resolution, deposition date, per-chain
  residue counts.
- **Post FX** — bloom always on; hotkeys `4` scanlines · `z` databend · `x`
  x-ray · `c` chromatic aberration · `v` hue cycle · `b` pixel mosaic · `n`
  thermal vision.

## Run

```bash
npm install
npm run dev        # http://localhost:5173 (loads 1B7T myosin by default)
npm run build      # type-check (tsc) + production build to dist/
npm run preview
```

## Fixture corpus

Eleven structures the viewer is checked against, defined once in
[`src/lib/corpus.ts`](src/lib/corpus.ts) and used twice: they populate the
dropdown in the sidebar, and they are what the regression harness measures.

They are not a greatest-hits list. Each one breaks something different — an NMR
ensemble with 38 models, an antibody numbered by a convention that trips up most
software, an entry too recent to exist in the old file format, two nucleic acids
the mixed protein–DNA path, and a 58,000-atom chaperonin that is the current
default precisely so its cost is felt rather than filed.

```bash
npm run fixtures        # download the corpus into fixtures/ (once; they are committed)
npm run snapshot        # measure everything, rewrite fixtures/SNAPSHOT.md + snapshot.json
npm run snapshot:check  # fail if the numbers moved (for CI)
```

The snapshot records atom and chain counts, secondary-structure composition, how
much had to be guessed, bond counts, B-factor ranges, molecular surface area and
timings — by running the app's own parsing and geometry code under node, so it
measures what ships rather than a reimplementation. It is committed, so a change
to any of those numbers shows up as a diff in review instead of being noticed
months later. See [`fixtures/SNAPSHOT.md`](fixtures/SNAPSHOT.md).

It is a baseline, not a correctness claim — with one exception, below.

### Is the secondary structure right?

```bash
npm run ss-reference        # cache an independent per-residue reference (once; committed)
npm run ss-agreement        # compare, write fixtures/SS-AGREEMENT.md
npm run ss-agreement:check  # fail if the numbers moved (for CI)
```

Helix/strand/coil is compared per residue against a reference assignment for
every protein in the corpus. What users see agrees **92%** of the time; the
geometric fallback used for files with no HELIX/SHEET records agrees **61.3%**,
and emits coil almost never. See
[`fixtures/SS-AGREEMENT.md`](fixtures/SS-AGREEMENT.md) for the per-structure
numbers and the confusion matrices.

This check paid for itself immediately: it found that the legacy PDB parser was
reading `SHEET` records with the wrong column offsets, so β-strands were being
dropped or assigned to the wrong chain. Ubiquitin had been rendering with no
sheet at all.

## Smoke test

```bash
npx vite --port 5199 --strictPort   # dev server for the harness
node scripts/verify.mjs             # headless-Chrome: load, pick, switch reps,
                                    # reload by ID; screenshots in scripts/out/
```

## Layout

```
src/
  App.tsx                 # 3-pane layout (sidebar / canvas / info panel)
  store.ts                # Solid store + actions (load, representation, color, selection)
  components/
    Sidebar.tsx           # loader, representation/color pickers, legend, post-fx
    Canvas.tsx            # mounts ProteinViewer, stats + status overlays, drag & drop
    InfoPanel.tsx         # selection card, chains, about-the-molecule
  lib/
    pdb.ts                # legacy PDB parser (ATOM/HELIX/SHEET/metadata, kappa fallback SS)
    protein.ts            # Three.js scene: representations, picking, hover label, post-fx
    cartoon.ts            # Cα spline ribbon geometry builder
    bonds.ts              # distance-based bonds → instanced cylinders
    colors.ts             # palettes + color schemes + legend
    rcsb.ts               # fetch by PDB ID
    postfx.js             # postprocessing composer (from ~/projects/astar)
```

## Reading the numbers

A viewer can draw a confident picture out of a guess, and most of them do. This
one is built so that whenever it is estimating rather than reporting, it says
so, in the place you are looking — and every explanation is written for someone
who does not do this for a living.

- **Every number says what it is.** Wobble values are in Å², distances in Å,
  density contours in a level relative to that particular map. The hydration
  model's speeds are shown as a multiple of its own reference point, because
  they are not real-world velocities and pretending otherwise would be a lie.
- **The hydration shell is a model, not a simulation.** It shows where water
  packs around a protein and how firmly it stays. It is not molecular dynamics,
  there is no real chemistry or real clock behind it, and it cannot give you
  energies or rates. The panel says this permanently, and plots what it measured
  so you can judge the result instead of taking it on trust — including telling
  you when there is too little water in the box for that plot to mean anything.
- **Guesses are labelled as guesses.** Helices and sheets are marked either
  "from the file" or "estimated". Bonds carry a note that they were guessed from
  distance alone. Atoms whose element had to be worked out from their name are
  counted for you.
- **Shapes say how carefully they were measured.** The molecular surface reports
  how finely it was sampled, which gets coarser on bigger structures — so you
  know when a smooth-looking pocket is smooth because the protein is, and when
  it is smooth because the measurement was.
- **Everything derived can explain itself.** The "How this is worked out"
  panel under each control covers what it does, the settings in use right now,
  and what it can't tell you.

## Notes & limits

- Loads structures from `files.rcsb.org` in **legacy PDB text or mmCIF/PDBx**
  (detected automatically; modern depositions only ship mmCIF), by 4- or
  5-character ID, by name via the RCSB search, or as a local file drop.
- Secondary structure comes from the file's `HELIX`/`SHEET` records; files
  without them (many NMR structures) get an approximate kappa-angle
  assignment. Bonds are a distance heuristic, not a valence model.
