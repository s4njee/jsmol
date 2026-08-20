/*
 * export.ts — deterministic export engine & print DPI metadata (backlog3 3.4 & 3.6).
 *
 * Professional figure export requires strict physical dimensions (e.g. 85 mm single
 * column or 170 mm double column) at exact print resolutions (300 / 600 DPI),
 * rendered off the animation loop at dt = 0 with deterministic state.
 *
 * Also embeds the PNG `pHYs` physical dimension chunk (pixels per meter) so
 * desktop publishing tools (Photoshop, Illustrator, InDesign, LaTeX) immediately
 * recognize the exact physical target size without manual scaling.
 */
import type { ExportPreset, ExportPresetId } from './types.js';
import type { AppState } from '../store.js';
import { aminoAcidFor } from './aminoacids.js';
import { nucleotideDisplayLetter, residueColor } from './colors.js';

export const EXPORT_PRESETS: ExportPreset[] = [
  {
    id: 'single-300',
    label: 'Single column · 300 DPI',
    description: '85 mm (3.35 in) width @ 300 DPI — standard journal single column',
    dpi: 300,
    widthMm: 85,
  },
  {
    id: 'single-600',
    label: 'Single column · 600 DPI',
    description: '85 mm (3.35 in) width @ 600 DPI — publication line-art / high detail',
    dpi: 600,
    widthMm: 85,
  },
  {
    id: 'double-300',
    label: 'Double column · 300 DPI',
    description: '170 mm (6.69 in) width @ 300 DPI — full-page width figure',
    dpi: 300,
    widthMm: 170,
  },
  {
    id: 'double-600',
    label: 'Double column · 600 DPI',
    description: '170 mm (6.69 in) width @ 600 DPI — high resolution full-page figure',
    dpi: 600,
    widthMm: 170,
  },
  {
    id: 'screen-2x',
    label: 'Viewport · 2×',
    description: '2× viewport pixel dimensions @ 144 DPI',
    dpi: 144,
    scale: 2,
  },
  {
    id: 'screen-4x',
    label: 'Viewport · 4×',
    description: '4× viewport pixel dimensions @ 288 DPI',
    dpi: 288,
    scale: 4,
  },
];

/** Calculate pixel width and height for an export preset given the viewport aspect ratio. */
export function calcExportDimensions(
  presetId: ExportPresetId,
  viewportWidth: number,
  viewportHeight: number,
): { width: number; height: number; dpi: number; widthMm?: number } {
  const preset = EXPORT_PRESETS.find((p) => p.id === presetId) ?? EXPORT_PRESETS[0];
  const aspect = Math.max(viewportWidth / Math.max(viewportHeight, 1), 0.1);

  if (preset.widthMm) {
    // mm to inches: mm / 25.4
    const widthInches = preset.widthMm / 25.4;
    const width = Math.round(widthInches * preset.dpi);
    const height = Math.round(width / aspect);
    return { width, height, dpi: preset.dpi, widthMm: preset.widthMm };
  }

  const scale = preset.scale ?? 2;
  const width = Math.round(viewportWidth * scale);
  const height = Math.round(viewportHeight * scale);
  return { width, height, dpi: preset.dpi };
}

/** Precomputed CRC32 table for PNG chunk generation. */
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf: Uint8Array, offset: number, length: number): number {
  let crc = 0xffffffff;
  for (let i = 0; i < length; i++) {
    crc = CRC_TABLE[(crc ^ buf[offset + i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Injects a `pHYs` physical pixel density chunk into a PNG binary buffer.
 * `dpi` is converted to pixels per meter (1 meter = 39.3701 inches).
 */
export function setPngDpi(pngBytes: Uint8Array, dpi: number): Uint8Array {
  // Check PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    pngBytes.length < 33 ||
    pngBytes[0] !== 0x89 ||
    pngBytes[1] !== 0x50 ||
    pngBytes[2] !== 0x4e ||
    pngBytes[3] !== 0x47
  ) {
    return pngBytes;
  }

  // Pixels per meter = round(dpi / 0.0254)
  const ppm = Math.round(dpi / 0.0254);

  // Find where IHDR ends. IHDR length is stored at bytes 8-11 (big endian uint32).
  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  const ihdrLen = view.getUint32(8, false);
  // IHDR chunk total length = 4 (len) + 4 (type) + ihdrLen + 4 (crc) = 12 + ihdrLen
  const insertPos = 8 + 12 + ihdrLen;

  // Build 21-byte pHYs chunk:
  // 4 bytes length = 9
  // 4 bytes type = 'pHYs' (0x70, 0x48, 0x59, 0x73)
  // 4 bytes pixels per unit X (uint32)
  // 4 bytes pixels per unit Y (uint32)
  // 1 byte unit specifier (1 = meter)
  // 4 bytes CRC32
  const physChunk = new Uint8Array(21);
  const physView = new DataView(physChunk.buffer);

  physView.setUint32(0, 9, false); // Length
  physChunk[4] = 0x70; // 'p'
  physChunk[5] = 0x48; // 'H'
  physChunk[6] = 0x59; // 'Y'
  physChunk[7] = 0x73; // 's'
  physView.setUint32(8, ppm, false); // X ppm
  physView.setUint32(12, ppm, false); // Y ppm
  physChunk[16] = 1; // 1 = meter

  const crc = crc32(physChunk, 4, 13); // CRC over type (4) + data (9)
  physView.setUint32(17, crc, false);

  // Combine before + pHYs + after
  const out = new Uint8Array(pngBytes.length + 21);
  out.set(pngBytes.subarray(0, insertPos), 0);
  out.set(physChunk, insertPos);
  out.set(pngBytes.subarray(insertPos), insertPos + 21);

  return out;
}

/** Trigger browser file download from a Blob. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Trigger browser file download from a text/SVG string. */
export function downloadText(content: string, filename: string, mimeType = 'image/svg+xml'): void {
  const blob = new Blob([content], { type: mimeType });
  downloadBlob(blob, filename);
}

/**
 * Auto-generate a publication-ready figure caption stub (backlog3 3.6).
 * Assembles:
 * 1. Structure ID, Title/Molecule name, Deposition Date
 * 2. Experimental Method, Resolution
 * 3. Chains shown, total residues and atoms
 * 4. 3D Representation and geometry details
 * 5. Color scheme and exact value mapping
 * 6. Explicit declaration of what was omitted/hidden (waters, hydrogens, alt-locs, models > 1)
 * 7. Rendering pipeline and camera projection
 */
export function generateFigureCaption(state: AppState): string {
  const p = state.protein;
  if (!p) return 'Figure 1. No molecular structure currently loaded.';

  const id = p.id ? p.id.toUpperCase() : 'Structure';
  const title = p.title ? p.title.trim() : `${p.chains.length}-chain macromolecule`;
  const method = p.method ? p.method.trim() : 'Experimental method not specified';
  const resolution = p.resolution && p.resolution !== '—' ? `at ${p.resolution} resolution` : '';
  const depDate = p.depositionDate ? ` (deposited ${p.depositionDate})` : '';

  const chainList = p.chains.map((c) => c.id.trim() || 'A').join(', ');
  const totalRes = p.chains.reduce((n, c) => n + c.residues.length, 0);
  const totalAtoms = p.chains.reduce((n, c) => n + c.residues.reduce((m, r) => m + r.atoms.length, 0), 0);

  // Representation description
  const repDescriptions: Record<string, string> = {
    cartoon: 'secondary structure cartoon ribbon (α-helices as spirals, β-strands as arrows, coils as smooth loops)',
    backbone: 'backbone trace (Cα for protein chains, P/C3′ anchors for nucleic-acid chains)',
    tube: 'uniform circular tube tracing protein Cα or nucleic-acid backbone anchors',
    wireframe: 'wireframe representation of the selected molecular geometry',
    spheres: 'space-filling Van der Waals spheres for all non-hydrogen atoms',
    ballstick: 'ball-and-stick model showing atom spheres and covalent bonds',
    surface: 'Gaussian molecular surface (solvent-accessible envelope)',
  };
  const repText = repDescriptions[state.representation] ?? `${state.representation} representation`;

  // Color scheme description
  const colorDescriptions: Record<string, string> = {
    ss: 'secondary structure (magenta α-helices, cyan β-strands, brown unstructured loops)',
    base: 'nucleobase identity (adenine orange, thymine/uracil blue, guanine green, cytosine red)',
    chain: `chain identity (${p.chains.length > 1 ? `unique color per chain: ${chainList}` : 'single chain'})`,
    residue: 'amino acid residue property (hydrophobic, polar, basic, acidic, aromatic)',
    element: 'chemical element (CPK: carbon dark grey, nitrogen blue, oxygen red, sulfur yellow, phosphorus orange)',
    bfactor: `crystallographic temperature factor (B-factor: ${state.bMin.toFixed(1)}–${state.bMax.toFixed(1)} Å², low/rigid in blue, high/flexible in red)`,
    hydrophobicity: 'Kyte-Doolittle hydrophobicity scale (hydrophilic blue to hydrophobic orange)',
    solvation: 'hydration density shell',
  };
  const colorText = colorDescriptions[state.colorMode] ?? `${state.colorMode} color scheme`;

  // Secondary structure source provenance
  const ssSourceText = p.provenance?.ssSource === 'not-applicable'
    ? 'secondary structure not applicable (the entry has no protein chains)'
    : p.provenance?.ssSource === 'records'
    ? 'secondary structure assignments from deposited PDB HELIX/SHEET records'
    : 'secondary structure geometrically estimated from backbone Cα-Cα-Cα-Cα dihedral angles';

  // Explicit omissions / hidden elements (backlog3 3.6 critical requirement)
  const hidden: string[] = [];
  if (!state.showWaters) {
    const watCount = p.hetAtoms.filter((a) => a.resName === 'HOH' || a.resName === 'WAT').length;
    hidden.push(watCount > 0 ? `crystallographic waters (${watCount} HOH/WAT molecules)` : 'crystallographic waters (HOH/WAT)');
  }
  hidden.push('hydrogen atoms (omitted from coordinates / unmodeled at this resolution)');
  hidden.push('alternate side-chain conformations (conformations > A excluded)');
  hidden.push('NMR / ensemble models (first model only, models > 1 excluded)');

  // Projection and lighting
  const projText = state.figure.on
    // No ambient-occlusion clause: the SSAO pass was measured to change the
    // rendered image by at most 2/255 and was removed. A methods sentence is
    // the last place to describe a pass that is not running (backlog3 1.1).
    ? `Rendered in orthographic projection with physically-based matte materials (roughness: 0.85, metalness: 0.0), a neutral sky/ground lighting rig, and subpixel antialiasing (SMAA); no post-processing effects were applied.`
    : `Rendered in perspective projection with real-time post-processing shaders and ambient/key lighting rig.`;

  const sentences: string[] = [
    `Figure 1. Three-dimensional structure of ${title} (PDB ID: ${id}; ${method}${resolution ? ` ${resolution}` : ''}${depDate}).`,
    `The model contains ${p.chains.length} polymer chain${p.chains.length === 1 ? '' : 's'} (${chainList}) comprising ${totalRes.toLocaleString()} residues and ${totalAtoms.toLocaleString()} atoms.`,
    `Structure displayed in ${repText}, colored by ${colorText}; ${ssSourceText}.`,
    `Omitted / hidden elements: ${hidden.join('; ')}.`,
    projText,
  ];

  return sentences.join(' ');
}

/**
 * Generate a standalone publication-ready vector SVG of the sequence strip (backlog3 3.5).
 * Renders chain ribbons, 1-letter residue codes, residue numbers, and scheme colors.
 */
export function generateSequenceStripSvg(state: AppState): string {
  const p = state.protein;
  if (!p || !p.chains.length) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><text x="20" y="50" fill="#888">No sequence loaded</text></svg>`;
  }

  const charW = 16;
  const charH = 22;
  const perRow = 50;
  const chainHeaderH = 26;
  const rowPadY = 10;
  const gutterX = 75;
  const pad = 20;

  const totalRes = p.chains.reduce((n, c) => n + c.residues.length, 0);
  let globalResIdx = 0;

  let totalHeight = pad * 2;
  for (const chain of p.chains) {
    const rowsCount = Math.max(1, Math.ceil(chain.residues.length / perRow));
    totalHeight += chainHeaderH + rowsCount * (charH + 16) + rowPadY;
  }

  const svgW = pad * 2 + gutterX + perRow * charW;
  const svgH = Math.max(120, totalHeight);

  let out = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}" style="background:#0d0a07;font-family:'IBM Plex Mono',Courier,monospace">
  <style>
    .chain-title { font-size: 11px; font-weight: bold; fill: #e8a83c; letter-spacing: 0.08em; }
    .num-label { font-size: 8px; fill: #6d5d4a; text-anchor: middle; }
    .res-box { rx: 3px; ry: 3px; }
    .res-text { font-size: 11px; font-weight: 500; text-anchor: middle; dominant-baseline: central; }
  </style>
`;

  let currentY = pad;

  p.chains.forEach((chain, chainIdx) => {
    out += `  <!-- Chain ${chain.id} -->\n`;
    out += `  <text class="chain-title" x="${pad}" y="${currentY + 14}">CHAIN ${chain.id.toUpperCase() || 'A'} (${chain.residues.length} res)</text>\n`;
    currentY += chainHeaderH;

    const n = chain.residues.length;
    for (let i = 0; i < n; i += perRow) {
      const chunk = chain.residues.slice(i, i + perRow);
      const rowY = currentY;

      // Residue numbers along the top of the row every 10 residues
      for (let j = 0; j < chunk.length; j++) {
        const res = chunk[j];
        if (res.num % 10 === 0 || j === 0 || j === chunk.length - 1) {
          const numX = pad + gutterX + j * charW + charW / 2;
          out += `  <text class="num-label" x="${numX}" y="${rowY + 7}">${res.num}</text>\n`;
        }
      }

      // Residue letters
      const lettersY = rowY + 12;
      for (let j = 0; j < chunk.length; j++) {
        const res = chunk[j];
        const resX = pad + gutterX + j * charW;
        const ctx = {
          chainIndex: chainIdx,
          chainCount: p.chains.length,
          residueIndex: globalResIdx,
          residueCount: totalRes,
          bMin: state.bMin,
          bMax: state.bMax,
        };
        const col = residueColor(state.colorMode, res, ctx);
        const letter = aminoAcidFor(res.name)?.one ?? nucleotideDisplayLetter(res.name);
        const isSel = state.selection?.chain === res.chain && state.selection?.num === res.num;

        if (isSel) {
          out += `  <rect class="res-box" x="${resX + 1}" y="${lettersY}" width="${charW - 2}" height="${charH}" fill="rgba(232,168,60,0.2)" stroke="#e8a83c" stroke-width="1"/>\n`;
        }
        out += `  <text class="res-text" x="${resX + charW / 2}" y="${lettersY + charH / 2}" fill="${col}">${letter}</text>\n`;

        globalResIdx++;
      }

      currentY += charH + 16;
    }
    currentY += rowPadY;
  });

  out += `</svg>`;
  return out;
}
