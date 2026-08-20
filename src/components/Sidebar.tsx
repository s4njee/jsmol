/*
 * Sidebar — the left control pane.
 *
 * Layout rule: the three things you change constantly — which structure, how
 * it is drawn, how it is coloured — are always visible at the top as plain
 * dropdowns. Everything else lives in a collapsed Panel, closed by default,
 * with a hint on its header so a shut panel still reports its state.
 *
 * Every control that drives a derived quantity still carries its provenance
 * (backlog3 §1) — a number on screen is a claim, and the qualifier travels
 * with the claim. But the long-form version of that qualifier now lives inside
 * the "How this is worked out" disclosures rather than standing open on the
 * page, which is what made the pane unreadable.
 */
import { createSignal, onCleanup } from 'solid-js';
import { For, Show } from 'solid-js';
import MethodNote from './MethodNote';
import Panel from './Panel';
import Rdf from './Rdf';
import { T_REF, T_MELT, bindScale } from '../lib/solvation/calibration';
import type { ColorMode, Representation } from '../lib/types';
import type { NucleicStyle } from '../lib/nucleic';
import { CORPUS, corpusEntry } from '../lib/corpus';
import {
  state,
  setRepresentation,
  setColorMode,
  setNucleicStyle,
  setShowBasePairs,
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
  setFigureOn,
  setFigureBackground,
  FIGURE_BACKGROUNDS,
  setExportPreset,
  setExportTransparent,
  setAutoCopyCaption,
  requestExport,
  requestSvgExport,
  exportSequenceSvg,
  copyFigureCaption,
} from '../store';
import { EXPORT_PRESETS, generateFigureCaption } from '../lib/export';
import type { ExportPresetId } from '../lib/types';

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
  { id: 'base', name: 'Base identity', note: 'nucleic acids only' },
  { id: 'chain', name: 'Chain', note: 'per polymer chain' },
  { id: 'rainbow', name: 'Rainbow N→C', note: 'along the sequence' },
  { id: 'bfactor', name: 'B-factor', note: 'blue → red' },
  { id: 'hydrophobicity', name: 'Hydrophobicity', note: 'residue type' },
  { id: 'charge', name: 'Charge', note: 'acidic · basic' },
  { id: 'hydropathy', name: 'Hydropathy', note: 'Kyte–Doolittle' },
  { id: 'element', name: 'Element', note: 'ball & stick only' },
] as const;

/*
 * What the colour actually encodes, and in what units (backlog3 1.2). A column
 * of swatches makes a dimensioned quantity and a categorical one look like the
 * same kind of claim; this says which is which. Modes whose legend already
 * describes itself (chain, element) are deliberately absent.
 */
const LEGEND_UNITS: Partial<Record<ColorMode, string>> = {
  ss: 'Colour marks the shape each part of the chain folds into — no numbers involved.',
  base: 'Colour marks nucleobase identity (A, T, U, G or C); proteins retain their secondary-structure colours.',
  rainbow: 'Colour follows position along the chain, from the start of the protein to the end.',
  bfactor:
    'How much each atom wobbles or is blurred in the experiment, in Å². Red is the most blurred part of THIS structure and blue the least — the scale resets for every structure, so colours cannot be compared between them.',
  hydrophobicity: 'Colour marks the chemical family of each amino acid — no numbers involved.',
  charge: 'Electrical charge on each side chain under normal conditions: positive, negative or neutral.',
  hydropathy:
    'How strongly each amino acid avoids water, on a standard scale from −4.5 (loves water) to +4.5 (avoids it).',
};

/* Temperature slider bounds — the calibration band has to agree with the
   input's own min/max, so both read these. */
const TEMP_MIN = 20;
const TEMP_MAX = 1200;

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

  /* --- backlog3 1.2: the measured speed is in solver units, so it is reported
     against the 300 K reference rather than dressed up as Å/s. --- */
  const speedRatio = (): number => {
    const r = state.solvationReadout;
    return r && r.v0Ref ? r.rmsV / r.v0Ref : 0;
  };

  /* --- backlog3 1.3: g(r) is normalised against bulk water density, so it
     only means something if the box actually holds bulk water. A second shell
     that never formed while the first is full is the clean signal that it does
     not. --- */
  const underSolvated = (): boolean => {
    const r = state.solvationReadout;
    if (!r || r.firstShell < 50) return false;
    return r.secondShell < r.firstShell * 0.15;
  };

  /* --- backlog3 1.8: where the current temperature sits relative to the one
     point the model was calibrated at. --- */
  const tempPct = (t: number): number => ((t - TEMP_MIN) / (TEMP_MAX - TEMP_MIN)) * 100;
  const calibNote = (): string => {
    const t = state.solvationTemp;
    if (t === T_REF) return `${T_REF} K is roughly room temperature — the one setting this model was tuned against.`;
    if (t < T_REF) {
      return `Colder than the ${T_REF} K the model was tuned at. Everything moves less, but the protein's grip on the water is not adjusted to match, so the layer will look more settled than it should.`;
    }
    return `Hotter than the ${T_REF} K the model was tuned at, so treat this as a rough extrapolation. The protein's grip on the water has been weakened to ${Math.round(bindScale(t) * 100)}% of normal, bottoming out at ${T_MELT} K.`;
  };

  /* --- backlog3 1.6: how much of what is on screen was guessed. --- */
  const ssEstimated = (): boolean => state.provenance?.ssSource === 'estimated';
  const inferredElements = (): number => state.provenance?.elementsInferred ?? 0;
  const hasHet = (): boolean =>
    !!state.protein?.hetAtoms.some((a) => a.resName !== 'HOH' && a.resName !== 'WAT');

  /* Header hints, so a closed panel still reports what is going on inside it. */
  const densityHint = (): string => {
    if (state.densityLoading) return 'loading…';
    if (!state.densityMaps) return 'none';
    return state.densityShow ? `${state.densityLevel.toFixed(1)} σ` : 'available';
  };

  /* One place to collect the "this was guessed" flags for the current view, so
     the core controls can show a single compact row instead of three blocks. */
  const flags = (): string[] => {
    const out: string[] = [];
    if (ssEstimated()) out.push('helices estimated');
    if (inferredElements() > 0) out.push(`${inferredElements().toLocaleString()} elements guessed`);
    if (state.representation === 'ballstick' || hasHet()) out.push('bonds from distance');
    if (state.representation === 'surface' && state.surfaceInfo && state.surfaceInfo.spacing > 1) {
      out.push(`coarse grid ${state.surfaceInfo.spacing.toFixed(2)} Å`);
    }
    return out;
  };

  return (
    <aside
      class="pane"
      style="width:316px;flex:none;border-right:1px solid #291f17;padding:22px 18px;display:flex;flex-direction:column;gap:16px"
    >
      {/* Title */}
      <div style="display:flex;flex-direction:column;gap:4px">
        <div class="label" style="letter-spacing:0.18em">Molecular structures in 3D</div>
        <div style="font-size:23px;font-weight:700;letter-spacing:-0.02em;line-height:1.1">The Protein Viewer</div>
      </div>

      {/* ---------------------------------------------------------------- core */}

      <div class="core">
        <div class="core-label">Structure</div>
        <select
          class="field"
          value={corpusEntry(state.id) ? state.id.toUpperCase() : ''}
          onChange={(e) => {
            const id = e.currentTarget.value;
            if (id) void loadById(id);
          }}
        >
          <option value="">{state.id ? `${state.id} (not in the list)` : 'Pick a structure…'}</option>
          <For each={CORPUS}>{(c) => <option value={c.id}>{c.name} · {c.id}</option>}</For>
        </select>
        <Show when={corpusEntry(state.id)?.caveat}>
          {(caveat) => <div class="calib-note" style="color:#e8a83c">{caveat()}</div>}
        </Show>
      </div>

      <Show when={state.hasNucleic}>
        <div class="core">
          <div class="core-label">Nucleic acid</div>
          <select
            class="field"
            value={state.nucleicStyle}
            onChange={(e) => setNucleicStyle(e.currentTarget.value as NucleicStyle)}
          >
            <option value="ladder">Ladder — bases + backbone</option>
            <option value="backbone">Backbone only — trace</option>
            <option value="sticks">Sticks — atoms + bonds</option>
          </select>
          <label style="display:flex;align-items:center;gap:7px;font-size:11px;color:#8b7a65;cursor:pointer">
            <input
              type="checkbox"
              checked={state.showBasePairs}
              onChange={(e) => setShowBasePairs(e.currentTarget.checked)}
            />
            Show base pairs
          </label>
          <MethodNote id="nucleic" />
        </div>
      </Show>

      <div class="core">
        <div class="core-label">Draw as</div>
        <select
          class="field"
          value={state.representation}
          onChange={(e) => setRepresentation(e.currentTarget.value as Representation)}
        >
          <For each={REPS}>{(o) => <option value={o.id}>{o.name} — {o.note}</option>}</For>
        </select>
      </div>

      <div class="core">
        <div class="core-label">Colour by</div>
        <select
          class="field"
          value={state.colorMode}
          onChange={(e) => setColorMode(e.currentTarget.value as ColorMode)}
        >
          <For each={COLOR_MODES}>{(o) => <option value={o.id}>{o.name} — {o.note}</option>}</For>
        </select>

        <Show when={state.legend.length > 0}>
          <div style="display:grid;grid-template-columns:auto 1fr;gap:6px 9px;align-items:center;font-size:11.5px;color:#b6a692;margin-top:2px">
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
      </div>

      {/* One compact row for everything the viewer had to guess about this
          view. The detail behind each flag is in "What you're looking at". */}
      <Show when={flags().length > 0}>
        <div style="display:flex;flex-wrap:wrap;gap:5px">
          <For each={flags()}>{(f) => <span class="badge badge-warn">{f}</span>}</For>
        </div>
      </Show>

      {/* ------------------------------------------------------------- panels */}

      <Panel title="About this view" hint={corpusEntry(state.id)?.name ?? state.id}>
        <Show when={corpusEntry(state.id)}>
          {(c) => <div style="font-size:11.5px;line-height:1.55;color:#b6a692;text-wrap:pretty">{c().why}</div>}
        </Show>

        <Show when={LEGEND_UNITS[state.colorMode]}>
          <div class="calib-note">{LEGEND_UNITS[state.colorMode]}</div>
        </Show>

        {/* Secondary structure: the file's own assignment, or our guess. */}
        <Show when={state.provenance}>
          <div style="display:flex;flex-wrap:wrap;gap:5px">
            <span class="badge" classList={{ 'badge-warn': ssEstimated(), 'badge-ok': !ssEstimated() }}>
              {ssEstimated() ? 'helices and sheets: estimated' : 'helices and sheets: from the file'}
            </span>
            <span class="badge" classList={{ 'badge-warn': inferredElements() > 0, 'badge-ok': inferredElements() === 0 }}>
              {inferredElements() > 0
                ? `${inferredElements().toLocaleString()} atoms: element guessed`
                : 'every element stated'}
            </span>
          </div>
        </Show>

        <MethodNote
          id="ss"
          params={[
            ssEstimated()
              ? 'this structure: estimated, because the file does not say'
              : 'this structure: taken straight from the file',
          ]}
        />
        <Show when={inferredElements() > 0}>
          <MethodNote
            id="element"
            params={[
              `this structure: ${inferredElements().toLocaleString()} of ${(state.provenance?.elementsTotal ?? 0).toLocaleString()} atoms had to be guessed from their name`,
            ]}
          />
        </Show>
        <Show when={state.representation === 'ballstick' || hasHet()}>
          <MethodNote id="bonds" />
        </Show>
        <Show when={state.representation === 'surface'}>
          <Show when={state.surfaceInfo}>
            {(info) => (
              <div style="display:flex;flex-wrap:wrap;gap:5px">
                <span class="badge" classList={{ 'badge-warn': info().spacing > 1 }}>
                  measured every {info().spacing.toFixed(2)} Å
                </span>
                <span class="badge">{info().triangles.toLocaleString()} triangles</span>
                <Show when={info().truncated}>
                  <span class="badge badge-warn">incomplete</span>
                </Show>
              </div>
            )}
          </Show>
          <MethodNote
            id="surface"
            params={
              state.surfaceInfo
                ? [
                    `this structure: sampled every ${state.surfaceInfo.spacing.toFixed(2)} Å, ${state.surfaceInfo.gridSide} points across`,
                    `${state.surfaceInfo.triangles.toLocaleString()} triangles, drawn in ${state.surfaceInfo.ms} ms`,
                  ]
                : []
            }
          />
        </Show>
      </Panel>

      <Panel title="Load structure">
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

        <div style="display:flex;gap:8px">
          <input
            class="field"
            placeholder="or search: hemoglobin"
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
        <For each={state.searchResults}>
          {(h) => (
            <button
              class="btn btn-ghost"
              style="display:flex;align-items:center;gap:8px;text-align:left;padding:7px 9px;width:100%;font-size:11px"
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

        <button class="btn btn-ghost" style="width:100%" onClick={() => void copyLink()}>
          {copied() ? 'Link copied ✓' : 'Copy shareable link'}
        </button>
        <div class="calib-note">The URL mirrors the current view — paste it to share or to file a bug report.</div>
      </Panel>

      <Panel title="Density map" hint={densityHint()} active={state.densityShow && !!state.densityMaps}>
        <button
          class="btn btn-dark"
          style="width:100%"
          disabled={!state.densityMaps}
          onClick={() => setDensityShow(!state.densityShow)}
        >
          {state.densityShow ? 'Hide map' : 'Show map'}
        </button>
        <Show when={state.densityMaps}>
          <div class="seg">
            <button
              class="option"
              classList={{ 'is-selected': state.densityIndex === 0 }}
              onClick={() => setDensityIndex(0)}
            >
              2Fo−Fc
            </button>
            <button
              class="option"
              classList={{ 'is-selected': state.densityIndex === 1 }}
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
        <Show when={!state.densityMaps && !state.densityLoading && state.densityError}>
          <div class="calib-note">{state.densityError}</div>
        </Show>
        <MethodNote
          id="density"
          params={
            state.densityMaps
              ? [`showing: the ${state.densityMaps[state.densityIndex]?.name ?? '—'} map, contoured at ${state.densityLevel.toFixed(1)} σ`]
              : []
          }
        />
      </Panel>

      <Panel
        title="Hydration shell"
        hint={state.solvationShow ? `${state.solvationCount} waters` : 'off'}
        active={state.solvationShow}
      >
        <div class="model-flag">
          <span aria-hidden="true">▲</span>
          <span>
            A <b>model of how water packs</b>, not a simulation of real chemistry. It shows where water collects and
            how firmly it stays. It cannot tell you energies, speeds, or how long a water lingers.
          </span>
        </div>

        <button class="btn btn-dark" style="width:100%" onClick={() => setSolvationShow(!state.solvationShow)}>
          {state.solvationShow ? 'Stop model' : 'Model hydration shell'}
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
            <span>Temperature (nominal)</span>
            <span style="color:#b6a692">{state.solvationTemp} K</span>
          </div>
          <input
            type="range"
            min={TEMP_MIN}
            max={TEMP_MAX}
            step="20"
            value={state.solvationTemp}
            onChange={(e) => setSolvationTemp(+e.currentTarget.value)}
            style="width:100%"
          />
          {/* backlog3 1.8: one calibration point, and a slider that runs four
              times past it. Mark where the model was actually tuned. */}
          <div class="calib-band" aria-hidden="true">
            <div class="calib-seg" style={{ left: '0%', width: `${tempPct(T_REF)}%`, background: '#2a2118' }} />
            <div
              class="calib-seg"
              style={{
                left: `${tempPct(T_REF)}%`,
                right: '0%',
                background: 'linear-gradient(to right, #4a3620, #2a2118)',
              }}
            />
            <div class="calib-tick" style={{ left: `calc(${tempPct(T_REF)}% - 1px)` }} />
          </div>
          <div class="calib-note">{calibNote()}</div>

          <Show when={state.solvationReadout}>
            {(r) => (
              <>
                <div style="font-family:'IBM Plex Mono',monospace;font-size:11px;line-height:1.7;color:#8b7a65">
                  first shell <b style="color:#76ecff">{r().firstShell}</b>
                  {' · '}second <b style="color:#3f7fc4">{r().secondShell}</b>
                  {' · '}bulk <b>{r().bulk}</b>
                  <br />
                  moving <b style="color:#b6a692">{speedRatio().toFixed(2)}×</b>
                  <span style="color:#6d5d4a"> as fast as at {T_REF} K</span>
                  <Show when={r().orderN > 0}>
                    <br />
                    lined up <b style="color:#76ecff">{r().order.toFixed(2)}</b>
                    <span style="color:#6d5d4a"> across {r().orderN} waters touching the surface</span>
                  </Show>
                </div>
                <Show when={r().gr.length > 0 && r().grMax > 0}>
                  <Rdf
                    g={r().gr}
                    rMax={r().grMax}
                    peak={r().grPeak}
                    peakR={r().grPeakR}
                    samples={r().grSamples}
                    underSolvated={underSolvated()}
                  />
                </Show>
              </>
            )}
          </Show>
        </Show>

        <MethodNote
          id="solvation"
          params={[
            `this run: ${state.solvationCount} waters at ${state.solvationTemp} K`,
            `protein's grip on water: ${Math.round(bindScale(state.solvationTemp) * 100)}% of its tuned strength`,
          ]}
        />
      </Panel>

      <Panel
        title="Observed waters"
        hint={state.showWaters ? 'shown' : 'hidden'}
        active={state.showWaters}
      >
        <div class="calib-note">
          Real water positions recorded by the experiment — measurements, not the model above. Only water held still
          enough to be pinned down shows up; the rest was moving too freely to be seen.
        </div>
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
      </Panel>

      <Panel title="Figure mode" hint={state.figure.on ? 'on' : 'off'} active={state.figure.on}>
        <button
          class="btn"
          classList={{ 'btn-primary': state.figure.on, 'btn-dark': !state.figure.on }}
          style="width:100%"
          onClick={() => setFigureOn(!state.figure.on)}
        >
          {state.figure.on ? 'Figure mode is on' : 'Switch to figure mode'}
        </button>
        <div class="calib-note">
          Turns off every visual effect, uses a plain background, removes the perspective distortion, smooths the edges
          and relights the scene so it reads on paper. This is the version to put in a paper, poster or slide.
        </div>
        <Show when={state.figure.on}>
          <div class="core-label">Background</div>
          <div class="seg">
            <For each={FIGURE_BACKGROUNDS}>
              {(b) => (
                <button
                  class="option"
                  classList={{ 'is-selected': state.figure.background === b.value }}
                  onClick={() => setFigureBackground(b.value)}
                >
                  {b.label}
                </button>
              )}
            </For>
          </div>
        </Show>
      </Panel>

      <Panel title="Export" hint={state.exporting ? 'rendering…' : undefined}>
        <select
          class="field"
          value={state.exportPreset}
          onChange={(e) => setExportPreset(e.currentTarget.value as ExportPresetId)}
        >
          <For each={EXPORT_PRESETS}>{(p) => <option value={p.id}>{p.label}</option>}</For>
        </select>
        <div class="calib-note">
          {(() => (EXPORT_PRESETS.find((x) => x.id === state.exportPreset) ?? EXPORT_PRESETS[0]).description)()}
        </div>

        <label style="display:flex;align-items:center;gap:8px;font-size:11px;color:#b6a692;cursor:pointer">
          <input
            type="checkbox"
            checked={state.exportTransparent}
            onChange={(e) => setExportTransparent(e.currentTarget.checked)}
          />
          Transparent background
        </label>
        <label style="display:flex;align-items:center;gap:8px;font-size:11px;color:#b6a692;cursor:pointer">
          <input
            type="checkbox"
            checked={state.autoCopyCaption}
            onChange={(e) => setAutoCopyCaption(e.currentTarget.checked)}
          />
          Copy caption when exporting
        </label>

        <div style="display:flex;gap:8px">
          <button
            class="btn btn-primary"
            style="flex:1"
            disabled={state.exporting || !state.protein}
            onClick={() => requestExport()}
          >
            {state.exporting ? 'Rendering…' : 'Export PNG'}
          </button>
          <button class="btn btn-dark" style="flex:1" disabled={!state.protein} onClick={() => copyFigureCaption()}>
            Copy caption
          </button>
        </div>

        <div style="display:flex;gap:8px">
          <button class="btn btn-dark" style="flex:1;font-size:11px" disabled={!state.protein} onClick={() => requestSvgExport()}>
            3D as SVG
          </button>
          <button class="btn btn-dark" style="flex:1;font-size:11px" disabled={!state.protein} onClick={() => exportSequenceSvg()}>
            Sequence SVG
          </button>
        </div>

        <Show when={state.protein}>
          <details>
            <summary style="font-size:10px;letter-spacing:0.08em;text-transform:uppercase;color:#8b7a65;font-family:'IBM Plex Mono',monospace;cursor:pointer">
              Caption stub
            </summary>
            <div style="font-size:10px;line-height:1.45;color:#b6a692;max-height:110px;overflow-y:auto;text-wrap:pretty;font-style:italic;margin-top:6px">
              {generateFigureCaption(state)}
            </div>
          </details>
        </Show>
      </Panel>

      <Panel
        title="Post FX"
        hint={state.figure.on ? 'off in figure mode' : state.fx.filter((f) => f.on).length ? `${state.fx.filter((f) => f.on).length} on` : 'bloom only'}
        active={!state.figure.on && state.fx.some((f) => f.on)}
      >
        <Show when={state.figure.on}>
          <div class="calib-note" style="color:#e8a83c">
            Switched off while figure mode is on — none of these are applied, and the keys do nothing.
          </div>
        </Show>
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
        <div class="calib-note">
          Start cycles the hue; Stop saves the current colour. Bloom is always on — press a key to toggle the rest.
        </div>
      </Panel>

      {/* Footer hint */}
      <div style="margin-top:auto;font-family:'IBM Plex Mono',monospace;font-size:10.5px;line-height:1.6;color:#6d5d4a">
        Drag to rotate · scroll to zoom<br />Click a residue to inspect it.
      </div>
    </aside>
  );
}
