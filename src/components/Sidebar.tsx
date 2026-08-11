/*
 * Sidebar — the left control pane: structure loader (PDB ID + local file),
 * representation / color pickers, color legend, post-FX readout and a footer
 * hint. Mirrors the A* reference panels.
 */
import { createSignal, onCleanup } from 'solid-js';
import { For, Show } from 'solid-js';
import {
  state,
  setRepresentation,
  setColorMode,
  loadById,
  requestToggleHue,
  requestRestartHue,
  searchRcsbByName,
  setDensityShow,
  setDensityIndex,
  setDensityLevel,
  setSolvationShow,
  setSolvationCount,
  setSolvationTemp,
  setShowWaters,
  setWaterScale,
} from '../store';

const REPS = [
  { id: 'cartoon', name: 'Cartoon', note: 'smooth ribbon' },
  { id: 'backbone', name: 'Backbone', note: 'Cα trace' },
  { id: 'tube', name: 'Tube', note: 'uniform tube' },
  { id: 'spheres', name: 'Spheres', note: 'atom positions' },
  { id: 'ballstick', name: 'Ball & stick', note: 'atoms + bonds' },
  { id: 'surface', name: 'Surface', note: 'solvent envelope' },
  { id: 'wireframe', name: 'Wireframe', note: 'ribbon cage' },
] as const;

const COLOR_MODES = [
  { id: 'ss', name: 'Secondary structure', note: 'helix · strand · coil' },
  { id: 'chain', name: 'Chain', note: 'per polymer chain' },
  { id: 'rainbow', name: 'Rainbow N→C', note: 'along the sequence' },
  { id: 'bfactor', name: 'B-factor', note: 'blue → red' },
  { id: 'hydrophobicity', name: 'Hydrophobicity', note: 'residue type' },
  { id: 'charge', name: 'Charge', note: 'acidic · basic' },
  { id: 'hydropathy', name: 'Hydropathy', note: 'Kyte–Doolittle' },
  { id: 'element', name: 'Element', note: 'ball & stick only' },
] as const;

export default function Sidebar() {
  const [val, setVal] = createSignal('');
  const [search, setSearch] = createSignal('');
  const [copied, setCopied] = createSignal(false);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  // Backlog 5.1: the URL always mirrors the current view — this copies it.
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      setCopied(true);
      window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* Clipboard unavailable (non-secure context) — the address bar already
         holds the shareable link. */
    }
  };
  onCleanup(() => window.clearTimeout(copyTimer));

  return (
    <aside
      style="width:316px;flex:none;border-right:1px solid #291f17;padding:26px 22px;display:flex;flex-direction:column;gap:26px;overflow-y:auto"
    >
      {/* Title block */}
      <div style="display:flex;flex-direction:column;gap:7px">
        <div class="label" style="letter-spacing:0.18em;color:#8b7a65">Molecular structures in 3D</div>
        <div style="font-size:25px;font-weight:700;letter-spacing:-0.02em;line-height:1.1">The Protein Viewer</div>
        <div style="font-size:13px;line-height:1.55;color:#b6a692;text-wrap:pretty">
          PyMOL-style rendering of macromolecules from the Protein Data Bank. Load a structure by ID, then switch
          representations and color schemes.
        </div>
      </div>

      {/* Structure */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">Structure</div>
        <div style="display:flex;gap:8px">
          <input
            class="field"
            placeholder="PDB ID, e.g. 1UBQ"
            value={val()}
            onInput={(e) => setVal(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void loadById(val().trim());
            }}
            style="flex:1"
          />
          <button class="btn btn-primary" style="flex:none" onClick={() => void loadById(val().trim())}>
            Load
          </button>
        </div>
        <button class="btn btn-ghost" style="width:100%" onClick={() => void copyLink()}>
          {copied() ? 'Link copied ✓' : 'Copy shareable link'}
        </button>
        <div style="font-size:10.5px;line-height:1.5;color:#6d5d4a">
          The URL mirrors the current view — paste it to share or file a bug report.
        </div>
      </section>

      {/* Search RCSB by name */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">Search RCSB</div>
        <div style="display:flex;gap:8px">
          <input
            class="field"
            placeholder="e.g. hemoglobin"
            value={search()}
            onInput={(e) => setSearch(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void searchRcsbByName(search());
            }}
            style="flex:1"
          />
          <button class="btn btn-ghost" style="flex:none" onClick={() => void searchRcsbByName(search())}>
            Search
          </button>
        </div>
        <Show when={state.searching}>
          <div style="font-family:'IBM Plex Mono',monospace;font-size:11px;color:#6d5d4a">Searching…</div>
        </Show>
        <div style="display:flex;flex-direction:column;gap:5px">
          <For each={state.searchResults}>
            {(h) => (
              <button
                class="btn btn-ghost"
                style="display:flex;align-items:center;gap:8px;text-align:left;padding:8px 10px;width:100%;font-size:11px"
                onClick={() => void loadById(h.id)}
              >
                <span style="color:#e8a83c;font-weight:600">{h.id}</span>
                <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#b6a692">
                  {h.title || '—'}
                </span>
                <span style="color:#6d5d4a">{h.resolution || ''}</span>
              </button>
            )}
          </For>
        </div>
        <Show when={!state.searching && state.searchResults.length === 0}>
          <div style="font-size:10.5px;line-height:1.5;color:#6d5d4a">
            Search by name — most people know "hemoglobin", not "4HHB".
          </div>
        </Show>
      </section>

      {/* Representation */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">Representation</div>
        <div style="display:flex;flex-direction:column;gap:6px">
          <For each={REPS}>
            {(o) => (
              <button
                class="option"
                classList={{ 'is-selected': state.representation === o.id }}
                onClick={() => setRepresentation(o.id)}
              >
                <span style="font-weight:600">{o.name}</span>
                <span class="note">{o.note}</span>
              </button>
            )}
          </For>
        </div>
      </section>

      {/* Color */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">Color by</div>
        <div style="display:flex;flex-direction:column;gap:6px">
          <For each={COLOR_MODES}>
            {(o) => (
              <button
                class="option"
                classList={{ 'is-selected': state.colorMode === o.id }}
                onClick={() => setColorMode(o.id)}
              >
                <span style="font-weight:600">{o.name}</span>
                <span class="note">{o.note}</span>
              </button>
            )}
          </For>
        </div>
      </section>

      {/* Legend */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">Legend</div>
        <Show when={state.legend.length > 0}>
          <div style="display:grid;grid-template-columns:auto 1fr;gap:8px 10px;align-items:center;font-size:12px;color:#b6a692">
            <For each={state.legend}>
              {(l) => (
                <>
                  <span class="swatch" style={{ background: l.color }}></span>
                  <span>{l.label}</span>
                </>
              )}
            </For>
          </div>
        </Show>
      </section>

      {/* Electron-density overlay */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">Density map</div>
        <button
          class="btn btn-dark"
          style="width:100%"
          disabled={!state.densityMaps}
          onClick={() => setDensityShow(!state.densityShow)}
        >
          {state.densityShow ? 'Hide map' : 'Show map'}
        </button>
        <Show when={state.densityMaps}>
          <div style="display:flex;gap:6px">
            <button
              class="option"
              classList={{ 'is-selected': state.densityIndex === 0 }}
              style="flex:1;justify-content:center"
              onClick={() => setDensityIndex(0)}
            >
              2Fo−Fc
            </button>
            <button
              class="option"
              classList={{ 'is-selected': state.densityIndex === 1 }}
              style="flex:1;justify-content:center"
              onClick={() => setDensityIndex(1)}
            >
              Fo−Fc
            </button>
          </div>
          <div style="display:flex;justify-content:space-between;font-family:'IBM Plex Mono',monospace;font-size:11px;color:#8b7a65">
            <span>Contour</span>
            <span style="color:#b6a692">{state.densityLevel.toFixed(1)} σ</span>
          </div>
          <input
            type="range"
            min="-3"
            max="3"
            step="0.1"
            value={state.densityLevel}
            onChange={(e) => setDensityLevel(+e.currentTarget.value)}
            style="width:100%"
          />
        </Show>
        <Show when={state.densityLoading}>
          <div style="font-family:'IBM Plex Mono',monospace;font-size:11px;color:#6d5d4a">Loading map…</div>
        </Show>
        <Show when={!state.densityMaps && !state.densityLoading && state.densityError}>
          <div style="font-size:10.5px;line-height:1.5;color:#6d5d4a">{state.densityError}</div>
        </Show>
      </section>

      {/* Solvation (ported from the physics project): explicit-water simulation
          + crystallographic water overlay. */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">Solvation</div>
        <button
          class="btn btn-dark"
          style="width:100%"
          onClick={() => setSolvationShow(!state.solvationShow)}
        >
          {state.solvationShow ? 'Stop solvent' : 'Simulate solvent'}
        </button>
        <Show when={state.solvationShow}>
          <div style="display:flex;justify-content:space-between;font-family:'IBM Plex Mono',monospace;font-size:11px;color:#8b7a65">
            <span>Waters</span>
            <span style="color:#b6a692">{state.solvationCount}</span>
          </div>
          <input
            type="range"
            min="400"
            max="2400"
            step="200"
            value={state.solvationCount}
            onChange={(e) => setSolvationCount(+e.currentTarget.value)}
            style="width:100%"
          />
          <div style="display:flex;justify-content:space-between;font-family:'IBM Plex Mono',monospace;font-size:11px;color:#8b7a65">
            <span>Temperature</span>
            <span style="color:#b6a692">{state.solvationTemp} K</span>
          </div>
          <input
            type="range"
            min="20"
            max="1200"
            step="20"
            value={state.solvationTemp}
            onChange={(e) => setSolvationTemp(+e.currentTarget.value)}
            style="width:100%"
          />
          <Show when={state.solvationReadout}>
            <div style="font-family:'IBM Plex Mono',monospace;font-size:11px;line-height:1.7;color:#8b7a65">
              first shell <b style="color:#76ecff">{state.solvationReadout!.firstShell}</b>
              {' · '}bulk <b>{state.solvationReadout!.bulk}</b>
              <br />
              {state.solvationReadout!.temp.toFixed(0)} K · {state.solvationReadout!.rmsV.toFixed(1)} Å/s
            </div>
          </Show>
        </Show>
        <div class="label" style="margin-top:2px">Crystallographic waters</div>
        <button class="btn btn-dark" style="width:100%" onClick={() => setShowWaters(!state.showWaters)}>
          {state.showWaters ? 'Hide waters' : 'Show waters'}
        </button>
        <Show when={state.showWaters}>
          <div style="display:flex;justify-content:space-between;font-family:'IBM Plex Mono',monospace;font-size:11px;color:#8b7a65">
            <span>Size</span>
            <span style="color:#b6a692">{state.waterScale.toFixed(2)}×</span>
          </div>
          <input
            type="range"
            min="0.5"
            max="1.5"
            step="0.05"
            value={state.waterScale}
            onChange={(e) => setWaterScale(+e.currentTarget.value)}
            style="width:100%"
          />
        </Show>
      </section>

      {/* Post FX */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">Post FX</div>
        <div style="display:flex;flex-direction:column;gap:4px">
          <For each={state.fx}>
            {(f) => (
              <div style="display:grid;grid-template-columns:22px 1fr auto;gap:8px;align-items:center;font-family:'IBM Plex Mono',monospace;font-size:11px">
                <span style="color:#6d5d4a">{f.key}</span>
                <span style={{ color: f.on ? '#e8a83c' : '#b6a692' }}>{f.name}</span>
                <span style={{ color: f.on ? '#e8a83c' : '#6d5d4a' }}>{f.on ? 'on' : 'off'}</span>
              </div>
            )}
          </For>
        </div>
        <div style="display:flex;gap:8px">
          <button class="btn btn-dark" style="flex:1" onClick={() => requestToggleHue()}>
            {state.hueMode === 'cycling' ? 'Stop' : 'Start'}
          </button>
          <button class="btn btn-ghost" style="flex:1" onClick={() => requestRestartHue()}>
            Restart
          </button>
        </div>
        <div style="font-size:10.5px;line-height:1.5;color:#6d5d4a">Start cycles the hue; Stop saves the current color. Restart resets it.</div>
        <div style="font-size:10.5px;line-height:1.5;color:#6d5d4a">Bloom is always on. Press a key to toggle the rest.</div>
      </section>

      {/* Footer hint */}
      <div style="margin-top:auto;font-family:'IBM Plex Mono',monospace;font-size:10.5px;line-height:1.6;color:#6d5d4a">
        Drag to orbit · scroll to zoom<br />Click a residue to inspect it.
      </div>
    </aside>
  );
}
