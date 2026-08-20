# Corpus snapshot

What the parsers and geometry builders currently believe about each structure in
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

| Structure | Format | Chains (kind) | Residues | Nucleic residues | Atoms | Ligand | Water | Base pairs | Bonds |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `1AON` | PDB | 21 (A:protein, B:protein, C:protein, D:protein, E:protein, F:protein, G:protein, H:protein, I:protein, J:protein, K:protein, L:protein, M:protein, N:protein, O:protein, P:protein, Q:protein, R:protein, S:protein, T:protein, U:protein) | 8,015 | 0 | 58,674 | 196 | 0 | 0 | 59,087 |
| `1PRC` | PDB | 4 (C:protein, L:protein, M:protein, H:protein) | 1,186 | 0 | 9,337 | 750 | 201 | 0 | 9,643 |
| `1UBQ` | PDB | 1 (A:protein) | 76 | 0 | 602 | 0 | 58 | 0 | 608 |
| `4HHB` | PDB | 4 (A:protein, B:protein, C:protein, D:protein) | 574 | 0 | 4,384 | 174 | 221 | 0 | 4,475 |
| `1CRN` | PDB | 1 (A:protein) | 46 | 0 | 327 | 0 | 0 | 0 | 334 |
| `1L2Y` | PDB | 1 (A:protein) | 20 | 0 | 304 | 0 | 0 | 0 | 160 |
| `12E8` | PDB | 4 (L:protein, H:protein, M:protein, P:protein) | 870 | 0 | 6,662 | 0 | 767 | 0 | 6,820 |
| `10JV` | mmCIF | 4 (A:protein, B:protein, C:protein, D:protein) | 1,442 | 0 | 22,230 | 354 | 75 | 0 | 11,629 |
| `1BNA` | PDB | 2 (A:nucleic, B:nucleic) | 24 | 24 | 486 | 0 | 80 | 12 | 544 |
| `1EHZ` | PDB | 1 (A:nucleic) | 76 | 76 | 1,652 | 9 | 160 | 22 | 1,845 |
| `1AAY` | PDB | 3 (B:nucleic, C:nucleic, A:protein) | 107 | 22 | 1,157 | 3 | 148 | 10 | 1,226 |

## What had to be guessed

The chain kind, nucleic count, promotion count, and base-pair count are derived from the same parser and geometric heuristics used by the viewer. `not-applicable` means the structure has no protein chain, so protein secondary structure was not a meaningful quantity to estimate.

| Structure | Secondary structure | Helix | Sheet | Coil | Elements guessed | HETATM promoted |
|---|---|--:|--:|--:|--:|--:|
| `1AON` | from file | 48% | 14% | 38% | 0 / 58,870 | 0 |
| `1PRC` | from file | 57% | 7% | 36% | 0 / 10,288 | 0 |
| `1UBQ` | from file | 21% | 43% | 36% | 0 / 660 | 0 |
| `4HHB` | from file | 78% | 0% | 22% | 0 / 4,779 | 0 |
| `1CRN` | from file | 46% | 17% | 37% | 0 / 327 | 0 |
| `1L2Y` | from file | 75% | 0% | 25% | 0 / 304 | 0 |
| `12E8` | from file | 7% | 47% | 46% | 0 / 7,429 | 0 |
| `10JV` | from file | 45% | 23% | 32% | 0 / 22,659 | 0 |
| `1BNA` | n/a | — | — | — | 0 / 566 | 0 |
| `1EHZ` | n/a | — | — | — | 0 / 1,821 | 14 |
| `1AAY` | from file | 33% | 11% | 56% | 0 / 1,330 | 0 |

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
| `1EHZ` | 23.05 | 51.15 | 28.96 / 50.72 / 100.13 | 0.69 | 66,336 | 10,769 |
| `1AAY` | 15.78 | 29.03 | 15.11 / 27.49 / 51.66 | 0.59 | 60,968 | 7,172 |

## Cost

Wall-clock on the machine that last regenerated this file, so treat the numbers
as relative to each other rather than absolute. Everything here runs
synchronously on the main thread in the browser, which is what backlog 6.2 is
about — and the parse column is why the default structure takes a visible
moment to appear.

Timings are deliberately excluded from `--check`: they move with the machine.
They are recorded because scale is the thing this table is for. Base pairs is
here because it did not used to be: detection was an all-pairs scan that also
re-fitted a base plane inside the inner loop, which no fixture is large enough
to expose — the corpus tops out at 76 nucleotides, and a 4,700-nucleotide
ribosome took ~18 s. If this column ever grows faster than the nucleotide
count, the spatial hash in `detectBasePairs` has been lost again.

| Structure | Parse | Bonds | Base pairs | Surface |
|---|--:|--:|--:|--:|
| `1AON` | 94 ms | 62 ms | 0 ms | 309 ms |
| `1PRC` | 16 ms | 19 ms | 0 ms | 178 ms |
| `1UBQ` | 3 ms | 1 ms | 0 ms | 63 ms |
| `4HHB` | 4 ms | 3 ms | 0 ms | 249 ms |
| `1CRN` | 0 ms | 0 ms | 0 ms | 47 ms |
| `1L2Y` | 3 ms | 0 ms | 0 ms | 15 ms |
| `12E8` | 6 ms | 5 ms | 0 ms | 147 ms |
| `10JV` | 128 ms | 10 ms | 0 ms | 253 ms |
| `1BNA` | 1 ms | 1 ms | 1 ms | 45 ms |
| `1EHZ` | 3 ms | 5 ms | 1 ms | 113 ms |
| `1AAY` | 2 ms | 1 ms | 0 ms | 89 ms |

## Structure notes

`1AAY` is the mixed protein–DNA entry and exercises the chain split. `1AON` is
the size ceiling, and is the current default precisely so that its cost is felt
rather than filed.
