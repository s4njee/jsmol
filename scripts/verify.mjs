/*
 * scripts/verify.mjs — headless-Chrome smoke test for the protein viewer.
 *
 * Mirrors the astar test/cdp-run.mjs approach: real-time Chrome over CDP
 * (virtual-time-budget + --dump-dom freeze rAF, so WebGL needs real time).
 * Spawns `vite dev` on :5199, opens the page, collects console errors, drives
 * a couple of interactions, and writes screenshots.
 *
 * Usage:  node scripts/verify.mjs
 * Screenshots land in scripts/out/.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const VITE_PORT = 5199;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP_PORT = 9400 + (process.pid % 300);
const OUT = new URL('./out/', import.meta.url);
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---- vite ---- */
// Reuse a vite dev server if one is already running on :5199; otherwise spawn
// one. `npx` via spawn is unreliable in sandboxed shells, so prefer an
// existing server (start it with:  npx vite --port 5199 --strictPort).
const vite = spawn('npx', ['vite', '--port', String(VITE_PORT), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' });
let viteReady = false;
for (let i = 0; i < 60 && !viteReady; i++) {
  try {
    const res = await fetch(`http://127.0.0.1:${VITE_PORT}/`);
    if (res.ok) viteReady = true;
  } catch {
    /* not up yet */
  }
  if (!viteReady) await sleep(250);
}
if (!viteReady) {
  console.error('vite never came up on :' + VITE_PORT + ' — start it manually:  npx vite --port 5199 --strictPort');
  process.exit(1);
}
console.log('vite ready on :' + VITE_PORT);

/* ---- chrome ---- */
const chrome = spawn(CHROME, [
  '--headless=new',
  '--no-first-run',
  '--disable-background-networking',
  '--enable-unsafe-swiftshader',
  '--use-angle=swiftshader',
  `--remote-debugging-port=${CDP_PORT}`,
  'about:blank',
], { stdio: 'ignore' });

async function wsUrl() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json`);
      const page = (await res.json()).find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      /* retry */
    }
    await sleep(100);
  }
  throw new Error('CDP endpoint never came up');
}

const ws = new WebSocket(await wsUrl());
await new Promise((r) => (ws.onopen = r));

let id = 0;
const pending = new Map();
const consoleErrors = [];
const consoleWarnings = [];
ws.onmessage = (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    consoleErrors.push(msg.params.exceptionDetails.text + ' ' + (msg.params.exceptionDetails.exception?.description ?? ''));
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'warning') {
    consoleWarnings.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  }
};
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const i = ++id;
    pending.set(i, resolve);
    ws.send(JSON.stringify({ id: i, method, params }));
  });

await send('Runtime.enable');
await send('Page.enable');

/* ---- load ---- */
await send('Page.navigate', { url: `http://127.0.0.1:${VITE_PORT}/` });
await sleep(8000); // let three + postprocessing + 1UBQ fetch + render settle

const shot = async (name) => {
  const { result } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(new URL(name, OUT), Buffer.from(result.data, 'base64'));
  console.log('  → screenshots/' + name);
};

const evalJs = async (expr) => {
  const { result } = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
  return result.result?.value;
};

/*
 * The sidebar keeps everything except the core controls in collapsed panels,
 * and a collapsed panel's contents are not in the DOM at all. Every script
 * below reaches for buttons that live inside one, so expand them all first.
 */
const openAllPanels = () =>
  evalJs(`(() => {
    const heads = [...document.querySelectorAll('.panel-head')];
    heads.forEach((b) => { if (b.getAttribute('aria-expanded') === 'false') b.click(); });
    document.querySelectorAll('details').forEach((d) => { d.open = true; });
    return heads.length;
  })()`);
await openAllPanels();
await sleep(300);


await send('Input.enable');

const statValues = () => evalJs(`[...document.querySelectorAll('.stat-value')].map(e => e.textContent)`);
const statusText = () => evalJs(`[...document.querySelectorAll('div')].map(d => d.textContent ?? '').find(t => t.startsWith('Fetching') || t.includes('Loaded')) ?? '?'`);
const clickCanvas = async (x, y) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await sleep(400); // let the hover raycast run
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(400);
};

console.log('--- initial load (expect 1UBQ: 76 residues, 3-chain ss legend) ---');
console.log('canvases:', await evalJs(`document.querySelectorAll('canvas').length`));
console.log('default rep:', await evalJs(`(() => { const o = [...document.querySelectorAll('.option')].find(x => x.classList.contains('is-selected')); return o ? o.textContent.trim().split(' ')[0] : 'none'; })()`));
console.log('scale bar:', await evalJs(`(() => { const sb = document.querySelector('.scale-bar'); return sb ? sb.lastElementChild.textContent + ' @ ' + sb.firstElementChild.style.width : 'missing'; })()`));
console.log('axes gizmo:', await evalJs(`(() => { const c = document.querySelector('.axes-gizmo'); return c ? c.width + 'x' + c.height : 'missing'; })()`));
await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 400, y: 235, deltaX: 0, deltaY: -400 });
await sleep(900);
console.log('after zoom-in, scale bar:', await evalJs(`(() => { const sb = document.querySelector('.scale-bar'); return sb ? sb.lastElementChild.textContent + ' @ ' + sb.firstElementChild.style.width : 'missing'; })()`));
console.log('stats:', await statValues());
console.log('status:', await statusText());
console.log('legend:', await evalJs(`[...document.querySelectorAll('.legend, .swatch')].length`));
console.log('ss swatch colors:', await evalJs(`[...document.querySelectorAll('.swatch')].slice(0, 3).map(s => getComputedStyle(s).backgroundColor)`));
console.log('fx rows:', await evalJs(`document.querySelectorAll('[style*="grid-template-columns:22px"]').length`));
console.log('fx scanlines:', await evalJs(`(() => { const r = [...document.querySelectorAll('[style*="grid-template-columns:22px"]')].find(x => x.textContent.includes('Scanlines')); return r ? (r.querySelectorAll('span')[2]?.textContent ?? '?') : 'missing'; })()`));
/* ---- `4` must toggle scanlines off/on (not stack another layer) ---- */
const press4 = async () => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: '4', code: 'Digit4' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: '4', code: 'Digit4' });
  await sleep(350);
};
const scanlineState = () => evalJs(`(() => { const r = [...document.querySelectorAll('[style*="grid-template-columns:22px"]')].find(x => x.textContent.includes('Scanlines')); return r ? (r.querySelectorAll('span')[2]?.textContent ?? '?') : 'missing'; })()`);
await press4();
console.log('after 4 (expect on):', await scanlineState());
await press4();
console.log('after 4 again (expect off):', await scanlineState());

/* ---- sequence strip (2.1) ---- */
console.log('strip letters:', await evalJs(`(() => {
  const els = [...document.querySelectorAll('[data-chain]')];
  return els.length + ' letters; first=' + (els[0] ? els[0].textContent + '@' + els[0].getAttribute('data-chain') + ':' + els[0].getAttribute('data-num') : 'none');
})()`));
await evalJs(`(() => {
  const el = document.querySelector('[data-chain="A"][data-num="30"]');
  el?.click(); return el ? 'clicked ' + el.getAttribute('data-chain') + ':' + el.getAttribute('data-num') : 'not found';
})()`);
await sleep(600);
console.log('after strip click, card:', await evalJs(`(() => { const card = [...document.querySelectorAll('.card')].map(c => c.textContent).find(t => t.includes('Residue')); return card ? card.replace(/\\s+/g,' ').trim().slice(0, 70) : 'NO CARD'; })()`));
await shot('01-initial.png');

/* ---- click a residue in the 3D view → selection card should populate ---- */
// The molecule is centered in the canvas, but headless viewports are small and
// the molecule's silhouette is narrow, so probe a small grid around center.
let picked = 'NO CARD';
outer: for (const [dx, dy] of [[0, 0], [60, 0], [-60, 0], [0, 40], [0, -40], [80, 30], [-80, -30]]) {
  await clickCanvas(402 + dx, 235 + dy);
  picked = await evalJs(
    `(() => { const card = [...document.querySelectorAll('.card')].map(c => c.textContent).find(t => t.includes('Residue')); return card ? card.replace(/\\s+/g,' ').trim() : null; })()`);
  if (picked) break;
}
console.log('selection card:', picked);
console.log('structure svg:', await evalJs(
  `(() => { const s = [...document.querySelectorAll('svg')]; if (!s.length) return 'NO SVG'; return 'svg with ' + s[s.length - 1].querySelectorAll('path,line,text').length + ' primitives'; })()`));
await shot('02-click.png');

/* ---- switch representation to Spheres ---- */
await evalJs(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.innerText.includes('Spheres')); if (b) b.click(); return !!b; })()`);
await sleep(1500);
console.log('after spheres, legend:', await evalJs(`[...document.querySelectorAll('.swatch')].length`), '(element? no: ss should still show 3)');
await shot('03-spheres.png');

/* ---- switch to Wireframe ---- */
await evalJs(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.innerText.includes('Wireframe')); if (b) b.click(); return !!b; })()`);
await sleep(1500);
console.log('after wireframe, canvases:', await evalJs(`document.querySelectorAll('canvas').length`));
await shot('06-wireframe.png');

/* ---- 3.1 / 3.2 / 3.5: tube, B-factor, hydrophobicity ---- */
for (const label of ['Tube', 'B-factor', 'Hydrophobicity']) {
  await evalJs(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.innerText.startsWith(${JSON.stringify(label)})); if (b) b.click(); return !!b; })()`);
  await sleep(900);
  console.log(`${label}: canvases`, await evalJs(`document.querySelectorAll('canvas').length`));
}
await shot('08-new.png');

/* ---- search RCSB by name (backlog 5.4) ---- */
await evalJs(`(() => {
  const s = [...document.querySelectorAll('input')].find(x => x.placeholder.includes('hemoglobin'));
  if (!s) return 'no search input';
  s.value = 'hemoglobin';
  s.dispatchEvent(new Event('input', { bubbles: true }));
  const btn = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Search');
  btn?.click();
  return !!btn;
})()`);
await sleep(6000); // search API + per-entry metadata fetches
const searchInfo = await evalJs(`(() => {
  const s = [...document.querySelectorAll('input')].find(x => x.placeholder.includes('hemoglobin'));
  const sec = s?.closest('section');
  const resultBtns = sec ? [...sec.querySelectorAll('button')].filter(b => b.textContent.trim() !== 'Search') : [];
  return resultBtns.slice(0, 4).map(b => b.textContent.replace(/\\s+/g, ' ').trim().slice(0, 70));
})()`);
console.log('search results:', JSON.stringify(searchInfo));
await evalJs(`(() => {
  const s = [...document.querySelectorAll('input')].find(x => x.placeholder.includes('hemoglobin'));
  const sec = s?.closest('section');
  const b = sec ? [...sec.querySelectorAll('button')].find(x => x.textContent.trim() !== 'Search') : null;
  b?.click(); return !!b;
})()`);
await sleep(8000);
console.log('loaded:', await evalJs(`[...document.querySelectorAll('div')].map(d => d.textContent ?? '').find(t => t.startsWith('Loaded')) ?? '?'`));
await shot('07-search.png');

/* ---- mmCIF path (backlog 1.1): load a cif-only modern structure (10JV) ---- */
await evalJs(`(() => {
  const inp = document.querySelector('input');
  if (!inp) return 'no input';
  inp.value = '10JV';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  const btn = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Load');
  if (btn) btn.click();
  return 'clicked load';
})()`);
await sleep(10000); // .pdb 404 → .cif fetch + parse of a ~3 MB file
console.log('after 10JV (mmCIF), stats:', await evalJs(`[...document.querySelectorAll('.stat-value')].map(e => e.textContent)`));
console.log('10JV status:', await evalJs(`(() => { const s = [...document.querySelectorAll('div')].map(d => d.textContent ?? '').find(t => t.startsWith('Loaded')); return s ?? '?'; })()`));
await shot('08-mmCIF.png');

/* ---- density overlay (backlog2 2.1): load 1UBQ, which has a map ---- */
await evalJs(`(() => {
  const inp = document.querySelector('input');
  if (!inp) return 'no input';
  inp.value = '1UBQ';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  const btn = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Load');
  if (btn) btn.click(); return 'clicked';
})()`);
await sleep(10000); // structure + density map fetch + BinaryCIF parse
console.log('density button:', await evalJs(`(() => { const b = [...document.querySelectorAll('button')].find(x => /Show map|Hide map/.test(x.textContent)); return b ? b.textContent.trim() + (b.disabled ? ' (disabled)' : '') : 'missing'; })()`));
await evalJs(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Show map'); b?.click(); return !!b; })()`);
await sleep(5000); // contour build (MarchingCubes on ~84³ grid)
console.log('after show map, canvases:', await evalJs(`document.querySelectorAll('canvas').length`));
console.log('density legend label:', await evalJs(`(() => { const d = [...document.querySelectorAll('div')].map(x => x.textContent).find(t => t && t.startsWith('Contour')); return d ?? '?'; })()`));
await shot('09-density.png');

/* ---- switch color mode to Rainbow ---- */
await evalJs(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.innerText.includes('Rainbow')); if (b) b.click(); return !!b; })()`);
await sleep(1000);
console.log('after rainbow, legend labels:', await evalJs(`[...document.querySelectorAll('.swatch')].length`));
await shot('04-rainbow.png');

/* ---- Start/Stop + Restart hue machine ---- */
const hueBtn = (label) => evalJs(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(label)});
  b?.click(); return !!b;
})()`);
const hueLabel = () => evalJs(`(() => {
  const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === 'Start' || x.textContent.trim() === 'Stop');
  return b ? b.textContent.trim() : 'MISSING';
})()`);
const statusLine = () => evalJs(`document.querySelector('[data-status]')?.textContent ?? '?'`);
console.log('--- Start/Stop + Restart ---');
console.log('start/stop label(0):', await hueLabel());
await hueBtn('Start');
await sleep(1200); // let a few hue-cycle frames run
console.log('start/stop label(1):', await hueLabel(), '| status:', await statusLine());
await hueBtn('Stop');
await sleep(400);
console.log('start/stop label(2):', await hueLabel(), '| status:', await statusLine());
await hueBtn('Restart');
await sleep(400);
console.log('start/stop label(3):', await hueLabel(), '| status:', await statusLine());
await shot('05-color.png');

/* ---- load 1CRN by ID (46 residues) ---- */
await evalJs(`(() => {
  const inp = document.querySelector('input');
  if (!inp) return 'no input';
  inp.value = '1CRN';
  inp.dispatchEvent(new Event('input', { bubbles: true }));
  const btn = [...document.querySelectorAll('button')].find(x => x.innerText.trim() === 'Load');
  if (btn) btn.click();
  return 'clicked load';
})()`);
await sleep(8000);
console.log('--- after 1CRN load ---');
console.log('stats:', await statValues());
console.log('status:', await statusText());
await shot('05-1crn.png');

/* ---- console errors ---- */
console.log('--- console errors (' + consoleErrors.length + ') ---');
for (const e of consoleErrors.slice(0, 20)) console.log('  ' + e);
console.log('--- console warnings (' + consoleWarnings.length + ') ---');
for (const w of consoleWarnings.slice(0, 10)) console.log('  ' + w);

ws.close();
chrome.kill();
vite.kill();
process.exit(0);
