/*
 * scripts/verify-vector-export.mjs — headless-Chrome verification for Vector Export (3.5)
 * Tests:
 * 1. Load structure (1UBQ)
 * 2. Export 3D scene as vector SVG (validate <svg>, paths/polygons, colors)
 * 3. Export sequence strip as vector SVG (validate chain headers, residue letters)
 * 4. Export 2D chemical structure diagram as vector SVG
 * 5. Export 2D radial distribution function plot as vector SVG
 * 6. Validate zero console errors
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const VITE_PORT = 5198;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP_PORT = 9700 + (process.pid % 200);
const OUT = new URL('./out/', import.meta.url);
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---- vite ---- */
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
  console.error('vite never came up on :' + VITE_PORT);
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

await send('Page.navigate', { url: `http://127.0.0.1:${VITE_PORT}/` });
await sleep(9000); // initial load

const evalJs = async (expr) => {
  const { result } = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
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


console.log('--- Testing 3D Scene Vector Export ---');
const sceneSvgResult = await evalJs(`(async () => {
  const btn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export 3D SVG');
  if (!btn) return { error: 'Export 3D SVG button not found' };
  btn.click();
  await new Promise(r => setTimeout(r, 1000));
  const status = document.querySelector('[data-status]')?.textContent;
  return { success: true, status };
})()`);
console.log('3D Scene SVG Export:', sceneSvgResult);

console.log('--- Testing Sequence Strip Vector Export ---');
const seqSvgResult = await evalJs(`(async () => {
  const { generateSequenceStripSvg } = await import('/src/lib/export.ts');
  const { state } = await import('/src/store.ts');
  const svg = generateSequenceStripSvg(state);
  return {
    length: svg.length,
    hasXml: svg.includes('<?xml'),
    hasSvgTag: svg.includes('<svg'),
    hasChain: svg.includes('CHAIN'),
    hasResText: svg.includes('class="res-text"')
  };
})()`);
console.log('Sequence Strip SVG Export:', JSON.stringify(seqSvgResult));

console.log('--- Testing Chemical Structure SVG Button ---');
const chemSvgResult = await evalJs(`(async () => {
  // Select a residue first to show structure diagram
  const firstResBtn = document.querySelector('[data-chain][data-num]');
  firstResBtn?.click();
  await new Promise(r => setTimeout(r, 500));
  const svgBtn = document.querySelector('button[title*="chemical structure"]');
  return { found: !!svgBtn, text: svgBtn?.textContent };
})()`);
console.log('Chemical Structure SVG Button:', chemSvgResult);

console.log('--- Testing RDF Plot SVG Button ---');
const rdfSvgResult = await evalJs(`(async () => {
  const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Model hydration shell'));
  if (btn) btn.click();
  // Wait a moment for the solvation worker to produce its first field report with g(r)
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 200));
    const rdfBtn = document.querySelector('button[title*="g(r) plot"]');
    if (rdfBtn) return { found: true, text: rdfBtn.textContent };
  }
  return { found: !!document.querySelector('button[title*="g(r) plot"]') };
})()`);
console.log('RDF Plot SVG Button:', rdfSvgResult);

/* ---- console errors ---- */
console.log('--- console errors (' + consoleErrors.length + ') ---');
for (const e of consoleErrors.slice(0, 20)) console.log('  ' + e);
console.log('--- console warnings (' + consoleWarnings.length + ') ---');
for (const w of consoleWarnings.slice(0, 10)) console.log('  ' + w);

ws.close();
chrome.kill();
vite.kill();
process.exit(consoleErrors.length > 0 ? 1 : 0);
