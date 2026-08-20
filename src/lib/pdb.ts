/*
 * pdb.ts — minimal legacy PDB (Protein Data Bank) text parser.
 *
 * Reads .pdb / .ent files: polymer ATOM records grouped into chains and
 * residues, HELIX/SHEET secondary structure, and metadata (title, molecule
 * name, method, resolution, deposition date). HETATM records are collected
 * separately so rendering can decide what to show (ligands vs waters).
 * Only the first MODEL is parsed.
 *
 * Field offsets follow the PDB 3.x column specification. Everything is
 * parsed defensively: malformed numbers become 0 and are ignored downstream.
 */

export type SsCode = 'H' | 'S' | 'C' | '';

export interface Atom {
  serial: number;
  name: string;
  altLoc: string;
  resName: string;
  chain: string;
  resSeq: number;
  iCode: string;
  x: number;
  y: number;
  z: number;
  occupancy: number;
  bFactor: number;
  element: string;
  het: boolean;
}

export type ResidueKind = 'protein' | 'nucleic' | 'other';

export interface Residue {
  chain: string;
  num: number;
  name: string;
  ss: SsCode;
  atoms: Atom[];
  ca: Atom | null;
  kind: ResidueKind;
  /** Backbone anchor: Cα for protein, P for nucleic (C3' when P is absent). */
  anchor: Atom | null;
  /** C1' — the glycosidic carbon. Nucleic only. */
  c1: Atom | null;
  iCode: string;
}

export interface Chain {
  id: string;
  residues: Residue[];
  kind: ResidueKind;
}

/**
 * Where the derived parts of the model came from (backlog3 1.6).
 *
 * Both parsers produce guesses in places, and both guesses are invisible once
 * the structure is built: a kappa-angle secondary structure looks exactly as
 * confident on screen as a deposited HELIX record, and an element inferred from
 * a right-justified atom name looks exactly as confident as one read from the
 * element column. This carries that distinction out to the UI so it can be
 * said rather than assumed.
 */
export interface Provenance {
  /** 'records' — the file's own HELIX/SHEET (or _struct_conf); 'estimated' — the kappa fallback; 'not-applicable' — no protein to describe. */
  ssSource: 'records' | 'estimated' | 'not-applicable';
  /** Atoms whose element was inferred from the atom name, not read from the file. */
  elementsInferred: number;
  /** Atoms carrying an element either way — the denominator for the above. */
  elementsTotal: number;
  /** HETATM residues promoted into polymer chains (modified nucleotides). */
  hetPromoted: number;
}

export interface Protein {
  id: string;
  title: string;
  name: string;
  method: string;
  resolution: string;
  depositionDate: string;
  chains: Chain[];
  hetAtoms: Atom[];
  provenance: Provenance;
}

const fnum = (s: string): number => {
  const v = parseFloat(s.trim());
  return Number.isFinite(v) ? v : 0;
};

const fint = (s: string): number => {
  const v = parseInt(s.trim(), 10);
  return Number.isFinite(v) ? v : 0;
};

/**
 * Element fallback for files that omit the element column (cols 77-78).
 * "CA" → C (alpha carbon), "FE" → Fe only when spelled with a lowercase
 * second letter; a right-justified "FE" with no element column is ambiguous
 * and resolves to F. Best effort — the element column is near-universal.
 *
 * Exported so the mmCIF parser uses the same fallback (and counts it the same
 * way) when _atom_site.type_symbol is absent.
 */
export function elementFromName(name: string): string {
  const clean = name.replace(/\d+/g, '').trim();
  if (!clean) return '';
  const first = clean[0];
  const second = clean.length > 1 ? clean[1] : '';
  if (first >= 'a' && first <= 'z') return first.toUpperCase();
  if (second >= 'a' && second <= 'z') return (first + second).toUpperCase();
  return first.toUpperCase();
}

function moleculeName(compndLines: string[]): string {
  const text = compndLines.join(' ');
  const m = text.match(/MOLECULE:\s*([^;]+)/i);
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}

export function classifyResidue(res: Residue): ResidueKind {
  let hasC1 = false;
  let hasCA = false;
  let hasC = false;
  let hasN = false;
  for (const a of res.atoms) {
    const n = a.name;
    if (n === "C1'" || n === 'C1*') hasC1 = true;
    if (n === 'CA') hasCA = true;
    if (n === 'C') hasC = true;
    if (n === 'N') hasN = true;
  }
  if (hasC1) return 'nucleic';
  if (hasCA && hasC && hasN) return 'protein';
  return 'other';
}

export function chainKindFor(residues: Residue[]): ResidueKind {
  if (!residues.length) return 'other';
  let p = 0;
  let n = 0;
  let o = 0;
  for (const r of residues) {
    if (r.kind === 'protein') p++;
    else if (r.kind === 'nucleic') n++;
    else o++;
  }
  const best = Math.max(p, n, o);
  const winners = (p === best ? 1 : 0) + (n === best ? 1 : 0) + (o === best ? 1 : 0);
  if (winners !== 1) return 'other';
  if (p === best) return 'protein';
  if (n === best) return 'nucleic';
  return 'other';
}

export function populateNucleicAnchors(residues: Residue[]): void {
  for (const r of residues) {
    if (r.kind !== 'nucleic') {
      r.anchor = r.ca;
      continue;
    }
    let p: Atom | null = null;
    let c3: Atom | null = null;
    let c1: Atom | null = null;
    for (const a of r.atoms) {
      if (a.name === 'P') p = a;
      else if (a.name === "C3'" || a.name === 'C3*') c3 = a;
      if (a.name === "C1'" || a.name === 'C1*') c1 = a;
    }
    r.c1 = c1;
    r.anchor = p ?? c3 ?? null;
    if (!r.ca) {
      // keep ca null for nucleic; anchor is the positioning handle
    }
  }
}

export function finalizeResidueKinds(chains: Chain[]): void {
  for (const chain of chains) {
    for (const res of chain.residues) {
      res.kind = classifyResidue(res);
    }
    populateNucleicAnchors(chain.residues);
    chain.kind = chainKindFor(chain.residues);
  }
}

/*
 * promoteInlineHetResidues — modified nucleotides deposited as HETATM that
 * are covalently in the backbone (P within 2.0 Å of a chain O3', or O3'
 * within 2.0 Å of a chain P). 2.0 Å matches computeBonds' covalent cutoff
 * (bonds.ts:26) — one heuristic, one constant. No residue-number fallback;
 * numbering is not trustworthy (Kabat insertion codes).
 */
export function promoteInlineHetResidues(protein: Protein): number {
  const isWater = (resName: string) => resName === 'HOH' || resName === 'WAT' || resName === 'DOD';
  const groups = new Map<string, { chain: string; resSeq: number; iCode: string; resName: string; atoms: Atom[] }>();
  for (const a of protein.hetAtoms) {
    if (isWater(a.resName)) continue;
    const key = `${a.chain}:${a.resSeq}:${a.iCode}`;
    let g = groups.get(key);
    if (!g) {
      g = { chain: a.chain, resSeq: a.resSeq, iCode: a.iCode, resName: a.resName, atoms: [] };
      groups.set(key, g);
    }
    g.atoms.push(a);
  }
  const candidates: Array<{ key: string; chain: string; resSeq: number; iCode: string; resName: string; atoms: Atom[] }> = [];
  for (const [key, g] of groups) {
    let hasC1 = false;
    for (const a of g.atoms) if (a.name === "C1'" || a.name === 'C1*') { hasC1 = true; break; }
    if (!hasC1) continue;
    candidates.push({ key, ...g });
  }
  if (!candidates.length) return 0;
  const chainO3: Array<{ x: number; y: number; z: number }> = [];
  const chainP: Array<{ x: number; y: number; z: number }> = [];
  for (const chain of protein.chains) {
    for (const res of chain.residues) {
      for (const a of res.atoms) {
        if (a.name === "O3'" || a.name === 'O3*') chainO3.push(a);
        if (a.name === 'P') chainP.push(a);
      }
    }
  }
  const cutoffSq = 2.0 * 2.0;
  const promotedKeys = new Set<string>();
  for (const cand of candidates) {
    let pAtom: Atom | null = null;
    let o3Atom: Atom | null = null;
    for (const a of cand.atoms) {
      if (a.name === 'P') pAtom = a;
      else if (a.name === "O3'" || a.name === 'O3*') o3Atom = a;
    }
    let doPromote = false;
    if (pAtom) {
      for (const o of chainO3) {
        const dx = pAtom.x - o.x, dy = pAtom.y - o.y, dz = pAtom.z - o.z;
        if (dx * dx + dy * dy + dz * dz <= cutoffSq) { doPromote = true; break; }
      }
    }
    if (!doPromote && o3Atom) {
      for (const p of chainP) {
        const dx = o3Atom.x - p.x, dy = o3Atom.y - p.y, dz = o3Atom.z - p.z;
        if (dx * dx + dy * dy + dz * dz <= cutoffSq) { doPromote = true; break; }
      }
    }
    if (doPromote) promotedKeys.add(cand.key);
  }
  if (!promotedKeys.size) return 0;
  const promotedAtoms = new Set<Atom>();
  for (const cand of candidates) if (promotedKeys.has(cand.key)) for (const a of cand.atoms) promotedAtoms.add(a);
  protein.hetAtoms = protein.hetAtoms.filter((a) => !promotedAtoms.has(a));
  for (const cand of candidates) {
    if (!promotedKeys.has(cand.key)) continue;
    const residue: Residue = {
      chain: cand.chain,
      num: cand.resSeq,
      name: cand.resName,
      ss: 'C',
      atoms: cand.atoms.slice(),
      ca: null,
      kind: 'other',
      anchor: null,
      c1: null,
      iCode: cand.iCode,
    };
    let target = protein.chains.find((c) => c.id === cand.chain);
    if (!target) {
      target = { id: cand.chain, residues: [], kind: 'other' };
      protein.chains.push(target);
    }
    target.residues.push(residue);
  }
  for (const chain of protein.chains) {
    chain.residues.sort((a, b) => (a.num - b.num) || a.iCode.localeCompare(b.iCode) || a.name.localeCompare(b.name));
  }
  finalizeResidueKinds(protein.chains);
  return promotedKeys.size;
}

/**
 * Approximate secondary structure from backbone geometry, used only when the
 * file has no HELIX/SHEET records (common for NMR). kappa = virtual bond
 * angle at the Cα of residue i: α-helix ≈ 60°, β-strand ≈ 140°. Classification
 * is smoothed over a 3-residue window. Clearly approximate — a real DSSP pass
 * is out of scope. Exported so the mmCIF parser can reuse the same fallback.
 * Skips nucleic chains — their P/C3' trace has no business being called helix.
 */
export function assignSSByGeometry(chains: Chain[]): void {
  for (const chain of chains) {
    if (chain.kind === 'nucleic') continue;
    const res = chain.residues;
    const n = res.length;
    if (n < 4) continue;
    const pts = res.map((r) => (r.ca ? [r.ca.x, r.ca.y, r.ca.z] : null));
    const ss: SsCode[] = new Array(n).fill('C');
    for (let i = 1; i < n - 1; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const c = pts[i + 1];
      if (!a || !b || !c) continue;
      const v1 = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
      const v2 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
      const d1 = Math.hypot(v1[0], v1[1], v1[2]);
      const d2 = Math.hypot(v2[0], v2[1], v2[2]);
      if (!d1 || !d2) continue;
      const cosK = Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (d1 * d2)));
      const kappa = (Math.acos(cosK) * 180) / Math.PI;
      ss[i] = kappa < 100 ? 'H' : 'S';
    }
    for (let i = 0; i < n; i++) {
      const win = [ss[Math.max(0, i - 1)], ss[i], ss[Math.min(n - 1, i + 1)]];
      const h = win.filter((s) => s === 'H').length;
      const st = win.filter((s) => s === 'S').length;
      res[i].ss = h === 0 && st === 0 ? 'C' : h >= st ? 'H' : 'S';
    }
  }
}

export function parsePdb(text: string, id?: string): Protein {
  const lines = text.split(/\r?\n/);

  const protein: Protein = {
    id: (id ?? '').toUpperCase(),
    title: '',
    name: '',
    method: '',
    resolution: '',
    depositionDate: '',
    chains: [],
    hetAtoms: [],
    provenance: { ssSource: 'records', elementsInferred: 0, elementsTotal: 0, hetPromoted: 0 },
  };

  const titleLines: string[] = [];
  const compndLines: string[] = [];
  const ranges: Array<{ chain: string; start: number; end: number; ss: SsCode }> = [];

  const chainMap = new Map<string, Map<string, Residue>>();
  const chainOrder: string[] = [];

  let model = 1;
  let atomsSeen = false;
  let elementsInferred = 0;
  let elementsTotal = 0;

  for (const raw of lines) {
    const line = raw.length > 80 ? raw.slice(0, 80) : raw;
    const rec = line.slice(0, 6).trim();

    if (rec === 'MODEL') {
      // The model serial lives in columns 11-14, i.e. slice(10, 14). Reading
      // slice(6, 10) picks up four blanks, fint turns that into 0, and `model
      // > 1` below then never fires — so every model of an NMR ensemble was
      // parsed and merged into the same residues rather than skipped. 1L2Y
      // came out as 20 residues holding 11,552 atoms: 38 superimposed copies.
      model = fint(line.slice(10, 14));
      continue;
    }
    if (model > 1) continue; // first model only

    switch (rec) {
      case 'HEADER': {
        protein.depositionDate = line.slice(50, 60).trim();
        if (!protein.id) protein.id = line.slice(62, 66).trim().toUpperCase();
        break;
      }
      case 'TITLE':
        titleLines.push(line.slice(10).trim());
        break;
      case 'COMPND':
        compndLines.push(line.slice(10).trim());
        break;
      case 'EXPDTA':
        if (!protein.method) protein.method = line.slice(10).trim();
        break;
      case 'REMARK': {
        // REMARK   2  RESOLUTION.    1.80 ANGSTROM.  (remark number at cols 8-10)
        if (line.slice(7, 10).trim() === '2') {
          const m = line.slice(11).match(/(\d+(?:\.\d+)?)\s*ANGSTROM/i);
          if (m) protein.resolution = `${m[1]} Å`;
          else if (/RESOLUTION NOT APPLICABLE/i.test(line.slice(11))) protein.resolution = 'n/a';
        }
        break;
      }
      case 'HELIX': {
        const chain = line.slice(19, 20).trim() || ' ';
        ranges.push({ chain, start: fint(line.slice(21, 25)), end: fint(line.slice(33, 37)), ss: 'H' });
        break;
      }
      case 'SHEET': {
        // SHEET does NOT share HELIX's column layout — its fields sit one
        // column to the right. Copying HELIX's offsets here read the chain out
        // of the *residue name* (GLY -> "Y", MET -> "T") and the start residue
        // as "A  1", which fint turns into 0. The effect was not subtle: on a
        // single-chain structure the bogus chain matched nothing and every
        // strand silently became coil (1UBQ, a beta-grasp fold, came out with
        // no sheet at all), while on a many-chain structure the stray letter
        // sometimes *did* match a real chain and painted residues 0..end of it
        // as strand. Found by backlog3 2.2.
        const chain = line.slice(21, 22).trim() || ' ';
        ranges.push({ chain, start: fint(line.slice(22, 26)), end: fint(line.slice(33, 37)), ss: 'S' });
        break;
      }
      case 'ATOM':
      case 'HETATM': {
        atomsSeen = true;
        const het = rec === 'HETATM';
        const chain = line.slice(21, 22).trim() || ' ';
        const resSeq = fint(line.slice(22, 26));
        const iCode = line.slice(26, 27).trim();
        const atom: Atom = {
          serial: fint(line.slice(6, 11)),
          name: line.slice(12, 16).trim(),
          altLoc: line.slice(16, 17).trim(),
          resName: line.slice(17, 20).trim(),
          chain,
          resSeq,
          iCode,
          x: fnum(line.slice(30, 38)),
          y: fnum(line.slice(38, 46)),
          z: fnum(line.slice(46, 54)),
          occupancy: fnum(line.slice(54, 60)),
          bFactor: fnum(line.slice(60, 66)),
          element: line.slice(76, 78).trim(),
          het,
        };
        elementsTotal++;
        if (!atom.element) {
          atom.element = elementFromName(atom.name);
          if (atom.element) elementsInferred++;
        }
        if (atom.altLoc && atom.altLoc !== 'A') continue; // first conformer only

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
          res = { chain, num: resSeq, name: atom.resName, ss: '', atoms: [], ca: null, kind: 'other', anchor: null, c1: null, iCode };
          resMap.set(key, res);
        }
        res.atoms.push(atom);
        if (atom.name === 'CA' && !res.ca) res.ca = atom;
        break;
      }
    }
  }

  if (!atomsSeen) {
    throw new Error('No ATOM records found — this does not look like a PDB file.');
  }

  protein.title = titleLines.join(' ').replace(/\s+/g, ' ').trim();
  protein.name = moleculeName(compndLines);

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
