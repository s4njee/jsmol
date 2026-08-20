/*
 * Canvas — the center pane. Mounts the imperative ProteinViewer into the host
 * div, wires its callbacks to the store, and layers the stats row, status line
 * and loading indicator above the scene. Also handles drag & drop of local
 * .pdb / .ent files.
 */
import { createEffect, onCleanup } from 'solid-js';
import { For, Show } from 'solid-js';
import { ProteinViewer } from '../lib/protein';
import SequenceStrip from './SequenceStrip';
import { findResidue } from '../lib/url';
import { state, setSelection, setHover, setFxRows, setStatus, setHueMode, setSolvationReadout, setSurfaceInfo, loadFile, setExporting, copyFigureCaption } from '../store';
import { calcExportDimensions, downloadBlob, downloadText } from '../lib/export';

export default function Canvas() {
  let viewer: ProteinViewer | null = null;
  let containerEl: HTMLDivElement | null = null;
  // Guards the selection→viewer effect below against the viewer→store→viewer
  // round-trip (a 3D click sets both sides to the same residue).
  let lastSelKey: string | null = null;

  // The viewer is created in the host's ref callback — it fires exactly when
  // the element mounts, so the constructor never sees an undefined host (a
  // ref-timing edge under hot reload / first paint), and the guard makes it
  // idempotent if the ref fires again.
  const hostRef = (el: HTMLDivElement) => {
    if (!el || viewer) return;
    containerEl = el;
    viewer = new ProteinViewer(el, {
      onPick: setSelection,
      onHover: setHover,
      onFx: setFxRows,
      onStatus: setStatus,
      onHue: setHueMode,
      onSolvation: setSolvationReadout,
      onSurface: setSurfaceInfo,
    });
    setFxRows(viewer.getFxRows());
  };

  onCleanup(() => {
    viewer?.dispose();
    viewer = null;
  });

  createEffect(() => {
    const p = state.protein;
    if (p && viewer) viewer.load(p);
  });

  createEffect(() => {
    if (!viewer) return;
    viewer.setRepresentation(state.representation);
    viewer.setColorMode(state.colorMode);
    viewer.setNucleicStyle(state.nucleicStyle);
    viewer.setShowBasePairs(state.showBasePairs);
  });

  // Start/Stop + Restart buttons: forward each click to the viewer's hue machine.
  createEffect(() => {
    const tick = state.hueToggleTick;
    if (tick > 0 && viewer) viewer.toggleHue();
  });
  createEffect(() => {
    const tick = state.hueRestartTick;
    if (tick > 0 && viewer) viewer.restartHue();
  });

  // Density overlay: maps + contour settings → viewer.
  createEffect(() => {
    if (!viewer) return;
    viewer.applyDensity(state.densityMaps, {
      show: state.densityShow,
      index: state.densityIndex,
      levelSigma: state.densityLevel,
    });
  });

  // Figure mode: the print-ready preset (backlog3 3.1).
  createEffect(() => {
    if (!viewer) return;
    viewer.applyFigure({ on: state.figure.on, background: state.figure.background });
  });

  // Solvation: simulation + crystallographic-water overlay → viewer.
  createEffect(() => {
    if (!viewer) return;
    viewer.applySolvation({
      showSim: state.solvationShow,
      count: state.solvationCount,
      temp: state.solvationTemp,
      showWaters: state.showWaters,
      waterScale: state.waterScale,
    });
  });

  // High-resolution deterministic export (backlog3 3.4)
  createEffect(async () => {
    const tick = state.exportRequestTick;
    if (tick <= 0 || !viewer) return;
    const p = state.protein;
    const id = p?.id ? p.id.toLowerCase() : 'structure';
    const rep = state.representation;
    const preset = state.exportPreset;
    const w = containerEl?.clientWidth || 800;
    const h = containerEl?.clientHeight || 600;
    const dims = calcExportDimensions(preset, w, h);
    const filename = `${id}_${rep}_${dims.width}x${dims.height}_${dims.dpi}dpi.png`;

    setExporting(true);
    setStatus(`Rendering high-res print export (${dims.width} × ${dims.height} px @ ${dims.dpi} DPI)…`, '#e8a83c');
    try {
      const blob = await viewer.exportImage({
        width: dims.width,
        height: dims.height,
        dpi: dims.dpi,
        transparent: state.exportTransparent,
      });
      downloadBlob(blob, filename);
      if (state.autoCopyCaption) {
        copyFigureCaption();
        setStatus(`Exported ${filename} & copied figure caption`, '#b6a692');
      } else {
        setStatus(`Exported ${filename} (${dims.width} × ${dims.height} px, ${dims.dpi} DPI)`, '#b6a692');
      }
    } catch (err) {
      setStatus(`Export failed — ${err instanceof Error ? err.message : String(err)}`, '#e0603c');
    } finally {
      setExporting(false);
    }
  });

  // Vector SVG export (backlog3 3.5)
  createEffect(() => {
    const tick = state.svgExportRequestTick;
    if (tick <= 0 || !viewer) return;
    const p = state.protein;
    const id = p?.id ? p.id.toLowerCase() : 'structure';
    const rep = state.representation;
    const w = containerEl?.clientWidth || 800;
    const h = containerEl?.clientHeight || 600;
    const filename = `${id}_${rep}_vector.svg`;

    setStatus(`Rendering vector SVG export (${filename})…`, '#e8a83c');
    try {
      const svg = viewer.exportSvg({ width: w, height: h });
      downloadText(svg, filename);
      if (state.autoCopyCaption) {
        copyFigureCaption();
        setStatus(`Exported ${filename} & copied figure caption`, '#b6a692');
      } else {
        setStatus(`Exported ${filename}`, '#b6a692');
      }
    } catch (err) {
      setStatus(`Vector export failed — ${err instanceof Error ? err.message : String(err)}`, '#e0603c');
    }
  });

  // Backlog 5.1: a selection that arrived via the URL (or any programmatic
  // selection) must light up in 3D, not just in the panels. 3D and strip
  // clicks already set the viewer's own selection, so this resolves the same
  // residue again and settles — lastSelKey breaks the round-trip.
  createEffect(() => {
    const p = state.protein;
    if (!viewer || !p) return;
    const sel = state.selection;
    if (!sel) {
      lastSelKey = null;
      return;
    }
    const key = `${sel.chain}:${sel.num}`;
    if (key === lastSelKey) return;
    lastSelKey = key;
    const res = findResidue(p, sel.chain, sel.num);
    if (res) viewer.selectResidue(res);
  });

  return (
    <div style="display:flex;flex-direction:column;flex:1;min-width:0">
      {/* The figure-mode class lands on the wrapper as well as on the viewer's
          own host, because the stats row and status line are siblings of the
          host rather than children of it (backlog3 3.1). */}
      <div style="position:relative;flex:1;min-width:0" classList={{ 'figure-mode': state.figure.on }}>
        <div
          ref={hostRef}
          style="position:absolute;inset:0"
          onDragOver={(e) => {
            e.preventDefault();
          }}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer?.files?.[0];
            if (f) void loadFile(f);
          }}
        />

        {/* Stats row */}
        <div
          data-chrome
          style="position:absolute;left:22px;top:20px;display:flex;gap:22px;font-family:'IBM Plex Mono',monospace;pointer-events:none"
        >
          <For each={state.stats}>
            {(s) => (
              <div style="display:flex;flex-direction:column;gap:3px">
                <div class="stat-label">{s.label}</div>
                <div class="stat-value" style={{ color: s.color }}>{s.value}</div>
              </div>
            )}
          </For>
        </div>

        {/* Status line */}
        <div
          data-chrome
          data-status
          style={`position:absolute;left:22px;bottom:20px;font-family:'IBM Plex Mono',monospace;font-size:12px;color:${state.statusColor};pointer-events:none`}
        >
          {state.status}
        </div>

        {/* Loading indicator */}
        <Show when={state.loading}>
          <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-family:'IBM Plex Mono',monospace;font-size:12px;color:#6d5d4a;pointer-events:none">
            Loading…
          </div>
        </Show>
      </div>

      {/* Sequence strip (backlog 2.1): click a letter to select + focus it */}
      <SequenceStrip onPick={(res) => viewer?.selectResidue(res)} />
    </div>
  );
}
