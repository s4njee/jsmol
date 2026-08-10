/*
 * SequenceStrip — a per-chain one-letter sequence ribbon under the canvas
 * (backlog 2.1). Each residue is a letter coloured by the active scheme; the
 * selected residue is ringed in amber and clicking any letter selects + focuses
 * it in the 3D view. The row auto-scrolls to keep the selection visible.
 */
import { createEffect, createMemo, For, Show } from 'solid-js';
import { state } from '../store';
import { aminoAcidFor } from '../lib/aminoacids';
import { residueColor } from '../lib/colors';
import type { ColorCtx } from '../lib/colors';
import type { Residue } from '../lib/pdb';

interface Letter {
  res: Residue;
  letter: string;
  color: string;
  sel: boolean;
  hover: boolean;
}

interface ChainRow {
  id: string;
  letters: Letter[];
}

export default function SequenceStrip(props: { onPick: (res: Residue) => void }) {
  let container!: HTMLDivElement;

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
          letter: aminoAcidFor(res.name)?.one ?? '?',
          color: residueColor(state.colorMode, res, ctx),
          sel: state.selection?.chain === res.chain && state.selection?.num === res.num,
          hover: state.hover?.chain === res.chain && state.hover?.num === res.num,
        });
        resIdx++;
      }
      out.push({ id: chain.id, letters });
    });
    return out;
  });

  // Keep the selected residue in view when it changes (3D click or strip click).
  createEffect(() => {
    const sel = state.selection;
    if (!sel) return;
    const el = container.querySelector(`[data-chain="${CSS.escape(sel.chain)}"][data-num="${sel.num}"]`) as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  return (
    <div
      ref={container}
      style="border-top:1px solid #291f17;background:#0d0a07;max-height:132px;overflow-y:auto;font-family:'IBM Plex Mono',monospace"
    >
      <Show when={rows().length > 0}>
        <For each={rows()}>
          {(row) => (
            <div style="display:flex;align-items:center;gap:10px;padding:5px 12px;border-bottom:1px solid #14100b">
              <span
                style="flex:none;font-size:9.5px;letter-spacing:0.1em;text-transform:uppercase;color:#8b7a65;width:60px"
              >
                {row.id.trim() ? `chain ${row.id}` : 'chain'}
              </span>
              <div style="display:flex;flex-wrap:nowrap;overflow-x:auto">
                <For each={row.letters}>
                  {(lt) => (
                    <button
                      data-chain={lt.res.chain}
                      data-num={lt.res.num}
                      onClick={() => props.onPick(lt.res)}
                      title={`${lt.res.name} ${lt.res.num}`}
                      style={`width:17px;height:22px;padding:0;border:1px solid transparent;border-radius:3px;font:11px/1 'IBM Plex Mono',monospace;cursor:pointer;color:${lt.color};background:${lt.sel ? 'rgba(232,168,60,0.25)' : 'transparent'};outline:${lt.sel ? '1px solid #e8a83c' : lt.hover ? '1px solid rgba(232,168,60,0.5)' : 'none'};box-sizing:border-box;flex:none`}
                    >
                      {lt.letter}
                    </button>
                  )}
                </For>
              </div>
            </div>
          )}
        </For>
      </Show>
    </div>
  );
}
