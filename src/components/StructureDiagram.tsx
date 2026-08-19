/*
 * StructureDiagram — renders a SMILES string as a 2D chemical structure with
 * smiles-drawer's SVG drawer, themed dark to sit in the info panel. The drawer
 * creates a fresh <svg> per draw (target = null), which we append to the host,
 * rotated so the amino-acid side chain (R) points straight down.
 */
import { createEffect, Show, createSignal } from 'solid-js';
import SmilesDrawer from 'smiles-drawer';
import { rChainRotationAngle, type RChainGraph } from '../lib/aminoacids';
import { downloadText } from '../lib/export';

/** Rotate the drawn content around its centre and grow the viewBox to fit. */
function rotateSvg(svg: SVGSVGElement, angleDeg: number): void {
  const bbox = svg.getBBox();
  if (!bbox.width || !bbox.height) return;
  const cx = bbox.x + bbox.width / 2;
  const cy = bbox.y + bbox.height / 2;
  const a = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const corners: Array<[number, number]> = [
    [bbox.x, bbox.y],
    [bbox.x + bbox.width, bbox.y],
    [bbox.x, bbox.y + bbox.height],
    [bbox.x + bbox.width, bbox.y + bbox.height],
  ];
  for (const [x, y] of corners) {
    const rx = cx + (x - cx) * cos - (y - cy) * sin;
    const ry = cy + (x - cx) * sin + (y - cy) * cos;
    if (rx < minX) minX = rx;
    if (rx > maxX) maxX = rx;
    if (ry < minY) minY = ry;
    if (ry > maxY) maxY = ry;
  }
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  g.setAttribute('transform', `rotate(${angleDeg} ${cx} ${cy})`);
  while (svg.firstChild) g.appendChild(svg.firstChild);
  svg.appendChild(g);
  // Keep atom labels upright: counter-rotate each <text> around its own bbox
  // centre (getBBox is in the text's local space, before the wrapper's +θ), so
  // the group rotation leaves the glyphs horizontal again while the label stays
  // glued to its atom.
  for (const t of Array.from(g.querySelectorAll('text'))) {
    const box = t.getBBox();
    if (box.width > 0 || box.height > 0) {
      const tx = box.x + box.width / 2;
      const ty = box.y + box.height / 2;
      t.setAttribute('transform', `rotate(${-angleDeg} ${tx} ${ty})`);
    }
  }
  const pad = 6;
  svg.setAttribute('viewBox', `${minX - pad} ${minY - pad} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`);
}

export default function StructureDiagram(props: { smiles: string }) {
  let el!: HTMLDivElement;
  const [hasSvg, setHasSvg] = createSignal(false);

  createEffect(() => {
    el.innerHTML = '';
    setHasSvg(false);
    const smiles = props.smiles;
    if (!smiles) return;
    try {
      const graph = SmilesDrawer.Parser.parse(smiles);
      const drawer = new SmilesDrawer.SvgDrawer({ width: 250, height: 250 });
      const svg = drawer.draw(graph, null, 'dark', false);
      // Parser.parse returns the raw molecule (the drawer rebuilds + positions
      // its own Graph), so read the rotation from the drawer's positioned
      // graph — the exact layout being drawn.
      const positioned = (drawer as unknown as { preprocessor?: { graph?: RChainGraph } }).preprocessor?.graph;
      const angle = positioned ? rChainRotationAngle(positioned) : 0;
      if (svg) {
        // Attach first: getBBox() returns an empty box on a detached SVG.
        el.appendChild(svg);
        if (angle) rotateSvg(svg, angle);
        setHasSvg(true);
      }
    } catch {
      el.textContent = '—';
    }
  });

  const exportSvg = () => {
    const svg = el.querySelector('svg');
    if (!svg) return;
    const serializer = new XMLSerializer();
    let str = serializer.serializeToString(svg);
    if (!str.startsWith('<?xml')) str = '<?xml version="1.0" encoding="UTF-8"?>\n' + str;
    downloadText(str, 'structure_diagram.svg');
  };

  return (
    <div style="position:relative;display:flex;flex-direction:column;align-items:center">
      <div ref={el} style="display:flex;justify-content:center;width:100%" />
      <Show when={hasSvg()}>
        <button
          class="btn btn-ghost"
          style="position:absolute;bottom:2px;right:6px;font-size:9.5px;padding:1px 6px;color:#8b7a65;border:1px solid #33271d"
          onClick={exportSvg}
          title="Download 2D chemical structure as vector SVG"
        >
          SVG
        </button>
      </Show>
    </div>
  );
}
