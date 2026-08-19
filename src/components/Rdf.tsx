/*
 * Rdf — the water–solute radial distribution function g(r) (backlog3 1.3).
 *
 * The force field already accumulates and normalises this every report:
 * histogram water–polar-atom separations, divide by the ideal-gas shell
 * 4πr²·dr·ρ·(polar atoms)·(samples). It was being computed correctly and then
 * dropped at the worker→page boundary, so the panel asserted a hydration shell
 * without ever showing the one plot that demonstrates it.
 *
 * What to read: the first peak is the ordered shell. Its position says how far
 * water sits from the solute, its height says how much denser than bulk that
 * layer is, and g → 1 at long range says the model recovers bulk water. A model
 * with no structure would be flat at 1 everywhere.
 *
 * Two things can make the curve a lie, and both are reported rather than
 * hidden (backlog3 1.3):
 *
 *  1. Too few samples. The histogram accumulates from the start of a run and
 *     takes tens of seconds to mean anything — read a second in it will report
 *     a 14× peak on one structure and a 0.3× peak on another, both noise.
 *  2. No bulk phase. g(r) is normalised against bulk water density, which
 *     assumes the box actually contains bulk water. Put too few waters around
 *     too large a solute and nearly all of them end up in contact with it: the
 *     second shell never forms, there is no bulk to normalise against, and the
 *     peak height inflates without meaning. Measured on 1B7T at 1200 waters —
 *     821 first shell, 8 second, and a 21.9× peak against 1UBQ's 3.5×.
 */
import { For, Show } from 'solid-js';
import { downloadText } from '../lib/export';

const W = 272;
const H = 104;
const L = 26; // left gutter for the g axis
const R = 6;
const T = 8;
const B = 22; // bottom gutter for the r axis

/** Below this many histogram samples the curve is not worth quoting a peak off. */
const SETTLED = 60;

export default function Rdf(props: {
  g: number[];
  rMax: number;
  peak: number;
  peakR: number;
  samples: number;
  /** True when the second shell never formed — see the header note. */
  underSolvated: boolean;
}) {
  const settled = () => props.samples >= SETTLED;
  const trustworthy = () => settled() && !props.underSolvated;
  const yMax = () => Math.max(2, Math.ceil((props.peak || 0) * 1.2 * 2) / 2);
  const x = (r: number) => L + (r / props.rMax) * (W - L - R);
  const y = (g: number) => H - B - (g / yMax()) * (H - T - B);

  const path = () => {
    const g = props.g;
    const n = g.length;
    if (!n) return '';
    let d = '';
    for (let i = 0; i < n; i++) {
      const r = ((i + 0.5) * props.rMax) / n;
      d += `${i ? 'L' : 'M'}${x(r).toFixed(1)} ${y(g[i]).toFixed(1)}`;
    }
    return d;
  };

  /** Even ångströms up to the cutoff — the range is 7 Å, so 0/2/4/6 fits. */
  const rTicks = () => {
    const out: number[] = [];
    for (let r = 0; r <= props.rMax + 1e-6; r += 2) out.push(r);
    return out;
  };

  const hasPeak = () => props.peak > 0 && props.peakR > 0;
  let svgRef!: SVGSVGElement;

  const exportSvg = () => {
    if (!svgRef) return;
    const serializer = new XMLSerializer();
    let str = serializer.serializeToString(svgRef);
    if (!str.startsWith('<?xml')) str = '<?xml version="1.0" encoding="UTF-8"?>\n' + str;
    downloadText(str, 'solvation_rdf_gr_plot.svg');
  };

  return (
    <div style="display:flex;flex-direction:column;gap:4px;position:relative">
      <div style="position:relative">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          style="width:100%;height:auto;display:block;background:#0d0a07"
          role="img"
          aria-label="How crowded water is at each distance from the protein"
        >
          {/* g = 1: bulk water. The curve returning to this line is the check
              that the box is big enough to contain a shell at all. */}
          <line x1={L} y1={y(1)} x2={W - R} y2={y(1)} stroke="#4d3b2c" stroke-width="1" stroke-dasharray="3 3" />
          <text x={L - 5} y={y(1) + 3} text-anchor="end" fill="#6d5d4a" font-size="8" font-family="'IBM Plex Mono',monospace">1</text>
          <text x={L - 5} y={y(yMax()) + 3} text-anchor="end" fill="#6d5d4a" font-size="8" font-family="'IBM Plex Mono',monospace">{yMax().toFixed(1)}</text>

          {/* axes */}
          <line x1={L} y1={T} x2={L} y2={H - B} stroke="#33271d" stroke-width="1" />
          <line x1={L} y1={H - B} x2={W - R} y2={H - B} stroke="#33271d" stroke-width="1" />
          <For each={rTicks()}>
            {(r) => (
              <>
                <line x1={x(r)} y1={H - B} x2={x(r)} y2={H - B + 3} stroke="#33271d" stroke-width="1" />
                <text x={x(r)} y={H - B + 12} text-anchor="middle" fill="#6d5d4a" font-size="8" font-family="'IBM Plex Mono',monospace">{r}</text>
              </>
            )}
          </For>
          <text x={(L + W - R) / 2} y={H - 2} text-anchor="middle" fill="#6d5d4a" font-size="8" font-family="'IBM Plex Mono',monospace">distance from protein (Å)</text>

          {/* the first peak — the ordered layer */}
          <Show when={hasPeak()}>
            <line x1={x(props.peakR)} y1={y(props.peak)} x2={x(props.peakR)} y2={H - B} stroke="#76ecff" stroke-width="1" stroke-dasharray="2 2" opacity="0.5" />
          </Show>

          <path
            d={path()}
            fill="none"
            stroke="#76ecff"
            stroke-width="1.5"
            stroke-linejoin="round"
            opacity={trustworthy() ? 1 : 0.45}
          />
        </svg>

        <button
          class="btn btn-ghost"
          style="position:absolute;top:2px;right:4px;font-size:9px;padding:1px 5px;color:#8b7a65;border:1px solid #33271d"
          onClick={exportSvg}
          title="Download g(r) plot as vector SVG"
        >
          SVG
        </button>
      </div>

      <div style="font-family:'IBM Plex Mono',monospace;font-size:10px;color:#6d5d4a;line-height:1.5">
        How crowded water is at each distance from the protein. The dashed line marks ordinary water — a spike above it
        means water is stacking up there.
        <Show when={hasPeak()} fallback={<> Still collecting…</>}>
          <br />
          Water is <b style="color:#76ecff;font-weight:500">{props.peak.toFixed(1)}×</b> as crowded as normal at{' '}
          <b style="color:#76ecff;font-weight:500">{props.peakR.toFixed(1)} Å</b> out.
        </Show>
        <br />
        <Show
          when={settled()}
          fallback={
            <span style="color:#e8a83c">
              Only {props.samples} readings so far — give it a moment before believing the shape.
            </span>
          }
        >
          Averaged over {props.samples.toLocaleString()} readings. Starts again if you change the temperature.
        </Show>
        <Show when={props.underSolvated}>
          <br />
          <span style="color:#e0603c">
            There is not enough water in the box for a protein this size — nearly all of it is stuck against the
            surface, with none left over behaving as ordinary water. Without that to compare against, the height of
            this peak means nothing. Turn the water count up.
          </span>
        </Show>
      </div>
    </div>
  );
}
