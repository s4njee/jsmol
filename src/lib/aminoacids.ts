/*
 * aminoacids.ts — the 20 standard amino acids as SMILES strings, so the
 * click-to-inspect panel can render a 2D chemical structure (via smiles-drawer).
 * All are the neutral L-form (except glycine, which has no stereocentre);
 * proline is written as its cyclic backbone.
 *
 * The atom order within a SMILES string drives smiles-drawer's layout, so a few
 * residues are written in a non-obvious but equivalent order (see LEU/ASN/ASP)
 * to keep the side chain from folding back over the backbone carboxyl. Don't
 * "normalise" those to `C(=O)O` — it reintroduces the collision.
 */
export interface AminoAcid {
  /** Full name, e.g. "Glycine". */
  name: string;
  /** One-letter code. */
  one: string;
  /** SMILES for the neutral form. */
  smiles: string;
}

export const AMINO_ACIDS: Record<string, AminoAcid> = {
  GLY: { name: 'Glycine', one: 'G', smiles: 'NCC(=O)O' },
  ALA: { name: 'Alanine', one: 'A', smiles: 'N[C@@H](C)C(=O)O' },
  VAL: { name: 'Valine', one: 'V', smiles: 'N[C@@H](C(C)C)C(=O)O' },
  // C(O)=O (not C(=O)O): swings the isobutyl arm out to the right, clear of the
  // carboxyl, instead of folding it back under the OH.
  LEU: { name: 'Leucine', one: 'L', smiles: 'N[C@@H](CC(C)C)C(O)=O' },
  ILE: { name: 'Isoleucine', one: 'I', smiles: 'N[C@@H]([C@@H](C)CC)C(=O)O' },
  MET: { name: 'Methionine', one: 'M', smiles: 'N[C@@H](CCSC)C(=O)O' },
  SER: { name: 'Serine', one: 'S', smiles: 'N[C@@H](CO)C(=O)O' },
  THR: { name: 'Threonine', one: 'T', smiles: 'N[C@@H]([C@@H](O)C)C(=O)O' },
  CYS: { name: 'Cysteine', one: 'C', smiles: 'N[C@@H](CS)C(=O)O' },
  PRO: { name: 'Proline', one: 'P', smiles: 'O=C(O)C1CCCN1' },
  PHE: { name: 'Phenylalanine', one: 'F', smiles: 'N[C@@H](Cc1ccccc1)C(=O)O' },
  TYR: { name: 'Tyrosine', one: 'Y', smiles: 'N[C@@H](Cc1ccc(O)cc1)C(=O)O' },
  TRP: { name: 'Tryptophan', one: 'W', smiles: 'N[C@@H](Cc1c[nH]c2ccccc12)C(=O)O' },
  // Same C(O)=O trick, plus CC(=O)N over CC(N)=O so the amide's NH2 hangs to the
  // right; the old order dropped it straight onto the carboxyl's OH label.
  ASN: { name: 'Asparagine', one: 'N', smiles: 'N[C@@H](CC(=O)N)C(O)=O' },
  GLN: { name: 'Glutamine', one: 'Q', smiles: 'N[C@@H](CCC(N)=O)C(=O)O' },
  // As ASN — the side-chain acid needs the same treatment to clear the backbone one.
  ASP: { name: 'Aspartic acid', one: 'D', smiles: 'N[C@@H](CC(=O)O)C(O)=O' },
  GLU: { name: 'Glutamic acid', one: 'E', smiles: 'N[C@@H](CCC(O)=O)C(=O)O' },
  LYS: { name: 'Lysine', one: 'K', smiles: 'N[C@@H](CCCCN)C(=O)O' },
  ARG: { name: 'Arginine', one: 'R', smiles: 'N[C@@H](CCCNC(=N)N)C(=O)O' },
  HIS: { name: 'Histidine', one: 'H', smiles: 'N[C@@H](Cc1cnc[nH]1)C(=O)O' },
};

/** Look up a standard amino acid by its 3-letter PDB residue name. */
export function aminoAcidFor(resName: string): AminoAcid | null {
  return AMINO_ACIDS[resName.trim().toUpperCase()] ?? null;
}

/** Structural slice of the smiles-drawer graph needed to orient the diagram. */
export interface RChainGraph {
  vertices: Array<{
    id: number;
    value: { element: string };
    position: { x: number; y: number };
    neighbours: number[];
  }>;
}

/** Direction from Cα to the R-substructure centroid, in graph coordinates. */
export interface RChainVec {
  dx: number;
  dy: number;
  /** Number of atoms in the R-substructure (0 = no R branch, e.g. glycine). */
  count: number;
}

/**
 * Direction (Cα → R-substructure centroid) for a standard amino-acid graph.
 * Walks the graph: finds the carboxyl carbon (a carbon bonded to two oxygens),
 * the α-carbon next to it, then everything reachable from Cα without touching
 * the backbone (Cα, carboxyl carbon + its oxygens, Cα's amine nitrogen).
 * Returns null when the graph doesn't match the pattern.
 */
export function rChainDirection(graph: RChainGraph): RChainVec | null {
  const vs = graph.vertices;
  if (!vs || vs.length < 3) return null;

  // Cα = the carbon bonded to an amine nitrogen whose neighbours include a
  // carboxyl carbon (a carbon with ≥2 oxygens). This is the backbone Cα, so
  // side-chain carboxyls (Asp/Glu) are never mistaken for the backbone one.
  let ca = -1;
  let cc = -1;
  for (let i = 0; i < vs.length; i++) {
    const v = vs[i];
    if (v.value.element !== 'C') continue;
    let hasN = false;
    for (const n of v.neighbours) if (vs[n].value.element === 'N') hasN = true;
    if (!hasN) continue;
    for (const n of v.neighbours) {
      const w = vs[n];
      if (w.value.element !== 'C') continue;
      let o = 0;
      for (const m of w.neighbours) if (vs[m].value.element === 'O') o++;
      if (o >= 2) {
        ca = i;
        cc = n;
        break;
      }
    }
    if (ca >= 0) break;
  }
  if (ca < 0) return null;

  // Backbone: Cα, the carboxyl carbon + its oxygens, and Cα's amine nitrogen.
  const backbone = new Set<number>([ca, cc]);
  for (const n of vs[cc].neighbours) backbone.add(n);
  for (const n of vs[ca].neighbours) if (vs[n].value.element === 'N') backbone.add(n);

  // R-substructure: BFS from Cα's non-backbone neighbours, stopping at
  // backbone. Hydrogens are skipped — the drawer emits the α-hydrogen as a
  // real vertex (placed symmetrically opposite the side chain), and it is not
  // part of R; side-chain hydrogens are drawn as labels, not vertices.
  const seen = new Set<number>();
  const stack: number[] = [];
  for (const n of vs[ca].neighbours) if (!backbone.has(n)) stack.push(n);
  let count = 0;
  let sx = 0;
  let sy = 0;
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id) || backbone.has(id)) continue;
    seen.add(id);
    if (vs[id].value.element === 'H') continue;
    sx += vs[id].position.x;
    sy += vs[id].position.y;
    count++;
    for (const n of vs[id].neighbours) if (!seen.has(n) && !backbone.has(n)) stack.push(n);
  }
  if (!count) return null;

  const dx = sx / count - vs[ca].position.x;
  const dy = sy / count - vs[ca].position.y;
  if (Math.hypot(dx, dy) < 1e-6) return null;
  return { dx, dy, count };
}

/**
 * Rotation (degrees, clockwise in SVG space) that swings the side-chain (R)
 * of a standard amino-acid diagram to point straight down. Compute it from
 * the graph the drawer actually positioned (drawer.preprocessor.graph), then
 * rotate the drawn SVG by the result. Returns 0 for glycine (no R branch) or
 * unrecognisable graphs.
 */
export function rChainRotationAngle(graph: RChainGraph): number {
  const v = rChainDirection(graph);
  if (!v) return 0;
  // Rotate (dx, dy) onto +Y (screen-down) in SVG's rotate() convention:
  // a point (x,y) maps to (x·cosθ − y·sinθ, x·sinθ + y·cosθ); solving for
  // (dx,dy) → (0,1) gives θ = atan2(dx, dy).
  return (Math.atan2(v.dx, v.dy) * 180) / Math.PI;
}
