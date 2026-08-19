# Corpus snapshot

What the parsers and geometry builders currently believe about each of the ten
structures in [`src/lib/corpus.ts`](../src/lib/corpus.ts). Regenerate with:

```bash
npm run snapshot
```

This file is committed on purpose. It is not a set of assertions about what is
*correct* — nothing here has been checked against another program yet, which is
what backlog3 2.2–2.5 are for. It is a record of what the code does today, so
that a change to any of it has to be acknowledged in review instead of landing
silently.

## Composition

| Structure | Format | Chains | Residues | Atoms | Ligand | Water | Bonds |
|---|---|--:|--:|--:|--:|--:|--:|
| `1AON` | PDB | 21 | 8,015 | 58,674 | 196 | 0 | 59,087 |
| `1PRC` | PDB | 4 | 1,186 | 9,337 | 750 | 201 | 9,643 |
| `1UBQ` | PDB | 1 | 76 | 602 | 0 | 58 | 608 |
| `4HHB` | PDB | 4 | 574 | 4,384 | 174 | 221 | 4,475 |
| `1CRN` | PDB | 1 | 46 | 327 | 0 | 0 | 334 |
| `1L2Y` | PDB | 1 | 20 | 304 | 0 | 0 | 160 |
| `12E8` | PDB | 4 | 870 | 6,662 | 0 | 767 | 6,820 |
| `10JV` | mmCIF | 4 | 1,442 | 22,230 | 354 | 75 | 11,629 |
| `1BNA` | PDB | 2 | 24 | 486 | 0 | 80 | 544 |
| `1EHZ` | PDB | 1 | 62 | 1,329 | 332 | 160 | 1,476 |

## What had to be guessed

Both columns are the provenance record the parsers now carry (backlog3 1.6).

| Structure | Secondary structure | Helix | Sheet | Coil | Elements guessed |
|---|---|--:|--:|--:|--:|
| `1AON` | from file | 48% | 14% | 39% | 0 / 58,870 |
| `1PRC` | from file | 57% | 1% | 42% | 0 / 10,288 |
| `1UBQ` | from file | 21% | 0% | 79% | 0 / 660 |
| `4HHB` | from file | 78% | 0% | 22% | 0 / 4,779 |
| `1CRN` | from file | 46% | 0% | 54% | 0 / 327 |
| `1L2Y` | from file | 75% | 0% | 25% | 0 / 304 |
| `12E8` | from file | 7% | 28% | 64% | 0 / 7,429 |
| `10JV` | from file | 45% | 23% | 32% | 0 / 22,659 |
| `1BNA` | **estimated** | 0% | 0% | 100% | 0 / 566 |
| `1EHZ` | **estimated** | 0% | 0% | 100% | 0 / 1,821 |

## Geometry and surface

`Area` is the summed triangle area of the Gaussian molecular surface — not a
solvent-accessible area, and not yet checked against freesasa (backlog3 2.4).
It is here because it moves whenever the surface builder changes.

| Structure | Rg (Å) | Max radius (Å) | B-factor min/mean/max | Grid (Å) | Triangles | Area (Å²) |
|---|--:|--:|---|--:|--:|--:|
| `1AON` | 68.5 | 115.38 | 2.09 / 59.66 / 100.09 | 1.71 | 277,988 | 268,805 |
| `1PRC` | 36.49 | 76.1 | 0 / 19.31 / 79.44 | 1.05 | 114,472 | 42,159 |
| `1UBQ` | 11.73 | 25.74 | 3.51 / 10.58 / 36.19 | 0.60 | 33,392 | 3,980 |
| `4HHB` | 23.58 | 35.79 | 7.27 / 20.23 / 76.16 | 0.63 | 165,020 | 21,803 |
| `1CRN` | 9.67 | 15.89 | 3.38 / 5.81 / 10.8 | 0.59 | 20,440 | 2,408 |
| `1L2Y` | 7.22 | 13.24 | 0 / 0 / 0 | 0.59 | 12,140 | 1,440 |
| `12E8` | 35.89 | 56.09 | 2 / 14.4 / 60.15 | 0.97 | 104,952 | 33,202 |
| `10JV` | 35.23 | 55.93 | 25.23 / 51.56 / 146.18 | 0.90 | 172,160 | 46,035 |
| `1BNA` | 13.14 | 22.79 | 29.89 / 37.37 / 46.57 | 0.60 | 32,212 | 3,813 |
| `1EHZ` | 22.38 | 48.95 | 28.96 / 49.25 / 100.13 | 0.67 | 70,472 | 10,643 |

## Cost

Wall-clock on the machine that last regenerated this file, so treat the numbers
as relative to each other rather than absolute. Everything here runs
synchronously on the main thread in the browser, which is what backlog 6.2 is
about — and the parse column is why the default structure takes a visible
moment to appear.

| Structure | Parse | Bonds | Surface |
|---|--:|--:|--:|
| `1AON` | 92 ms | 64 ms | 335 ms |
| `1PRC` | 16 ms | 18 ms | 197 ms |
| `1UBQ` | 1 ms | 1 ms | 65 ms |
| `4HHB` | 3 ms | 4 ms | 277 ms |
| `1CRN` | 0 ms | 0 ms | 53 ms |
| `1L2Y` | 3 ms | 0 ms | 15 ms |
| `12E8` | 8 ms | 6 ms | 154 ms |
| `10JV` | 107 ms | 11 ms | 254 ms |
| `1BNA` | 1 ms | 1 ms | 46 ms |
| `1EHZ` | 3 ms | 3 ms | 96 ms |

## Known-bad entries

Three of the ten are in the corpus because the viewer handles them *badly*, and
their numbers should be read as a description of the bug rather than of the
structure. `1BNA` and `1EHZ` are nucleic acids, which the cartoon builder cannot
draw at all (backlog 6.4) — their residue counts are real but nothing reaches
the screen. `1AON` is the size ceiling, and is the current default precisely so
that its cost is felt rather than filed.
