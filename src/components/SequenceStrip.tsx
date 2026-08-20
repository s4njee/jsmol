/*
 * SequenceStrip — a per-chain one-letter sequence ribbon under the canvas
 * (backlog 2.1). Each residue is a letter coloured by the active scheme; the
 * selected residue is ringed in amber and clicking any letter selects + focuses
 * it in the 3D view. The row auto-scrolls to keep the selection visible.
 *
 * Two things here are about size rather than looks (backlog 8.9). Only the
 * letters actually scrolled into view exist as DOM nodes — a ribosome is tens
 * of thousands of residues, and one <button> each is enough to freeze the page
 * on its own. And nothing about a letter depends on the hover or the selection:
 * those change up to fifteen times a second while the pointer moves over the 3D
 * view, so they are drawn as two absolutely-positioned boxes over the row
 * instead. Reading them in the row memo rebuilt every chain's letters on every
 * hover; reading them per letter rewrote the style of every letter on screen.
 * A hover now moves one box.
 */
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { state } from '../store';
import { aminoAcidFor } from '../lib/aminoacids';
import { nucleotideDisplayLetter, residueColor } from '../lib/colors';
import type { ColorCtx } from '../lib/colors';
import type { Residue } from '../lib/pdb';

/** Letter cell width, px. The virtual window's arithmetic depends on it. */
const CELL_W = 17;
/** Chain row height, px — fixed for the same reason. */
const ROW_H = 33;
/** Cells (and rows) rendered beyond the viewport, so scrolling stays ahead. */
const OVERSCAN = 12;

interface Letter {
  res: Residue;
  letter: string;
  color: string;
}

interface ChainRow {
  id: string;
  letters: Letter[];
}

/** A highlight box drawn behind the letters, at cell `index` of a chain row. */
function highlightStyle(index: number, selected: boolean): string {
  return `position:absolute;top:0;left:${index * CELL_W}px;width:${CELL_W}px;height:22px;` +
    'border-radius:3px;pointer-events:none;box-sizing:border-box;' +
    (selected
      ? 'background:rgba(232,168,60,0.25);outline:1px solid #e8a83c'
      : 'outline:1px solid rgba(232,168,60,0.5)');
}

function letterStyle(lt: Letter, index: number): string {
  return `position:absolute;top:0;left:${index * CELL_W}px;width:${CELL_W}px;height:22px;padding:0;` +
    "border:1px solid transparent;border-radius:3px;font:11px/1 'IBM Plex Mono',monospace;" +
    `cursor:pointer;color:${lt.color};background:transparent;box-sizing:border-box`;
}

/** One chain's letters, windowed to its own horizontal scroll position. */
function ChainRowView(props: { row: ChainRow; top: number; onPick: (res: Residue) => void }) {
  let scroller!: HTMLDivElement;
  const [scrollLeft, setScrollLeft] = createSignal(0);
  const [viewW, setViewW] = createSignal(600);

  onMount(() => {
    const measure = (): void => { setViewW(scroller.clientWidth || 600); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    onCleanup(() => observer.disconnect());
  });

  // Keep the selection in view. The old version found the button in the DOM and
  // called scrollIntoView; with a window the button may not exist yet, so the
  // scroll offset is computed from the residue's index instead.
  createEffect(() => {
    const sel = state.selection;
    if (!sel) return;
    const idx = props.row.letters.findIndex((lt) => lt.res.chain === sel.chain && lt.res.num === sel.num);
    if (idx < 0) return;
    const left = idx * CELL_W;
    const width = scroller.clientWidth || viewW();
    if (left >= scroller.scrollLeft && left + CELL_W <= scroller.scrollLeft + width) return;
    scroller.scrollLeft = Math.max(0, left - width / 2 + CELL_W / 2);
    setScrollLeft(scroller.scrollLeft);
  });

  const window_ = createMemo(() => {
    const letters = props.row.letters;
    const first = Math.max(0, Math.floor(scrollLeft() / CELL_W) - OVERSCAN);
    const last = Math.min(letters.length, Math.ceil((scrollLeft() + viewW()) / CELL_W) + OVERSCAN);
    return { first, items: letters.slice(first, last) };
  });

  // Hover and selection are drawn as one box each rather than as state on every
  // letter. A letter's style then never depends on either, so a hover changes
  // exactly one element's `left` instead of rewriting the style of every letter
  // on screen — which, at fifteen hover updates a second, was most of what the
  // strip cost.
  const cellIndex = createMemo(() => {
    const index = new Map<string, number>();
    props.row.letters.forEach((lt, i) => {
      const k = `${lt.res.chain}|${lt.res.num}`;
      if (!index.has(k)) index.set(k, i);
    });
    return index;
  });
  const indexOf = (mark: { chain: string; num: number } | null): number =>
    mark ? cellIndex().get(`${mark.chain}|${mark.num}`) ?? -1 : -1;
  const selIndex = createMemo(() => indexOf(state.selection));
  const hoverIndex = createMemo(() => indexOf(state.hover));

  return (
    <div
      style={`position:absolute;top:${props.top}px;left:0;right:0;height:${ROW_H}px;box-sizing:border-box;` +
        'display:flex;align-items:center;gap:10px;padding:5px 12px;border-bottom:1px solid #14100b'}
    >
      <span style="flex:none;font-size:9.5px;letter-spacing:0.1em;text-transform:uppercase;color:#8b7a65;width:60px">
        {props.row.id.trim() ? `chain ${props.row.id}` : 'chain'}
      </span>
      <div
        ref={scroller}
        onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}
        style="flex:1;min-width:0;overflow-x:auto;overflow-y:hidden"
      >
        <div style={`position:relative;height:22px;width:${props.row.letters.length * CELL_W}px`}>
          <Show when={selIndex() >= 0}>
            <div style={highlightStyle(selIndex(), true)} />
          </Show>
          <Show when={hoverIndex() >= 0 && hoverIndex() !== selIndex()}>
            <div style={highlightStyle(hoverIndex(), false)} />
          </Show>
          <For each={window_().items}>
            {(lt, i) => (
              <button
                data-chain={lt.res.chain}
                data-num={lt.res.num}
                onClick={() => props.onPick(lt.res)}
                title={`${lt.res.name} ${lt.res.num}`}
                style={letterStyle(lt, window_().first + i())}
              >
                {lt.letter}
              </button>
            )}
          </For>
        </div>
      </div>
    </div>
  );
}

export default function SequenceStrip(props: { onPick: (res: Residue) => void }) {
  let container!: HTMLDivElement;
  const [scrollTop, setScrollTop] = createSignal(0);
  const [viewH, setViewH] = createSignal(132);

  const rows = createMemo<ChainRow[]>(() => {
    const p = state.protein;
    if (!p) return [];
    const resCount = p.chains.reduce((n, c) => n + c.residues.length, 0);
    const out: ChainRow[] = [];
    let resIdx = 0;
    p.chains.forEach((chain, chainIdx) => {
      const letters: Letter[] = [];
      for (const res of chain.residues) {
        const ctx: ColorCtx = {
          chainIndex: chainIdx,
          chainCount: p.chains.length,
          residueIndex: resIdx,
          residueCount: resCount,
          bMin: state.bMin,
          bMax: state.bMax,
        };
        letters.push({
          res,
          letter: aminoAcidFor(res.name)?.one ?? nucleotideDisplayLetter(res.name),
          color: residueColor(state.colorMode, res, ctx),
        });
        resIdx++;
      }
      out.push({ id: chain.id, letters });
    });
    return out;
  });

  onMount(() => {
    const measure = (): void => { setViewH(container.clientHeight || 132); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    onCleanup(() => observer.disconnect());
  });

  // Scroll the chain holding the selection into view; the row itself handles
  // the horizontal half.
  createEffect(() => {
    const sel = state.selection;
    if (!sel) return;
    const idx = rows().findIndex((row) => row.letters.some((lt) => lt.res.chain === sel.chain && lt.res.num === sel.num));
    if (idx < 0) return;
    const top = idx * ROW_H;
    const height = container.clientHeight || viewH();
    if (top >= container.scrollTop && top + ROW_H <= container.scrollTop + height) return;
    container.scrollTop = Math.max(0, top - height / 2 + ROW_H / 2);
    setScrollTop(container.scrollTop);
  });

  const window_ = createMemo(() => {
    const all = rows();
    const first = Math.max(0, Math.floor(scrollTop() / ROW_H) - 1);
    const last = Math.min(all.length, Math.ceil((scrollTop() + viewH()) / ROW_H) + 1);
    return { first, items: all.slice(first, last) };
  });

  return (
    <div
      ref={container}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      style="border-top:1px solid #291f17;background:#0d0a07;max-height:132px;overflow-y:auto;font-family:'IBM Plex Mono',monospace"
    >
      <Show when={rows().length > 0}>
        <div style={`position:relative;height:${rows().length * ROW_H}px`}>
          <For each={window_().items}>
            {(row, i) => (
              <ChainRowView row={row} top={(window_().first + i()) * ROW_H} onPick={props.onPick} />
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
