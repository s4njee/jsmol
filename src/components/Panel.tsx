/*
 * Panel — a collapsible sidebar section.
 *
 * The sidebar had grown to a dozen sections all expanded at once, which meant
 * the two controls people touch constantly (representation and colour) were
 * buried under a scroll of things they touch once a session. Everything except
 * the core now lives behind one of these, closed by default.
 *
 * The header carries a `hint` so a closed panel can still report the thing you
 * would have opened it to check — whether the density map is showing, whether
 * figure mode is on — without being open.
 */
import { createSignal, Show } from 'solid-js';
import type { JSX } from 'solid-js';

export default function Panel(props: {
  title: string;
  /** Short status shown on the header row, so a closed panel still reports. */
  hint?: string;
  /** Amber header: something inside this panel is currently active. */
  active?: boolean;
  /** Start expanded. */
  open?: boolean;
  children: JSX.Element;
}) {
  const [open, setOpen] = createSignal(props.open ?? false);

  return (
    <section class="panel" classList={{ 'is-open': open(), 'is-active': !!props.active }}>
      <button class="panel-head" aria-expanded={open()} onClick={() => setOpen(!open())}>
        <span class="panel-title">{props.title}</span>
        <Show when={props.hint}>
          <span class="panel-hint">{props.hint}</span>
        </Show>
        <span class="panel-chevron" aria-hidden="true">
          {open() ? '−' : '+'}
        </span>
      </button>
      <Show when={open()}>
        <div class="panel-body">{props.children}</div>
      </Show>
    </section>
  );
}
