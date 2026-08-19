/*
 * MethodNote — the "ⓘ methods" disclosure that sits under a control and says
 * what the viewer actually computed (backlog3 1.5).
 *
 * Expands inline rather than floating: the sidebar is a scroll container, so an
 * absolutely-positioned popover would be clipped by it at exactly the moments
 * the note is longest. Pushing the panel down costs nothing and never hides.
 *
 * `params` is for the values that depend on what is loaded right now — grid
 * spacing, water count, nominal temperature. They are appended to the note's
 * own static parameters, so the reader sees one list.
 */
import { For, Show, createSignal, createUniqueId } from 'solid-js';
import { METHODS } from '../lib/methods';
import type { MethodId } from '../lib/methods';

export default function MethodNote(props: { id: MethodId; params?: string[]; label?: string }) {
  const [open, setOpen] = createSignal(false);
  const note = () => METHODS[props.id];
  const panelId = createUniqueId();

  return (
    <div style="display:flex;flex-direction:column;gap:7px">
      <button
        class="method-toggle"
        aria-expanded={open()}
        aria-controls={panelId}
        onClick={() => setOpen(!open())}
      >
        <span class="method-icon" aria-hidden="true">i</span>
        <span>{props.label ?? 'How this is worked out'}</span>
        <span class="method-chevron" aria-hidden="true">{open() ? '−' : '+'}</span>
      </button>

      <Show when={open()}>
        <div id={panelId} class="method-panel">
          <div class="method-title">{note().title}</div>

          <div class="method-heading">What it does</div>
          <For each={note().algorithm}>{(line) => <p class="method-body">{line}</p>}</For>

          <div class="method-heading">Settings in use</div>
          <For each={[...note().params, ...(props.params ?? [])]}>
            {(line) => <p class="method-param">{line}</p>}
          </For>

          <div class="method-heading method-heading-warn">What it can’t tell you</div>
          <For each={note().limits}>{(line) => <p class="method-body">{line}</p>}</For>
        </div>
      </Show>
    </div>
  );
}
