/*
 * nucleobases.ts — free nucleobase structures for the residue inspector.
 *
 * These are deliberately the free bases rather than sugar-phosphate fragments:
 * the diagram communicates chemical identity at panel scale, while the 3D view
 * carries the actual nucleotide connectivity. Modified residue names reuse a
 * known parent base; unknown modifications return null rather than displaying a
 * potentially wrong structure.
 */

import { baseLetter } from './colors';

export interface Nucleobase {
  name: string;
  letter: string;
  smiles: string;
  modified: boolean;
}

const NUCLEOBASES: Record<string, Omit<Nucleobase, 'modified'>> = {
  A: { name: 'Adenine', letter: 'A', smiles: 'Nc1ncnc2[nH]cnc12' },
  G: { name: 'Guanine', letter: 'G', smiles: 'Nc1nc2[nH]cnc2c(=O)[nH]1' },
  C: { name: 'Cytosine', letter: 'C', smiles: 'Nc1cc[nH]c(=O)n1' },
  T: { name: 'Thymine', letter: 'T', smiles: 'Cc1c[nH]c(=O)[nH]c1=O' },
  U: { name: 'Uracil', letter: 'U', smiles: 'O=c1cc[nH]c(=O)[nH]1' },
};

const STANDARD_NAMES = new Set([
  'A', 'C', 'G', 'T', 'U', 'DA', 'DC', 'DG', 'DT', 'DU', 'ADE', 'CYT', 'GUA', 'THY', 'URA',
]);

/** Resolve a standard or recognized modified nucleotide to its free-base diagram. */
export function nucleobaseFor(resName: string): Nucleobase | null {
  const name = resName.trim().toUpperCase();
  const letter = baseLetter(name);
  if (!letter) return null;
  const base = NUCLEOBASES[letter];
  return base ? { ...base, modified: !STANDARD_NAMES.has(name) } : null;
}
