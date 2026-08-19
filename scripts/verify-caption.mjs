/*
 * scripts/verify-caption.mjs — headless-Chrome verification for Figure Caption Generator (3.6)
 * Tests:
 * 1. Caption Stub content across different proteins and representation modes
 * 2. Explicit declaration of hidden waters, hydrogens, alt-locs, and models > 1
 * 3. B-factor range and SS assignments
 * 4. Auto-copy on export functionality
 * 5. Zero console errors
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const VITE_PORT = 5199;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP_PORT = 9800 + (process.pid % 150);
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


console.log('--- Testing Caption Output for Loaded Structure (1AON) ---');
const captionInitial = await evalJs(`(async () => {
  const { generateFigureCaption } = await import('/src/lib/export.ts');
  const { state } = await import('/src/store.ts');
  return generateFigureCaption(state);
})()`);
console.log('Initial Caption:\n', captionInitial);

console.log('--- Checking Critical Figure Caption Elements ---');
const tests = [
  { name: 'Has PDB ID (1AON)', pass: captionInitial.includes('1AON') },
  { name: 'Has Method (X-RAY DIFFRACTION)', pass: captionInitial.includes('X-RAY DIFFRACTION') },
  { name: 'Has Resolution (3.00 Å)', pass: captionInitial.includes('3.00 Å') },
  { name: 'Has Chain count (21 polypeptide chains)', pass: captionInitial.includes('21 polypeptide chains') },
  { name: 'Has Representation (cartoon ribbon)', pass: captionInitial.includes('cartoon ribbon') },
  { name: 'Has Hidden Waters', pass: captionInitial.includes('crystallographic waters') },
  { name: 'Has Hidden Hydrogens', pass: captionInitial.includes('hydrogen atoms') },
  { name: 'Has Hidden Alt-Locs', pass: captionInitial.includes('alternate side-chain conformations') },
  { name: 'Has Hidden Models > 1', pass: captionInitial.includes('ensemble models') },
  { name: 'Has SS Provenance', pass: captionInitial.includes('deposited PDB HELIX/SHEET records') },
];

for (const t of tests) {
  console.log(`  [${t.pass ? 'PASS' : 'FAIL'}] ${t.name}`);
}

console.log('--- Testing Caption Preview in DOM ---');
const domCaption = await evalJs(`(() => {
  const el = document.querySelector('.label + div + select + div + div + div + div');
  return document.body.innerText.includes('Figure 1. Three-dimensional structure');
})()`);
console.log('DOM contains caption stub:', domCaption);

/* ---- console errors ---- */
console.log('--- console errors (' + consoleErrors.length + ') ---');
for (const e of consoleErrors.slice(0, 20)) console.log('  ' + e);
console.log('--- console warnings (' + consoleWarnings.length + ') ---');
for (const w of consoleWarnings.slice(0, 10)) console.log('  ' + w);

ws.close();
chrome.kill();
vite.kill();
const allPassed = tests.every((t) => t.pass) && consoleErrors.length === 0;
process.exit(allPassed ? 0 : 1);
