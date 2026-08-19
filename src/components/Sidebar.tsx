/*
 * Sidebar — the left control pane: structure loader (PDB ID + local file),
 * representation / color pickers, color legend, post-FX readout and a footer
 * hint. Mirrors the A* reference panels.
 *
 * Every control that drives a derived quantity carries its method note and its
 * provenance next to it (backlog3 §1): a number on screen is a claim, and the
 * qualifier has to travel with the claim rather than living in a source
 * comment nobody reads.
 */
import { createSignal, onCleanup } from 'solid-js';
import { For, Show } from 'solid-js';
import MethodNote from './MethodNote';
import Rdf from './Rdf';
import { T_REF, T_MELT, bindScale } from '../lib/solvation/calibration';
import type { ColorMode } from '../lib/types';
import { CORPUS, corpusEntry } from '../lib/corpus';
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
  setFigureOn,
  setFigureBackground,
  setFigureAo,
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
  { id: 'chain', name: 'Chain', note: 'per polymer chain' },
  { id: 'rainbow', name: 'Rainbow N→C', note: 'along the sequence' },
  { id: 'bfactor', name: 'B-factor', note: 'blue → red' },
  { id: 'hydrophobicity', name: 'Hydrophobicity', note: 'residue type' },
  { id: 'charge', name: 'Charge', note: 'acidic · basic' },
  { id: 'hydropathy', name: 'Hydropathy', note: 'Kyte–Doolittle' },
  { id: 'element', name: 'Element', note: 'ball & stick only' },
] as const;

/*
 * What the colour actually encodes, and in what units (backlog3 1.2). The
 * legend is a column of swatches with no axis and no dimension, so a B-factor
 * ramp and a dimensionless hydropathy scale look like the same kind of claim.
 * These say which is which. Modes whose legend is already self-describing
 * (chain, element) are deliberately absent.
 */
const LEGEND_UNITS: Partial<Record<ColorMode, string>> = {
  ss: 'Colour marks the shape each part of the chain folds into — no numbers involved.',
  rainbow: 'Colour follows position along the chain, from the start of the protein to the end.',
  bfactor:
    'How much each atom wobbles or is blurred in the experiment, measured in Å². Red is the most blurred part of THIS structure and blue the least — the scale resets for every structure, so colours cannot be compared between them.',
  hydrophobicity: 'Colour marks the chemical family of each amino acid — no numbers involved.',
  charge: 'Electrical charge on each side chain under normal conditions: positive, negative or neutral.',
  hydropathy:
    'How strongly each amino acid avoids water, on a standard scale running from −4.5 (loves water) to +4.5 (avoids it).',
};

/* Temperature slider bounds — the calibration band below has to agree with the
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
     not: 1B7T at 1200 waters gives 821 first / 8 second, 1UBQ gives 581 / 486.
     --- */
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

        {/* backlog3 2.1: the ten structures the viewer is regression-tested
            against, offered as a starting point. Everything here has recorded
            numbers behind it in fixtures/SNAPSHOT.md — including the three that
            the viewer currently handles badly, which are in the list on
            purpose. */}
        <select
          class="field"
          value={corpusEntry(state.id) ? state.id.toUpperCase() : ''}
          onChange={(e) => {
            const id = e.currentTarget.value;
            if (id) void loadById(id);
          }}
        >
          <option value="">Pick a structure to look at…</option>
          <For each={CORPUS}>
            {(c) => (
              <option value={c.id}>
                {c.name} · {c.id}
              </option>
            )}
          </For>
        </select>
        <Show when={corpusEntry(state.id)}>
          {(c) => (
            <>
              <div style="font-size:11px;line-height:1.55;color:#b6a692;text-wrap:pretty">{c().why}</div>
              <Show when={c().caveat}>
                <div class="calib-note" style="color:#e8a83c">{c().caveat}</div>
              </Show>
            </>
          )}
        </Show>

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

        {/* backlog3 1.7: the surface grid is capped for memory, so its spacing
            depends on how big the structure is. Say which one is on screen —
            detail finer than the spacing is an artefact of the marcher. */}
        <Show when={state.representation === 'surface'}>
          <Show when={state.surfaceInfo} fallback={<div class="calib-note">Building the surface…</div>}>
            {(info) => (
              <>
                <div style="display:flex;flex-wrap:wrap;gap:6px">
                  <span class="badge" classList={{ 'badge-warn': info().spacing > 1 }}>
                    measured every {info().spacing.toFixed(2)} Å
                  </span>
                  <span class="badge">{info().triangles.toLocaleString()} triangles</span>
                  <Show when={info().truncated}>
                    <span class="badge badge-warn">incomplete</span>
                  </Show>
                </div>
                <div class="calib-note">
                  {info().spacing > 1
                    ? `This structure was too big to measure finely, so the surface was sampled only every ${info().spacing.toFixed(2)} Å — quite coarse. Anything narrower than that has been smoothed away, and small pockets will have closed over entirely.`
                    : `The surface was sampled every ${info().spacing.toFixed(2)} Å. Anything narrower than that has been smoothed away.`}
                </div>
              </>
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

        {/* backlog3 1.6: bonds are a distance rule wherever they are drawn —
            ball & stick, and the ligand overlay, which is always on. */}
        <Show when={state.representation === 'ballstick' || hasHet()}>
          <div style="display:flex;flex-wrap:wrap;gap:6px">
            <span class="badge badge-warn">bonds guessed from distance</span>
            <Show when={state.representation !== 'ballstick'}>
              <span class="badge">applies to the ligands shown</span>
            </Show>
          </div>
          <div class="calib-note">
            Atoms are joined if they are close together, with no chemistry behind it. Disulfide bridges are just too
            long to make the cut and are missing, and atoms that merely sit close can end up joined.
          </div>
          <MethodNote id="bonds" />
        </Show>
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

        {/* backlog3 1.2: say what the colour encodes and in what units. A
            swatch column alone makes a dimensioned quantity and a categorical
            one look like the same kind of claim. */}
        <Show when={LEGEND_UNITS[state.colorMode]}>
          <div class="calib-note">{LEGEND_UNITS[state.colorMode]}</div>
        </Show>

        {/* backlog3 1.6: secondary structure is either the depositor's own
            assignment or our geometric guess, and on screen they look
            identical. This is where the difference gets said. */}
        <Show when={state.colorMode === 'ss' && state.provenance}>
          <div style="display:flex;flex-wrap:wrap;gap:6px">
            <span class="badge" classList={{ 'badge-warn': ssEstimated(), 'badge-ok': !ssEstimated() }}>
              {ssEstimated() ? 'helices and sheets: estimated' : 'helices and sheets: from the file'}
            </span>
          </div>
          <Show when={ssEstimated()}>
            <div class="calib-note">
              This file does not say where its helices and sheets are, so the viewer worked them out from the shape of
              the chain. It is a reasonable guess rather than the standard method, and it tends to make helices and
              sheets look longer than they really are.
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
        </Show>

        {/* backlog3 1.6: an element inferred from a right-justified atom name
            can be silently wrong, and element drives radius as well as colour. */}
        <Show when={state.colorMode === 'element' && state.provenance}>
          <div style="display:flex;flex-wrap:wrap;gap:6px">
            <span class="badge" classList={{ 'badge-warn': inferredElements() > 0, 'badge-ok': inferredElements() === 0 }}>
              {inferredElements() > 0
                ? `${inferredElements().toLocaleString()} atoms: element guessed`
                : 'every element stated in the file'}
            </span>
          </div>
          <Show when={inferredElements() > 0}>
            <div class="calib-note">
              The file did not state what those atoms are, so the viewer worked it out from their names. That is
              reliable for common elements and genuinely ambiguous for two-letter ones — an atom written "FE" comes out
              as fluorine rather than iron.
            </div>
          </Show>
          <MethodNote
            id="element"
            params={[
              `this structure: ${inferredElements().toLocaleString()} of ${(state.provenance?.elementsTotal ?? 0).toLocaleString()} atoms had to be guessed from their name`,
            ]}
          />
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
        <Show when={state.densityMaps}>
          <div class="calib-note">
            The level is measured against how much this particular map varies, so the same setting means a different
            amount of density on a different structure. Do not compare levels between entries.
          </div>
        </Show>
        <MethodNote
          id="density"
          params={
            state.densityMaps
              ? [`showing: the ${state.densityMaps[state.densityIndex]?.name ?? '—'} map, contoured at ${state.densityLevel.toFixed(1)} σ`]
              : []
          }
        />
      </section>

      {/* Hydration shell (ported from the physics project) + crystallographic
          water overlay.

          backlog3 1.1: this panel used to say "Simulate solvent", show a
          temperature in kelvin and report a speed in Å/s — the vocabulary of an
          explicit-solvent MD run, over a Langevin-thermostatted rigid-body
          model with hand-tuned wells. The model is a good one for what it is;
          the labelling was the problem. */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">Hydration shell</div>

        <div class="model-flag">
          <span aria-hidden="true">▲</span>
          <span>
            This is a <b>model of how water packs around the protein</b>, not a simulation of real chemistry. It shows
            you where water collects and how firmly it stays there. It cannot tell you energies, speeds, or how long
            any water molecule lingers.
          </span>
        </div>

        <button
          class="btn btn-dark"
          style="width:100%"
          onClick={() => setSolvationShow(!state.solvationShow)}
        >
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
            <div
              class="calib-seg"
              style={{ left: '0%', width: `${tempPct(T_REF)}%`, background: '#2a2118' }}
            />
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
                  {/* backlog3 1.2: solver units, reported against the reference
                      they are meaningful relative to — not as a fake Å/s. */}
                  moving <b style="color:#b6a692">{speedRatio().toFixed(2)}×</b>
                  <span style="color:#6d5d4a"> as fast as at {T_REF} K</span>
                  {/* backlog3 1.4: computed all along, displayed for the first
                      time — with the definition attached. */}
                  <Show when={r().orderN > 0}>
                    <br />
                    lined up <b style="color:#76ecff">{r().order.toFixed(2)}</b>
                    <span style="color:#6d5d4a"> across {r().orderN} waters touching the surface</span>
                  </Show>
                </div>
                <div class="calib-note">
                  Water has a positive end and a negative end, so the protein pulls it into a preferred orientation.
                  "Lined up" scores how well the touching waters have obeyed: 1.00 is perfectly aligned, 0 is pointing
                  every which way.
                </div>

                {/* backlog3 1.3: the force field normalises this every report
                    and it used to stop at the worker boundary. It is the one
                    plot that lets the shell be judged rather than asserted. */}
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
      </section>

      {/* Crystallographic waters are observed coordinates, not model output —
          they must not sit under the hydration model's "not MD" banner and
          inherit a caveat that does not apply to them (backlog3 1.1). */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">Crystallographic waters</div>
        <div class="calib-note">
          Real water positions recorded by the experiment — measurements, not the model above. Only water held still
          enough to be pinned down shows up here; the rest was moving too freely to be seen at all.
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
      </section>

      {/* Figure mode (backlog3 3.1) — the switch that makes the viewer usable
          for a paper without a tour of the settings. */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">Figure mode</div>
        <button
          class="btn"
          classList={{ 'btn-primary': state.figure.on, 'btn-dark': !state.figure.on }}
          style="width:100%"
          onClick={() => setFigureOn(!state.figure.on)}
        >
          {state.figure.on ? 'Figure mode is on' : 'Switch to figure mode'}
        </button>
        <div style="font-size:10.5px;line-height:1.55;color:#6d5d4a;text-wrap:pretty">
          Turns off every visual effect, puts the scene on a plain background, removes the perspective distortion,
          smooths the edges, and relights the scene so it reads correctly on paper. This is the version to put in a
          paper, a poster or a slide.
        </div>

        <Show when={state.figure.on}>
          <div class="label" style="margin-top:2px">Background</div>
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

          <div style="display:flex;align-items:center;justify-content:space-between;margin-top:2px">
            <div class="label" style="margin-bottom:0">Ambient occlusion</div>
            <button
              class="btn btn-ghost"
              style="padding:2px 8px;font-size:10.5px"
              classList={{ 'btn-primary': state.figure.ao !== false, 'btn-dark': state.figure.ao === false }}
              onClick={() => setFigureAo(state.figure.ao === false ? true : false)}
            >
              {state.figure.ao !== false ? 'On (crease shading)' : 'Off'}
            </button>
          </div>
          <div style="font-size:10px;line-height:1.45;color:#6d5d4a">
            Shades internal crevices and grooves so folds and pockets read clearly in greyscale print.
          </div>
        </Show>
      </section>

      {/* High-resolution print export (backlog3 3.4 & 3.6) */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">Print export (300 / 600 DPI)</div>
        <div style="font-size:10.5px;line-height:1.55;color:#6d5d4a;text-wrap:pretty">
          Deterministic render off the animation loop at target physical size and DPI, embedding PNG physical resolution (pHYs) metadata.
        </div>

        <select
          class="btn btn-dark"
          style="width:100%;font-size:11px;padding:6px 8px;cursor:pointer;background:#18130e;color:#e8a83c;border:1px solid #3d3224;border-radius:4px"
          value={state.exportPreset}
          onChange={(e) => setExportPreset(e.currentTarget.value as ExportPresetId)}
        >
          <For each={EXPORT_PRESETS}>
            {(p) => <option value={p.id}>{p.label}</option>}
          </For>
        </select>

        <div style="font-size:10.5px;line-height:1.4;color:#b6a692;font-family:'IBM Plex Mono',monospace">
          {(() => {
            const p = EXPORT_PRESETS.find((x) => x.id === state.exportPreset) ?? EXPORT_PRESETS[0];
            return p.description;
          })()}
        </div>

        <div style="display:flex;flex-direction:column;gap:6px">
          <label style="display:flex;align-items:center;gap:8px;font-size:11px;color:#b6a692;cursor:pointer">
            <input
              type="checkbox"
              checked={state.exportTransparent}
              onChange={(e) => setExportTransparent(e.currentTarget.checked)}
            />
            Transparent background (alpha)
          </label>

          <label style="display:flex;align-items:center;gap:8px;font-size:11px;color:#b6a692;cursor:pointer">
            <input
              type="checkbox"
              checked={state.autoCopyCaption}
              onChange={(e) => setAutoCopyCaption(e.currentTarget.checked)}
            />
            Auto-copy caption stub on export
          </label>
        </div>

        <div style="display:flex;gap:8px">
          <button
            class="btn btn-primary"
            style="flex:1"
            disabled={state.exporting || !state.protein}
            onClick={() => requestExport()}
          >
            {state.exporting ? 'Rendering…' : 'Export PNG'}
          </button>
          <button
            class="btn btn-dark"
            style="flex:1"
            disabled={!state.protein}
            onClick={() => copyFigureCaption()}
            title="Copy figure caption stub with methods and hidden elements (backlog3 3.6)"
          >
            Copy caption
          </button>
        </div>

        {/* Auto-generated figure caption stub (backlog3 3.6) */}
        <Show when={state.protein}>
          <div style="display:flex;flex-direction:column;gap:4px;padding:8px 10px;background:#0d0a07;border:1px solid #291f17;border-radius:4px">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <span style="font-size:9.5px;letter-spacing:0.08em;text-transform:uppercase;color:#8b7a65;font-family:'IBM Plex Mono',monospace">Caption Stub</span>
              <button
                class="btn btn-ghost"
                style="font-size:9.5px;padding:1px 6px;color:#e8a83c"
                onClick={() => copyFigureCaption()}
              >
                Copy
              </button>
            </div>
            <div style="font-size:10px;line-height:1.45;color:#b6a692;max-height:80px;overflow-y:auto;text-wrap:pretty;font-style:italic">
              {generateFigureCaption(state)}
            </div>
          </div>
        </Show>

        {/* Vector SVG Export (backlog3 3.5) */}
        <div class="label" style="margin-top:4px">Vector export (SVG)</div>
        <div style="display:flex;gap:8px">
          <button
            class="btn btn-dark"
            style="flex:1;font-size:11px"
            disabled={!state.protein}
            onClick={() => requestSvgExport()}
            title="Export 3D scene representation as scalable vector SVG line-art"
          >
            Export 3D SVG
          </button>
          <button
            class="btn btn-dark"
            style="flex:1;font-size:11px"
            disabled={!state.protein}
            onClick={() => exportSequenceSvg()}
            title="Export sequence ribbon with chain headers and secondary structure as vector SVG"
          >
            Sequence SVG
          </button>
        </div>
      </section>

      {/* Post FX */}
      <section
        style={{
          display: 'flex',
          'flex-direction': 'column',
          gap: '10px',
          opacity: state.figure.on ? '0.45' : '1',
        }}
      >
        <div class="label">Post FX</div>
        <Show when={state.figure.on}>
          <div style="font-size:10.5px;line-height:1.5;color:#e8a83c">
            Switched off while figure mode is on — none of these are being applied, and the keys do nothing.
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
