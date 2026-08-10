/*
 * rcsb.ts — fetching legacy PDB text from the RCSB files server, plus the
 * by-name search (backlog 5.4).
 *
 * files.rcsb.org serves the classic PDB text format (not mmCIF) at
 * /download/{ID}.pdb with CORS enabled. Newer depositions (post-2019) may
 * have no legacy PDB file; callers surface that as a friendly error and point
 * at the local-file path.
 */
/**
 * Fetch a structure by ID, preferring legacy PDB text and falling back to
 * mmCIF (backlog 1.1). Post-2019 depositions — and anything with a 5-char ID
 * — only ship mmCIF; RCSB returns 404 for their `.pdb` URL. The caller runs
 * `parseStructure` on the result, which detects the format.
 */
export async function fetchStructure(id: string): Promise<string> {
  const clean = id.trim().toUpperCase();
  if (!/^[0-9A-Za-z]{4,5}$/.test(clean)) {
    throw new Error('PDB IDs are 4–5 characters, e.g. 1UBQ or 10JV.');
  }
  const pdb = await fetch(`https://files.rcsb.org/download/${clean}.pdb`);
  if (pdb.ok) {
    const text = await pdb.text();
    if (/^\s*(ATOM|HETATM)\s/m.test(text)) return text;
  }
  const cif = await fetch(`https://files.rcsb.org/download/${clean}.cif`);
  if (!cif.ok) throw new Error(`RCSB returned HTTP ${cif.status} for ${clean}.`);
  return await cif.text();
}

/** A by-name search hit: an entry ID plus a short metadata summary. */
export interface SearchHit {
  id: string;
  title: string;
  resolution: string;
  method: string;
}

/**
 * Search RCSB by a free-text query ("hemoglobin", "GFP", "caspase-3") and
 * return the top experimental hits with title / resolution / method. The
 * search API ranks by relevance and returns bare IDs, so each hit's metadata
 * is fetched from the core entry endpoint (in parallel).
 */
export async function searchRcsb(query: string, rows = 8): Promise<SearchHit[]> {
  const res = await fetch('https://search.rcsb.org/rcsbsearch/v2/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: { type: 'terminal', service: 'full_text', parameters: { value: query.trim() } },
      return_type: 'entry',
      request_options: {
        return_all_hits: false,
        paginate: { start: 0, rows },
        results_content_type: ['experimental'],
      },
    }),
  });
  if (!res.ok) throw new Error(`RCSB search returned HTTP ${res.status}.`);
  const data = await res.json();
  const ids: string[] = (data.result_set ?? []).slice(0, rows).map((r: { identifier: string }) => r.identifier);
  return Promise.all(ids.map(fetchEntryMeta));
}

async function fetchEntryMeta(id: string): Promise<SearchHit> {
  const fallback: SearchHit = { id, title: '', resolution: '', method: '' };
  try {
    const res = await fetch(`https://data.rcsb.org/rest/v1/core/entry/${encodeURIComponent(id)}`);
    if (!res.ok) return fallback;
    const d = await res.json();
    const resComb = d.rcsb_entry_info?.resolution_combined;
    const resolution =
      resComb == null
        ? ''
        : Array.isArray(resComb)
          ? `${resComb[0] ?? ''} Å`
          : `${resComb} Å`;
    const method = Array.isArray(d.exptl) && d.exptl.length ? String(d.exptl[0].method ?? '').replace(/,/g, ', ') : '';
    return { id, title: String(d.struct?.title ?? ''), resolution, method };
  } catch {
    return fallback;
  }
}
