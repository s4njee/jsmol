# Backlog 2

Additional ideas for The Protein Viewer. This list is intentionally independent
from `backlog.md`: none of its entries are repeated here, including completed or
disabled work.

Sizes: **S** ≈ an afternoon · **M** ≈ a day or two · **L** ≈ a week+ / needs a
design decision first.

---

## 1. Measurement & structural analysis

| # | Idea | Size | Notes |
|---|---|---|---|
| 1.1 | **Distance, angle, and dihedral tools** | M | Let users place 2, 3, or 4 atom anchors and display the resulting measurement directly in the scene. Keep a small named measurement list so several geometric relationships can be compared at once. |
| 1.2 | **Ramachandran plot** | M | Calculate backbone φ/ψ values and show an interactive plot linked to the 3D structure. Hovering a point should identify the residue; clicking it should center the corresponding location in the model. |
| 1.3 | **Residue contact map** | M | Build an interactive chain-by-chain matrix using a configurable Cα or heavy-atom distance threshold. Selecting a cell should reveal the corresponding residue pair in 3D. |
| 1.4 | **Solvent-accessibility estimate** | L | Compute per-residue relative solvent accessibility and classify residues as buried, intermediate, or exposed. A Shrake–Rupley implementation could run locally and feed both a table and scene annotations. |
| 1.5 | **Cavity and pocket finder** | L | Detect enclosed or concave regions with a voxel/flood-fill pass, rank them by volume, and place clickable markers at pocket centers. Useful even without attempting a full molecular surface. |
| 1.6 | **Steric-clash inspector** | M | Flag nonbonded atom pairs whose van der Waals overlap exceeds a threshold. Group clashes by residue pair and draw only the chosen clash to keep dense structures readable. |
| 1.7 | **Radius-of-gyration and dimensions summary** | S | Report radius of gyration, principal-axis lengths, centroid, and maximum atom span. These provide a quick quantitative sense of a structure before deeper inspection. |

---

## 2. Experimental evidence & quality

| # | Idea | Size | Notes |
|---|---|---|---|
| 2.1 | **Electron-density map overlay** | L | Load 2Fo−Fc and Fo−Fc maps from PDBe or a local CCP4/MRC file, then render adjustable contour meshes around the current region. This makes the viewer useful for inspecting whether coordinates are supported by experimental density. **✅ done (2026-08-08)** — fetch + BinaryCIF decode from `maps.rcsb.org/x-ray/{id}/cell/` (`src/lib/map.ts`, msgpack + ByteArray/IntervalQuantization, verified against header σ), contour via THREE.MarchingCubes with the cell/axis_order→world transform (`src/lib/density.ts`), σ-level slider + 2Fo−Fc/Fo−Fc picker. Only for X-ray entries that ship a map (many don't — e.g. 1B7T/4HHB/1CRN 404, 1UBQ works). **🐛 fixed (2026-08-09)** — the contour was drawn at 2× size and displaced by a whole grid: `mapTransformMatrix` read MarchingCubes output as spanning [0, 1] when it spans [−1, 1] (see backlog 3.4 for the full trap). Also pads the field by one cell now, since `update()` skips the outer layers and was eating the map's own boundary voxels. Checked by sampling the map at the contour's own vertices: 2.61σ against a 2.5σ target, vs 0.02σ (noise) before. |
| 2.2 | **RCSB validation report panel** | M | Fetch entry validation data and summarize geometry outliers, clashes, residue fit, and percentile ranks. Clicking an outlier should take the user to the implicated residue. |
| 2.3 | **Missing-residue and chain-break markers** | S | Detect discontinuities from sequence numbering and backbone geometry, then mark breaks in the scene and list unresolved residue ranges. Avoid visually implying that two resolved fragments are continuous. |
| 2.4 | **Occupancy quality view** | S | Summarize partial-occupancy atoms and highlight residues with unusually low mean occupancy. Include counts and the minimum occupancy in the structure overview. |
| 2.5 | **Anisotropic displacement ellipsoids** | L | When ANISOU data is present, render thermal ellipsoids for a chosen region with adjustable scale. This is a specialist crystallography tool, but it exposes information most lightweight viewers ignore. |

---

## 3. Biological context

| # | Idea | Size | Notes |
|---|---|---|---|
| 3.1 | **UniProt feature tracks** | M | Map active sites, domains, motifs, modified residues, and disease variants onto the resolved sequence. Show mapping gaps explicitly so annotations are not assigned to the wrong residue numbers. |
| 3.2 | **Protein–ligand interaction diagram** | L | Generate a compact 2D interaction view for a chosen ligand: hydrogen-bond candidates, salt bridges, aromatic contacts, and nearby hydrophobic residues. Link every diagram node back to the 3D view. |
| 3.3 | **Metal coordination analysis** | M | Identify likely coordination shells around common metal ions, report coordinating atoms and distances, and flag unusual coordination counts. Render the selected coordination geometry as a focused overlay. |
| 3.4 | **Post-translational modification annotations** | S | Recognize modified amino-acid residue codes and explain the parent residue and modification when known. Distinguish true modifications from unrelated small molecules in summaries. |
| 3.5 | **Membrane orientation from OPM/PPM** | M | For membrane proteins, retrieve or import the predicted bilayer placement and display two translucent boundary planes. Report membrane-spanning residue ranges and hydrophobic thickness. |
| 3.6 | **Citation and provenance card** | S | Display the primary structure citation, authors, DOI, source organism, expression system, and revision date in a compact provenance section with outbound links. |

---

## 4. Comparison & interpretation

| # | Idea | Size | Notes |
|---|---|---|---|
| 4.1 | **Two-structure superposition** | L | Load a reference and mobile structure, match residues by sequence, run a Kabsch alignment, and report RMSD plus aligned-residue count. Provide controls to inspect either structure or both together. |
| 4.2 | **Per-residue deviation profile** | M | After alignment, plot positional deviation along the matched sequence and link peaks back to the model. This turns a single RMSD number into a useful explanation of where conformations differ. |
| 4.3 | **Conserved-residue mapping** | L | Accept a FASTA alignment, calculate conservation or entropy per column, and map those scores onto the structure. Clearly distinguish unresolved positions and alignment gaps. |
| 4.4 | **Mutation impact sketcher** | L | Replace a residue with a chosen amino acid using a small rotamer library, rank conformers by local clashes, and show the best few candidates as previews. Label the result as a geometric hypothesis rather than an energy calculation. |
| 4.5 | **Domain-motion explorer** | L | Given two aligned conformations, estimate rigid residue clusters and visualize hinge regions and motion vectors. Start with a simple sliding-window displacement analysis before attempting sophisticated normal-mode methods. |

---

## 5. Guided exploration & presentation

| # | Idea | Size | Notes |
|---|---|---|---|
| 5.1 | **Scene annotations** | M | Add persistent labels and arrows anchored to atoms or residues. Each annotation should support a title, short note, placement offset, and optional leader line. |
| 5.2 | **Guided structure tour** | L | Arrange named viewpoints and annotations into ordered steps with next/previous navigation. A tour can explain an active site or conformational change without requiring the audience to operate the viewer. |
| 5.3 | **Structure bookmarks** | S | Save several named camera-and-focus positions inside the current workspace, such as “whole complex,” “binding pocket,” and “mutation site.” Show small preview thumbnails for quick return. |
| 5.4 | **Scale bar** | S | Add a screen-space Ångström scale that updates with zoom and camera projection. It should choose readable 1/2/5 × 10ⁿ intervals and remain unobtrusive in captures. **✅ done (2026-08-08)** — `.scale-bar` bottom-right of the canvas; `updateScaleBar()` in the rAF loop measures px/Å at the orbit target and labels a ~90 px 1/2/5×10ⁿ interval (verified: 50 Å @ 83px → 102px after zooming in). |
| 5.5 | **Label collision avoidance** | M | Lay out visible annotations in screen space so labels do not stack on top of one another or cover their anchors. Recalculate after camera movement settles rather than on every frame. |

---

## 6. Workflow & local data management

| # | Idea | Size | Notes |
|---|---|---|---|
| 6.1 | **Recent-structure history** | S | Keep a local list of recently opened IDs and files with timestamps and basic metadata. Allow users to rename entries, pin important ones, and clear the history. |
| 6.2 | **Multi-file comparison tray** | M | Let users stage several structures in a lightweight tray before choosing which two to compare or inspect. Show molecule name, chain count, residue count, and experimental method for each staged item. |
| 6.3 | **Command palette** | M | Provide a searchable palette for actions, structures, chains, annotations, and analysis tools. It gives experienced users a fast path without adding permanent controls for every advanced feature. |
| 6.4 | **Undo/redo for viewer edits** | M | Record reversible actions such as annotation changes, measurement placement, mutation previews, and bookmark edits. Keep transient camera motion out of the history so it remains meaningful. |
| 6.5 | **Analysis report export** | M | Produce a compact HTML or Markdown report containing structure provenance, calculated metrics, selected validation findings, measurements, and annotated snapshots. Keep the raw values alongside the prose for reproducibility. |

---

## Suggested first slice

For a cohesive first release from this backlog:

1. **1.1 Distance, angle, and dihedral tools** — a foundational inspection workflow.
2. **2.3 Missing-residue and chain-break markers** — small, scientifically important, and immediately visible.
3. **3.6 Citation and provenance card** — adds trustworthy context with modest implementation cost.
4. **5.1 Scene annotations** + **5.3 Structure bookmarks** — together they turn exploration into something users can organize and explain.
5. **1.2 Ramachandran plot** — the first deeper analysis view and a good foundation for linked 2D/3D interactions.
