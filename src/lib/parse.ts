/*
 * parse.ts — parse a structure in whichever format it arrives in (backlog 1.1).
 *
 * The viewer accepts legacy PDB text and mmCIF/PDBx; the format is detected
 * from the content rather than the filename (mmCIF has an `_atom_site.`
 * category). Used by both the RCSB fetch path and local file drops.
 */
import { parsePdb } from './pdb';
import { parseCif } from './cif';
import type { Protein } from './pdb';

export function parseStructure(text: string, id?: string): Protein {
  if (/_atom_site\./.test(text) || /^\s*data_[^\s]+/m.test(text)) return parseCif(text, id);
  return parsePdb(text, id);
}
