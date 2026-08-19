/*
 * scripts/verify-figure.mjs — headless-Chrome verification for Figure Mode (3.3)
 * Tests:
 * 1. Default load
 * 2. Switch to Figure Mode (white background, orthographic, matte PBR materials, SMAA)
 * 4. Switch backgrounds (white, warm paper, black)
 * 5. Surface representation in figure mode
 * 6. Capture screenshots in scripts/out/
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const VITE_PORT = 5198;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP_PORT = 9500 + (process.pid % 300);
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
await sleep(9000); // let initial structure load

const shot = async (name) => {
  const { result } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(new URL(name, OUT), Buffer.from(result.data, 'base64'));
  console.log('  → scripts/out/' + name);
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


console.log('--- Initial screen mode ---');
await shot('fig-01-screen-mode.png');

console.log('--- Switching to Figure Mode ---');
await evalJs(`(() => {
  const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Switch to figure mode'));
  btn?.click();
})()`);
await sleep(1500);

console.log('Figure mode active:', await evalJs(`document.querySelector('.figure-mode') !== null`));
console.log('Figure panel text:', await evalJs(`(() => {
  const sec = [...document.querySelectorAll('section')].find(s => s.textContent.includes('Figure mode'));
  return sec?.textContent;
})()`));

await shot('fig-02-figure-mode.png');

console.log('--- Switch to Warm Paper background ---');
await evalJs(`(() => {
  const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Warm paper');
  btn?.click();
})()`);
await sleep(800);
await shot('fig-04-warm-paper.png');

console.log('--- Switch to Surface representation in Figure Mode ---');
await evalJs(`(() => {
  const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Surface'));
  btn?.click();
})()`);
await sleep(3000);
await shot('fig-05-surface-figure.png');

/* ---- console errors ---- */
console.log('--- console errors (' + consoleErrors.length + ') ---');
for (const e of consoleErrors.slice(0, 20)) console.log('  ' + e);
console.log('--- console warnings (' + consoleWarnings.length + ') ---');
for (const w of consoleWarnings.slice(0, 10)) console.log('  ' + w);

ws.close();
chrome.kill();
vite.kill();
process.exit(consoleErrors.length > 0 ? 1 : 0);
