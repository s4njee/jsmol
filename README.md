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
- **Interaction** — orbit/zoom, hover a residue for a projected label + card,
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

## Notes & limits

- Loads structures from `files.rcsb.org` in **legacy PDB text or mmCIF/PDBx**
  (detected automatically; modern depositions only ship mmCIF), by 4- or
  5-character ID, by name via the RCSB search, or as a local file drop.
- Secondary structure comes from the file's `HELIX`/`SHEET` records; files
  without them (many NMR structures) get an approximate kappa-angle
  assignment. Bonds are a distance heuristic, not a valence model.
