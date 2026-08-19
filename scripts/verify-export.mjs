/*
 * scripts/verify-export.mjs — headless-Chrome verification for Print Export (3.4 & 3.6)
 * Tests:
 * 1. Load structure (1UBQ)
 * 2. Switch to Figure Mode
 * 3. Verify Export presets in UI
 * 4. Trigger high-res deterministic export in headless page
 * 5. Verify pHYs chunk insertion and DPI in exported PNG buffer
 * 6. Test figure caption generator stub
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const VITE_PORT = 5197;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP_PORT = 9600 + (process.pid % 300);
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


console.log('--- Testing Export UI Presence ---');
const exportSelect = await evalJs(`(() => {
  const sel = document.querySelector('select.btn');
  return sel ? sel.options.length + ' presets found' : 'missing select';
})()`);
console.log('Export presets:', exportSelect);

console.log('--- Switch to Figure Mode ---');
await evalJs(`(() => {
  const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Switch to figure mode'));
  btn?.click();
})()`);
await sleep(1000);

console.log('--- Trigger Single Column 300 DPI Export via Canvas ---');
const exportResult = await evalJs(`(async () => {
  const p = window.__TEST_APP_STATE__ || {};
  // Call exportImage through viewer directly or trigger export button
  const exportBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'Export PNG');
  if (exportBtn) {
    exportBtn.click();
    return 'clicked export button';
  }
  return 'no export button';
})()`);
console.log('Export button action:', exportResult);
await sleep(2500);

console.log('Status after export:', await evalJs(`document.querySelector('[data-status]')?.textContent`));

console.log('--- Direct test of exportImage and pHYs binary ---');
const pngAnalysis = await evalJs(`(async () => {
  const { setPngDpi, calcExportDimensions } = await import('/src/lib/export.ts');
  const dims = calcExportDimensions('single-300', 800, 600);
  
  // Create small test PNG buffer with IHDR
  const testPng = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0, 0, 0, 13,
    0x49, 0x48, 0x44, 0x52,
    0, 0, 3, 236, // 1004
    0, 0, 2, 241, // 753
    8, 6, 0, 0, 0,
    0, 0, 0, 0, // crc dummy
    0, 0, 0, 0,
    0x49, 0x45, 0x4e, 0x44,
    0xae, 0x42, 0x60, 0x82
  ]);
  const withDpi = setPngDpi(testPng, 300);
  
  // Find pHYs chunk
  let physFound = false;
  let ppmX = 0;
  let ppmY = 0;
  for (let i = 0; i < withDpi.length - 8; i++) {
    if (withDpi[i] === 0x70 && withDpi[i+1] === 0x48 && withDpi[i+2] === 0x59 && withDpi[i+3] === 0x73) {
      physFound = true;
      const v = new DataView(withDpi.buffer, withDpi.byteOffset, withDpi.byteLength);
      ppmX = v.getUint32(i + 4, false);
      ppmY = v.getUint32(i + 8, false);
      break;
    }
  }
  return { dims, physFound, ppmX, ppmY, expectedPpm: Math.round(300 / 0.0254) };
})()`);
console.log('PNG pHYs analysis:', JSON.stringify(pngAnalysis));

console.log('--- Testing Caption Stub Generation ---');
const captionResult = await evalJs(`(async () => {
  const { generateFigureCaption } = await import('/src/lib/export.ts');
  const { state } = await import('/src/store.ts');
  return generateFigureCaption(state);
})()`);
console.log('Generated Caption:\n', captionResult);

/* ---- console errors ---- */
console.log('--- console errors (' + consoleErrors.length + ') ---');
for (const e of consoleErrors.slice(0, 20)) console.log('  ' + e);
console.log('--- console warnings (' + consoleWarnings.length + ') ---');
for (const w of consoleWarnings.slice(0, 10)) console.log('  ' + w);

ws.close();
chrome.kill();
vite.kill();
process.exit(consoleErrors.length > 0 ? 1 : 0);
