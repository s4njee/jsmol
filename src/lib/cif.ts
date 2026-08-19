/*
 * cif.ts — minimal mmCIF / PDBx parser (backlog 1.1).
 *
 * mmCIF is the only format for post-2019 depositions and anything with more
 * than 62 chains or 99 999 atoms, so the PDB-text path has a hard ceiling.
 * This reads just enough of the STAR syntax to build the same Protein model as
 * pdb.ts: the `_atom_site` loop, `_struct_conf` / `_struct_sheet_range`
 * secondary structure, and a handful of metadata categories. Values that are
 * `?` (unknown) or `.` (inapplicable) are treated as missing. Only the first
 * MODEL / altLoc conformer is kept, matching the PDB parser.
 */

import type { Atom, Protein, Residue, SsCode } from './pdb';
import { assignSSByGeometry, elementFromName, finalizeResidueKinds, promoteInlineHetResidues } from './pdb';

interface CifLoop {
  category: string;
  columns: string[];
  rows: string[][];
}

interface CifFile {
  loops: CifLoop[];
  singles: Map<string, string>;
}

/** Parse a CIF file into its loops (category tables) and single key-values. */
export function parseCifFile(text: string): CifFile {
  const lines = text.split(/\r?\n/);
  const n = lines.length;
  const loops: CifLoop[] = [];
  const singles = new Map<string, string>();
  let i = 0;

  /**
   * Consume a `;`-delimited multi-line text value whose opening `;` starts
   * `line`. Per the STAR spec the value runs until a subsequent line that
   * *starts* with `;` (the closing delimiter) — a `;` in the middle of a text
   * line is content, not a terminator.
   */
  const readMultiline = (line: string): string => {
    let buf = line.slice(1); // text after the opening ';'
    while (i + 1 < n) {
      i++;
      const next = lines[i];
      if (/^\s*;/.test(next)) break;
      buf += '\n' + next;
    }
    return buf;
  };

  /** Split a data line into bare/quoted values (quotes may contain spaces). */
  const splitValues = (line: string): string[] => {
    const out: string[] = [];
    let s = line;
    while (s) {
      s = s.replace(/^\s+/, '');
      if (!s) break;
      const c = s[0];
      if (c === "'" || c === '"') {
        const end = s.indexOf(c, 1);
        if (end < 0) {
          out.push(s.slice(1));
          break;
        }
        out.push(s.slice(1, end));
        s = s.slice(end + 1);
      } else {
        const m = s.match(/^\S+/);
        const tok = m ? m[0] : '';
        out.push(tok);
        s = s.slice(tok.length);
      }
    }
    return out;
  };

  while (i < n) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      i++;
      continue;
    }

    if (trimmed === 'loop_') {
      i++;
      const headers: string[] = [];
      while (i < n && lines[i].trim().startsWith('_')) {
        headers.push(lines[i].trim());
        i++;
      }
      if (!headers.length) continue;
      const rows: string[][] = [];
      while (i < n) {
        const rowLine = lines[i].trim();
        if (!rowLine || rowLine.startsWith('_') || rowLine.startsWith('#') || rowLine.startsWith('loop_') || rowLine.startsWith('data_')) {
          break;
        }
        rows.push(rowLine.startsWith(';') ? [readMultiline(rowLine)] : splitValues(rowLine));
        i++;
      }
      loops.push({ category: headers[0].split('.')[0], columns: headers, rows });
      continue;
    }

    if (trimmed.startsWith('_')) {
      const space = raw.indexOf(' ');
      const key = space > 0 ? raw.slice(0, space).trim() : trimmed;
      const rest = space > 0 ? raw.slice(space).replace(/^\s+/, '') : '';
      let value = rest;
      if (rest.startsWith(';')) value = readMultiline(rest);
      else value = splitValues(rest)[0] ?? '';
      singles.set(key, value.trim());
      i++;
      continue;
    }

    i++; // stray data outside a loop — ignore
  }

  return { loops, singles };
}

const MISSING = (v: string | undefined): boolean => v == null || v === '?' || v === '.';

export function parseCif(text: string, id?: string): Protein {
  const { loops, singles } = parseCifFile(text);

  const protein: Protein = {
    id: (id ?? '').toUpperCase(),
    title: singles.get('_struct.title') ?? '',
    name: '',
    method: '',
    resolution: '',
    depositionDate: singles.get('_pdbx_database_status.recvd_initial_deposition_date') ?? '',
    chains: [],
    hetAtoms: [],
    provenance: { ssSource: 'records', elementsInferred: 0, elementsTotal: 0, hetPromoted: 0 },
  };

  // Molecule name from the first polymer entity's description.
  const entityLoop = loops.find((l) => l.category === '_entity');
  if (entityLoop) {
    const cn = entityLoop.columns.indexOf('_entity.pdbx_description');
    const ct = entityLoop.columns.indexOf('_entity.type');
    for (const row of entityLoop.rows) {
      const type = ct >= 0 ? (row[ct] ?? '') : '';
      const desc = cn >= 0 ? row[cn] : '';
      if (!protein.name && !MISSING(desc) && (type === 'polymer' || !MISSING(type))) {
        protein.name = desc.replace(/\s+/g, ' ').trim();
        if (type === 'polymer') break;
      }
    }
  }

  // Experimental method (a single key-value) + resolution.
  const method = singles.get('_exptl.method');
  if (method && !MISSING(method)) protein.method = method.replace(/\s+/g, ' ').trim();
  const res = singles.get('_refine.ls_d_res_high');
  if (res && !MISSING(res)) protein.resolution = `${res} Å`;

  // Secondary-structure ranges.
  const ranges: Array<{ chain: string; start: number; end: number; ss: SsCode }> = [];
  const conf = loops.find((l) => l.category === '_struct_conf');
  if (conf) {
    const cType = conf.columns.indexOf('_struct_conf.conf_type_id');
    const cBc = conf.columns.indexOf('_struct_conf.beg_auth_asym_id');
    const cBs = conf.columns.indexOf('_struct_conf.beg_auth_seq_id');
    const cEs = conf.columns.indexOf('_struct_conf.end_auth_seq_id');
    for (const row of conf.rows) {
      if (!(row[cType] ?? '').toUpperCase().startsWith('HELX')) continue;
      const start = parseInt(row[cBs] ?? '', 10);
      const end = parseInt(row[cEs] ?? '', 10);
      if (Number.isFinite(start) && Number.isFinite(end)) ranges.push({ chain: row[cBc] ?? '', start, end, ss: 'H' });
    }
  }
  const sheet = loops.find((l) => l.category === '_struct_sheet_range');
  if (sheet) {
    const cBc = sheet.columns.indexOf('_struct_sheet_range.beg_auth_asym_id');
    const cBs = sheet.columns.indexOf('_struct_sheet_range.beg_auth_seq_id');
    const cEs = sheet.columns.indexOf('_struct_sheet_range.end_auth_seq_id');
    for (const row of sheet.rows) {
      const start = parseInt(row[cBs] ?? '', 10);
      const end = parseInt(row[cEs] ?? '', 10);
      if (Number.isFinite(start) && Number.isFinite(end)) ranges.push({ chain: row[cBc] ?? '', start, end, ss: 'S' });
    }
  }

  // Atoms from the _atom_site loop.
  const atomLoop = loops.find((l) => l.category === '_atom_site');
  if (!atomLoop) throw new Error('No _atom_site loop — this does not look like an mmCIF file.');
  const col = (name: string) => atomLoop.columns.indexOf(name);
  const cGroup = col('_atom_site.group_PDB');
  const cType = col('_atom_site.type_symbol');
  const cName = col('_atom_site.auth_atom_id');
  const cNameL = col('_atom_site.label_atom_id');
  const cResName = col('_atom_site.auth_comp_id');
  const cResNameL = col('_atom_site.label_comp_id');
  const cChain = col('_atom_site.auth_asym_id');
  const cChainL = col('_atom_site.label_asym_id');
  const cSeq = col('_atom_site.auth_seq_id');
  const cSeqL = col('_atom_site.label_seq_id');
  const cICode = col('_atom_site.pdbx_PDB_ins_code');
  const cAlt = col('_atom_site.label_alt_id');
  const cX = col('_atom_site.Cartn_x');
  const cY = col('_atom_site.Cartn_y');
  const cZ = col('_atom_site.Cartn_z');
  const cOcc = col('_atom_site.occupancy');
  const cB = col('_atom_site.B_iso_or_equiv');
  const cSerial = col('_atom_site.id');
  const cModel = col('_atom_site.pdbx_PDB_model_num');

  const chainMap = new Map<string, Map<string, Residue>>();
  const chainOrder: string[] = [];
  let atomsSeen = false;
  let elementsInferred = 0;
  let elementsTotal = 0;

  for (const row of atomLoop.rows) {
    const model = row[cModel] ?? '1';
    if (model !== '1' && model !== '1.0') continue; // first model only
    const group = row[cGroup] ?? '';
    if (group === 'ATOM' || group === 'HETATM') atomsSeen = true;

    const x = parseFloat(row[cX] ?? '');
    const y = parseFloat(row[cY] ?? '');
    const z = parseFloat(row[cZ] ?? '');
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;

    const alt = row[cAlt] ?? '';
    if (alt && alt !== '.' && alt !== '?' && alt !== 'A') continue; // first conformer only

    const het = group === 'HETATM';
    const name = !MISSING(row[cName]) ? row[cName] : (row[cNameL] ?? '');
    const resName = !MISSING(row[cResName]) ? row[cResName] : (row[cResNameL] ?? '');
    const chain = !MISSING(row[cChain]) ? row[cChain] : (row[cChainL] ?? ' ');
    const resSeqRaw = !MISSING(row[cSeq]) ? row[cSeq] : row[cSeqL];
    const resSeq = parseInt(resSeqRaw ?? '', 10);
    if (!Number.isFinite(resSeq)) continue;
    const iCode = !MISSING(row[cICode]) ? row[cICode] : '';

    const atom: Atom = {
      serial: parseInt(row[cSerial] ?? '', 10) || 0,
      name,
      altLoc: alt,
      resName,
      chain,
      resSeq,
      iCode,
      x,
      y,
      z,
      occupancy: parseFloat(row[cOcc] ?? '') || 0,
      bFactor: parseFloat(row[cB] ?? '') || 0,
      // `.` / `?` are mmCIF's "not given" — reading them literally would make
      // the element a punctuation mark rather than an empty string, and the
      // name fallback would never run.
      element: !MISSING(row[cType]) ? (row[cType] as string) : '',
      het,
    };
    elementsTotal++;
    if (!atom.element) {
      atom.element = elementFromName(atom.name);
      if (atom.element) elementsInferred++;
    }

    if (het) {
      protein.hetAtoms.push(atom);
      continue;
    }

    let resMap = chainMap.get(chain);
    if (!resMap) {
      resMap = new Map();
      chainMap.set(chain, resMap);
      chainOrder.push(chain);
    }
    const key = `${resSeq}:${iCode}`;
    let res = resMap.get(key);
    if (!res) {
      res = { chain, num: resSeq, name: resName, ss: '', atoms: [], ca: null, kind: 'other', anchor: null, c1: null, iCode };
      resMap.set(key, res);
    }
    res.atoms.push(atom);
    if (atom.name === 'CA' && !res.ca) res.ca = atom;
  }

  if (!atomsSeen) throw new Error('No ATOM/HETATM records — this does not look like an mmCIF file.');

  for (const cid of chainOrder) {
    const residues = [...chainMap.get(cid)!.values()].sort((a, b) => a.num - b.num);
    protein.chains.push({ id: cid, residues, kind: 'other' });
  }

  protein.provenance.hetPromoted = promoteInlineHetResidues(protein);
  finalizeResidueKinds(protein.chains);

  const hasProteinChain = protein.chains.some((c) => c.kind === 'protein');
  if (!hasProteinChain) {
    protein.provenance.ssSource = 'not-applicable';
  } else if (ranges.length > 0) {
    protein.provenance.ssSource = 'records';
    for (const chain of protein.chains) {
      for (const res of chain.residues) {
        for (const r of ranges) {
          if (r.chain === chain.id && res.num >= r.start && res.num <= r.end) {
            res.ss = r.ss;
            break;
          }
        }
      }
    }
  } else {
    protein.provenance.ssSource = 'estimated';
    assignSSByGeometry(protein.chains);
  }
  for (const chain of protein.chains) {
    for (const res of chain.residues) if (!res.ss) res.ss = 'C';
  }

  protein.provenance.elementsInferred = elementsInferred;
  protein.provenance.elementsTotal = elementsTotal;

  return protein;
}
