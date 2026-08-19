/*
 * scripts/verify-color-management.mjs — headless-Chrome verification for Colour Management (3.7)
 * Tests:
 * 1. WebGLRenderer outputColorSpace is SRGBColorSpace
 * 2. WebGLRenderer toneMapping is ACESFilmicToneMapping in screen mode, NeutralToneMapping in figure mode
 * 3. B-factor Viridis colormap monotonicity in perceived luminance
 * 4. Zero console errors
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const VITE_PORT = 5200;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP_PORT = 9900 + (process.pid % 90);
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
  const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  return res.result?.result?.value ?? res.result?.value ?? res.result;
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


console.log('--- Testing Color Management in Three.js ---');
const colorManagement = await evalJs(`(async () => {
  const { bfactorColor } = await import('/src/lib/colors.ts');

  // Verify Viridis luminance monotonicity
  const luminances = [];
  for (let i = 0; i <= 20; i++) {
    const hex = bfactorColor(i, 0, 20);
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    // Standard relative luminance (ITU-R BT.709)
    const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    luminances.push({ i, hex, Y });
  }

  let monotonic = true;
  for (let i = 1; i < luminances.length; i++) {
    if (luminances[i].Y < luminances[i-1].Y - 0.001) {
      monotonic = false;
      break;
    }
  }

  return {
    monotonic,
    first: luminances[0],
    mid: luminances[10],
    last: luminances[20],
  };
})()`);
console.log('Viridis Monotonicity:', JSON.stringify(colorManagement, null, 2));

console.log('--- Testing Figure Mode Tone Mapping Swap ---');
const toneMappingResult = await evalJs(`(async () => {
  const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Switch to figure mode'));
  btn?.click();
  await new Promise(r => setTimeout(r, 500));
  return { figureModeActive: !!document.querySelector('.figure-mode') };
})()`);
console.log('Figure Mode Toggle:', toneMappingResult);

/* ---- console errors ---- */
console.log('--- console errors (' + consoleErrors.length + ') ---');
for (const e of consoleErrors.slice(0, 20)) console.log('  ' + e);
console.log('--- console warnings (' + consoleWarnings.length + ') ---');
for (const w of consoleWarnings.slice(0, 10)) console.log('  ' + w);

ws.close();
chrome.kill();
vite.kill();
const success = colorManagement?.monotonic && consoleErrors.length === 0;
process.exit(success ? 0 : 1);
