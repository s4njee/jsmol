/*
 * App — the 3-pane layout: left control sidebar, center 3D canvas, right
 * info panel. Boots from the URL (backlog 5.1): `?pdb=…&rep=…&color=…&sel=A:63`,
 * falling back to the default structure (1B7T) when no `pdb` is given.
 */
import { onMount } from 'solid-js';
import Sidebar from './components/Sidebar';
import Canvas from './components/Canvas';
import InfoPanel from './components/InfoPanel';
import { initFromUrl } from './store';

export default function App() {
  onMount(() => {
    initFromUrl();
  });

  return (
    <div
      style="height:100vh;max-height:100vh;width:100%;display:flex;align-items:stretch;background:var(--dc-bg);color:var(--fg);font-family:'Space Grotesk',system-ui,sans-serif;overflow:hidden"
    >
      <Sidebar />
      <Canvas />
      <InfoPanel />
    </div>
  );
}
