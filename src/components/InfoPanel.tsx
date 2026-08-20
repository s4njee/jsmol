/*
 * InfoPanel — the right pane: the selected / hovered residue card, per-chain
 * summary, and structure metadata.
 *
 * The residue card is where a number is most likely to be copied into someone's
 * notes, so it carries its units and says which of its rows is a measurement
 * and which is an assignment (backlog3 1.2, 1.6).
 */
import { For, Show } from 'solid-js';
import { state } from '../store';
import { chainColor } from '../lib/colors';
import { aminoAcidFor } from '../lib/aminoacids';
import { nucleobaseFor } from '../lib/nucleobases';
import StructureDiagram from './StructureDiagram';

export default function InfoPanel() {
  return (
    <aside
      class="pane"
      style="width:268px;flex:none;border-left:1px solid #291f17;padding:26px 20px;display:flex;flex-direction:column;gap:24px"
    >
      {/* Selection */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">Selection</div>
        <Show
          when={state.hover ?? state.selection}
          fallback={
            <div style="font-size:12px;line-height:1.6;color:#6d5d4a;text-wrap:pretty">
              Click a residue to inspect it.
            </div>
          }
        >
          {(sel) => (
            <>
              <div class="card" style="display:flex;flex-direction:column;gap:4px;font-family:'IBM Plex Mono',monospace">
                <div style="display:grid;grid-template-columns:auto 1fr;gap:2px 12px;font-size:12px">
                  <span style="color:#8b7a65;font-size:10px">Residue</span>
                  <span style="color:#f2e9dc">{sel().resName} {sel().num}</span>
                  <span style="color:#8b7a65;font-size:10px">Chain</span>
                  <span style="color:#f2e9dc">{sel().chain}</span>
                  <Show when={sel().ss !== '—'}>
                    <span style="color:#8b7a65;font-size:10px">Structure</span>
                    <span style="color:#f2e9dc">
                      {sel().ss}
                      <Show when={state.provenance?.ssSource === 'estimated'}>
                        <span style="color:#e8a83c;font-size:10px"> · estimated</span>
                      </Show>
                    </span>
                  </Show>
                  <span style="color:#8b7a65;font-size:10px">B-factor {sel().isNucleic ? 'P' : 'Cα'}</span>
                  <span style="color:#f2e9dc">
                    {sel().bFactor}
                    <Show when={sel().bFactor !== '—'}>
                      <span style="color:#8b7a65;font-size:10px"> Å²</span>
                    </Show>
                  </span>
                  <span style="color:#8b7a65;font-size:10px">Position {sel().isNucleic ? 'P' : 'Cα'}</span>
                  <span style="color:#b6a692">({sel().x}, {sel().y}, {sel().z}) Å</span>
                </div>
              </div>

              {/* backlog3 1.6: the SS row above reads as fact either way, so
                  the qualifier travels with it rather than being left to the
                  sidebar the reader may not be looking at. */}
              <Show when={state.provenance?.ssSource === 'estimated' && !state.provenanceNotApplicable}>
                <div style="font-family:'IBM Plex Mono',monospace;font-size:10px;line-height:1.5;color:#6d5d4a;text-wrap:pretty">
                  This file does not say where its helices and sheets are, so the viewer estimated them from the shape
                  of the chain.
                </div>
              </Show>

              <Show when={(state.provenance?.hetPromoted ?? 0) > 0 && (sel().isNucleic ?? false)}>
                <div style="font-size:10px;color:#8b7a65;font-family:'IBM Plex Mono',monospace">
                  modified nucleotide — promoted from HETATM into the chain
                </div>
              </Show>

              {/* keyed: the amino-acid lookup must be reactive — a non-keyed Show
                  only re-runs its child on a truthiness flip, which would freeze
                  the structure on the first residue while hovering A→B. */}
              <Show when={aminoAcidFor(sel().resName)} keyed fallback={null}>
                {(a) => (
                  <>
                    <div style="display:flex;align-items:baseline;gap:6px;margin-top:2px">
                      <span style="font-family:'IBM Plex Mono',monospace;font-size:9.5px;letter-spacing:0.14em;text-transform:uppercase;color:#8b7a65">Structure</span>
                      <span style="font-family:'IBM Plex Mono',monospace;font-size:11px;color:#b6a692">{a.name} ({a.one})</span>
                    </div>
                    <div style="border:1px solid #2f241a;border-radius:7px;background:#0f0b08;padding:6px;overflow:hidden">
                      <StructureDiagram smiles={a.smiles} />
                    </div>
                  </>
                )}
              </Show>

              <Show when={nucleobaseFor(sel().resName)} keyed fallback={null}>
                {(base) => (
                  <>
                    <div style="display:flex;align-items:baseline;gap:6px;margin-top:2px">
                      <span style="font-family:'IBM Plex Mono',monospace;font-size:9.5px;letter-spacing:0.14em;text-transform:uppercase;color:#8b7a65">Base</span>
                      <span style="font-family:'IBM Plex Mono',monospace;font-size:11px;color:#b6a692">{base.name} ({base.letter})</span>
                    </div>
                    <Show when={base.modified}>
                      <div style="font-family:'IBM Plex Mono',monospace;font-size:10px;color:#e8a83c">modified nucleotide — parent base shown</div>
                    </Show>
                    <div style="border:1px solid #2f241a;border-radius:7px;background:#0f0b08;padding:6px;overflow:hidden">
                      <StructureDiagram smiles={base.smiles} />
                    </div>
                  </>
                )}
              </Show>

              <Show when={state.hover && !state.selection}>
                <div style="font-size:10px;color:#e8a83c;font-family:'IBM Plex Mono',monospace">hover — click to pin</div>
              </Show>
            </>
          )}
        </Show>
      </section>

      {/* Chains */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">Chains</div>
        <Show when={state.protein}>
          <div style="display:flex;flex-direction:column;gap:6px">
            <For each={state.protein!.chains}>
              {(c, i) => (
                <div style="display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:center;font-family:'IBM Plex Mono',monospace;font-size:11px">
                  <span class="swatch" style={{ background: chainColor(i(), state.protein!.chains.length) }}></span>
                  <span style="color:#b6a692">{c.id.trim() ? `Chain ${c.id}` : 'Single chain'}</span>
                  <span style="color:#8b7a65">{c.residues.length} {c.kind === 'nucleic' ? 'nt' : 'res'}</span>
                </div>
              )}
            </For>
          </div>
        </Show>
      </section>

      {/* About */}
      <section style="display:flex;flex-direction:column;gap:10px">
        <div class="label">About the molecule</div>
        <div style="display:grid;grid-template-columns:auto 1fr;gap:4px 12px;font-size:11px;font-family:'IBM Plex Mono',monospace">
          <span style="color:#8b7a65">Molecule</span>
          <span style="color:#b6a692">{state.name || '—'}</span>
          <span style="color:#8b7a65">Method</span>
          <span style="color:#b6a692">{state.method || '—'}</span>
          <span style="color:#8b7a65">Resolution</span>
          <span style="color:#b6a692">{state.resolution || '—'}</span>
          <span style="color:#8b7a65">Deposited</span>
          <span style="color:#b6a692">{state.depositionDate || '—'}</span>
          <span style="color:#8b7a65">PDB ID</span>
          <span style="color:#b6a692">{state.id || '—'}</span>
        </div>
        {/* backlog3 1.6: two derived quantities that look like data. */}
        <Show when={state.provenance}>
          <div style="display:flex;flex-wrap:wrap;gap:5px">
            <span
              class="badge"
              classList={{
                'badge-warn': state.provenance!.ssSource === 'estimated',
                'badge-ok': state.provenance!.ssSource === 'records',
                'badge-muted': state.provenance!.ssSource === 'not-applicable',
              }}
            >
              {state.provenance!.ssSource === 'estimated'
                ? 'shape estimated'
                : state.provenance!.ssSource === 'not-applicable'
                  ? 'no protein — ss n/a'
                  : 'shape from file'}
            </span>
            <Show when={state.provenance!.elementsInferred > 0}>
              <span class="badge badge-warn">
                {state.provenance!.elementsInferred.toLocaleString()} elements guessed
              </span>
            </Show>
            <Show when={(state.provenance!.hetPromoted ?? 0) > 0}>
              <span class="badge badge-warn">{state.provenance!.hetPromoted} residues promoted</span>
            </Show>
          </div>
        </Show>
      </section>
    </aside>
  );
}
