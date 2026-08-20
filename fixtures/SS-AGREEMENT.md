# Secondary structure: how right is it?

Per-residue comparison of the viewer's helix/strand/coil assignment against a
cached reference (see `scripts/ss-reference.mjs`). Regenerate with:

```bash
npm run ss-agreement
```

**Shipped** is what a user actually sees: the depositor's HELIX/SHEET records
where the file has them, the kappa-angle guess where it does not.
**Kappa** forces the geometric fallback onto every structure, which is the only
way to measure the fallback on more than the two files that happen to lack
records.

## Summary

- **12,229 residues** across **8 structures**.
- Shipped assignment agrees with the reference **92%** of the time.
- The kappa fallback agrees **61.3%** of the time.
- Of the **4,204** residues the reference calls coil away from a chain end,
  kappa calls **4,204 (100%)** helix or strand.

## Per structure

| Structure | SS source | Residues | Shipped | Kappa | Interior coil called structured |
|---|---|--:|--:|--:|--:|
| `1AON` | records | 8,015 | 94.9% | 62.6% | 100% |
| `1PRC` | records | 1,186 | 86.6% | 53.2% | 100% |
| `1UBQ` | records | 76 | 77.6% | 55.3% | 100% |
| `4HHB` | records | 574 | 82.4% | 74.2% | 100% |
| `1CRN` | records | 46 | 80.4% | 56.5% | 100% |
| `1L2Y` | records | 20 | 65% | 50% | 100% |
| `12E8` | records | 870 | 88.3% | 58.5% | 100% |
| `10JV` | records | 1,442 | 88.3% | 58.5% | 100% |

## Where each one goes wrong

Rows are the reference, columns are what the viewer said. A perfect assignment
would put every residue on the diagonal.

### Shipped (what users see)

| | said H | said S | said C |
|---|--:|--:|--:|
| reference H | 5,309 | 2 | 197 |
| reference S | 5 | 1,992 | 346 |
| reference C | 408 | 17 | 3,953 |

### Kappa fallback, forced onto every structure

| | said H | said S | said C |
|---|--:|--:|--:|
| reference H | 5,179 | 329 | 0 |
| reference S | 21 | 2,322 | 0 |
| reference C | 1,479 | 2,898 | 1 |

## Caveats

- The reference is PDBe's computed secondary structure, which is DSSP-derived
  rather than a local `mkdssp` run — one step removed from the canonical tool.
  Swapping in real DSSP means changing only `scripts/ss-reference.mjs`.
- Reference coverage is protein chains only. Chains it does not cover (nucleic
  acid, and anything with no protein at all) are excluded from the counts, and
  the two nucleic-acid entries in the corpus drop out entirely.
- Residues are matched on author numbering without insertion codes, which the
  viewer does not carry on `Residue` (backlog 1.9). For an antibody numbered by
  Kabat this can mismatch a handful of positions.
