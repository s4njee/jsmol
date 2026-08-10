/*
 * map.ts — RCSB electron-density maps (backlog2 2.1).
 *
 * maps.rcsb.org/x-ray/{id}/cell/ returns a BinaryCIF file with a
 * `_volume_data_3d_info` header (origin, cell, sampling, stats) and one
 * `_volume_data_3d.values` grid per map type (2Fo-Fc / Fo-Fc). This module
 * reads just enough BinaryCIF to recover the grid: a msgpack decode plus the
 * `ByteArray` and `IntervalQuantization` column encodings the map server uses.
 *
 * The maps are pre-normalised so that one sigma ≈ 1 (mean_sampled ≈ 0), which
 * is what makes a σ-level contour meaningful.
 */

export interface DensityMap {
  /** '2Fo-Fc' | 'Fo-Fc' */
  name: string;
  /** Grid dimensions, first axis fastest-varying. */
  dims: [number, number, number];
  /** Grid origin in fractional cell coordinates. */
  origin: [number, number, number];
  /** Crystallographic axis index for each array axis (usually [0,1,2]). */
  axisOrder: [number, number, number];
  /** Cell lengths a, b, c (Å). */
  cellSize: [number, number, number];
  /** Cell angles α, β, γ (degrees). */
  cellAngles: [number, number, number];
  mean: number;
  sigma: number;
  /** Raw density values, length dims[0]*dims[1]*dims[2]. */
  values: Float32Array;
}

export async function fetchDensityMaps(id: string): Promise<DensityMap[]> {
  const clean = id.trim().toLowerCase();
  const res = await fetch(`https://maps.rcsb.org/x-ray/${clean}/cell/`);
  if (!res.ok) throw new Error(`No electron-density map for ${clean} (HTTP ${res.status}).`);
  const buf = await res.arrayBuffer();
  return parseMapFile(new Uint8Array(buf));
}

/* ---------------------------------------------------------------- msgpack */

type Msg = unknown;

function msgpackDecode(bytes: Uint8Array): Msg {
  let pos = 0;

  const read = (): Msg => {
    const b = bytes[pos++];
    if (b <= 0x7f) return b; // positive fixint
    if (b >= 0xe0) return b - 0x100; // negative fixint
    if ((b & 0xe0) === 0xa0) {
      // fixstr
      const len = b & 0x1f;
      const s = new TextDecoder().decode(bytes.subarray(pos, pos + len));
      pos += len;
      return s;
    }
    if ((b & 0xf0) === 0x80) {
      const cnt = b & 0x0f;
      const o: Record<string, Msg> = {};
      for (let i = 0; i < cnt; i++) o[read() as string] = read();
      return o;
    }
    if ((b & 0xf0) === 0x90) {
      const cnt = b & 0x0f;
      const a: Msg[] = [];
      for (let i = 0; i < cnt; i++) a.push(read());
      return a;
    }
    if (b === 0xc0) return null;
    if (b === 0xc2) return false;
    if (b === 0xc3) return true;
    if (b === 0xc4 || b === 0xc5 || b === 0xc6) {
      const len =
        b === 0xc4 ? bytes[pos++] : b === 0xc5 ? ((bytes[pos++] << 8) | bytes[pos++]) : ((bytes[pos++] << 24) | (bytes[pos++] << 16) | (bytes[pos++] << 8) | bytes[pos++]);
      const d = bytes.subarray(pos, pos + len);
      pos += len;
      return d;
    }
    if (b === 0xca) { const v = new DataView(bytes.buffer, bytes.byteOffset + pos, 4).getFloat32(0, false); pos += 4; return v; }
    if (b === 0xcb) { const v = new DataView(bytes.buffer, bytes.byteOffset + pos, 8).getFloat64(0, false); pos += 8; return v; }
    if (b === 0xcc) return bytes[pos++];
    if (b === 0xcd) { const v = (bytes[pos] << 8) | bytes[pos + 1]; pos += 2; return v; }
    if (b === 0xce) { const v = ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0; pos += 4; return v; }
    if (b === 0xd0) { const v = bytes[pos]; pos++; return v > 127 ? v - 256 : v; }
    if (b === 0xd1) { const v = (bytes[pos] << 8) | bytes[pos + 1]; pos += 2; return v > 32767 ? v - 65536 : v; }
    if (b === 0xd2) { const v = ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) | 0; pos += 4; return v; }
    if (b === 0xd9) { const len = bytes[pos++]; const s = new TextDecoder().decode(bytes.subarray(pos, pos + len)); pos += len; return s; }
    if (b === 0xda) { const len = (bytes[pos] << 8) | bytes[pos + 1]; pos += 2; const s = new TextDecoder().decode(bytes.subarray(pos, pos + len)); pos += len; return s; }
    if (b === 0xdb) { const len = ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0; pos += 4; const s = new TextDecoder().decode(bytes.subarray(pos, pos + len)); pos += len; return s; }
    if (b === 0xdc) { const cnt = (bytes[pos] << 8) | bytes[pos + 1]; pos += 2; const a: Msg[] = []; for (let i = 0; i < cnt; i++) a.push(read()); return a; }
    if (b === 0xdd) { const cnt = ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0; pos += 4; const a: Msg[] = []; for (let i = 0; i < cnt; i++) a.push(read()); return a; }
    if (b === 0xde) { const cnt = (bytes[pos] << 8) | bytes[pos + 1]; pos += 2; const o: Record<string, Msg> = {}; for (let i = 0; i < cnt; i++) o[read() as string] = read(); return o; }
    if (b === 0xdf) { const cnt = ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0; pos += 4; const o: Record<string, Msg> = {}; for (let i = 0; i < cnt; i++) o[read() as string] = read(); return o; }
    throw new Error(`Unhandled msgpack byte 0x${b.toString(16)}`);
  };

  return read();
}

/* ------------------------------------------------------------- BinaryCIF */

type NumArr = Float32Array | Float64Array | Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Uint32Array;

interface EncCol {
  name: string;
  data: {
    encoding: Array<Record<string, unknown>>;
    data: Uint8Array;
  };
}

interface CifBlock {
  header: string;
  categories: Array<{ name: string; rowCount: number; columns: EncCol[] }>;
}

function decodeByteArray(bytes: Uint8Array, type: number): NumArr {
  const copy = bytes.slice(); // avoid alignment issues on the shared buffer
  switch (type) {
    case 1: return new Int8Array(copy.buffer);
    case 2: return new Uint8Array(copy.buffer);
    case 3: return new Int16Array(copy.buffer);
    case 4: return new Uint16Array(copy.buffer);
    case 5: return new Int32Array(copy.buffer);
    case 6: return new Uint32Array(copy.buffer);
    case 7:
    case 32: return new Float32Array(copy.buffer);
    case 8:
    case 33: return new Float64Array(copy.buffer);
    default: throw new Error(`Unknown ByteArray type ${type}`);
  }
}

function decodeIntervalQuantization(data: ArrayLike<number>, enc: Record<string, unknown>): Float32Array {
  const min = enc.min as number;
  const max = enc.max as number;
  const steps = enc.numSteps as number;
  const denom = Math.max(steps - 1, 1);
  const out = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) out[i] = min + ((data[i] as number) * (max - min)) / denom;
  return out;
}

/** Decode a column by inverting its encodings in reverse order. */
function decodeColumn(col: EncCol): NumArr {
  const encodings = col.data.encoding;
  let data: NumArr = col.data.data;
  for (let i = encodings.length - 1; i >= 0; i--) {
    const enc = encodings[i];
    if (enc.kind === 'ByteArray') data = decodeByteArray(data as unknown as Uint8Array, enc.type as number);
    else if (enc.kind === 'IntervalQuantization') data = decodeIntervalQuantization(data, enc);
    else throw new Error(`Unsupported map encoding ${String(enc.kind)}`);
  }
  return data;
}

function extractMap(block: CifBlock): DensityMap {
  const info = block.categories.find((c) => c.name === '_volume_data_3d_info');
  const vol = block.categories.find((c) => c.name === '_volume_data_3d');
  if (!info || !vol) throw new Error('Map block is missing _volume_data_3d categories.');

  const scalar: Record<string, number> = {};
  for (const col of info.columns) {
    // The `name` column is StringArray-encoded metadata; skip non-numeric ones.
    if (!col.data.encoding.every((e) => e.kind === 'ByteArray' || e.kind === 'IntervalQuantization')) continue;
    scalar[col.name] = decodeColumn(col)[0] as number;
  }

  const valuesCol = vol.columns.find((c) => c.name === 'values');
  if (!valuesCol) throw new Error('Map block has no values column.');
  const values = decodeMapValues(valuesCol);

  // Grid dims come from sample_count (dimensions are the fractional box, 1.0).
  const dims: [number, number, number] = [scalar['sample_count[0]'], scalar['sample_count[1]'], scalar['sample_count[2]']];
  const expected = dims[0] * dims[1] * dims[2];
  if (values.length !== expected) throw new Error(`Map grid mismatch: ${values.length} values for ${expected} cells.`);

  return {
    name: block.header === 'FO-FC' ? 'Fo-Fc' : '2Fo-Fc',
    dims,
    origin: [scalar['origin[0]'], scalar['origin[1]'], scalar['origin[2]']],
    axisOrder: [scalar['axis_order[0]'], scalar['axis_order[1]'], scalar['axis_order[2]']],
    cellSize: [scalar['spacegroup_cell_size[0]'], scalar['spacegroup_cell_size[1]'], scalar['spacegroup_cell_size[2]']],
    cellAngles: [scalar['spacegroup_cell_angles[0]'], scalar['spacegroup_cell_angles[1]'], scalar['spacegroup_cell_angles[2]']],
    mean: scalar['mean_sampled'],
    sigma: scalar['sigma_sampled'],
    values,
  };
}

/**
 * RCSB map values are interval-quantized to 8 bits (numSteps ≤ 256) but the
 * ByteArray's declared type is unreliable — read the bytes directly and
 * un-quantize. Verified: the recomputed mean/rmsd match the header's
 * mean_sampled / sigma_sampled exactly.
 */
function decodeMapValues(col: EncCol): Float32Array {
  const iq = col.data.encoding.find((e) => e.kind === 'IntervalQuantization');
  if (!iq) throw new Error('values column has no IntervalQuantization encoding.');
  const raw = col.data.data;
  const steps = iq.numSteps as number;
  if (steps > 256) {
    const u16 = new Uint16Array(raw.length / 2);
    for (let i = 0; i < u16.length; i++) u16[i] = raw[i * 2] | (raw[i * 2 + 1] << 8);
    return decodeIntervalQuantization(u16, iq);
  }
  const bytes = new Uint8Array(raw.length);
  bytes.set(raw);
  return decodeIntervalQuantization(bytes, iq);
}

/** Parse a map BinaryCIF into one DensityMap per map type (2Fo-Fc, Fo-Fc). */
export function parseMapFile(bytes: Uint8Array): DensityMap[] {
  const root = msgpackDecode(bytes) as { dataBlocks?: CifBlock[] };
  const blocks = root.dataBlocks ?? [];
  if (!blocks.length) throw new Error('Not a map BinaryCIF file.');
  return blocks
    .filter((b) => b.header === '2FO-FC' || b.header === 'FO-FC')
    .map((b) => extractMap(b));
}
