/*
 * scripts/pick-test.mjs — does the structure diagram track the clicked residue?
 * Clicks a spread of points on the canvas, reads the selection card + the
 * structure SVG's text after each, and reports both side by side.
 *
 * Usage:  node scripts/pick-test.mjs   (vite must be running on :5199)
 */
import { spawn } from 'node:child_process';

const VITE_PORT = 5199;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CDP_PORT = 9400 + (process.pid % 300);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---- chrome ---- */
const chrome = spawn(CHROME, [
  '--headless=new', '--no-first-run', '--disable-background-networking',
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  `--remote-debugging-port=${CDP_PORT}`, 'about:blank',
], { stdio: 'ignore' });

async function wsUrl() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json`);
      const page = (await res.json()).find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* retry */ }
    await sleep(100);
  }
  throw new Error('CDP endpoint never came up');
}

const ws = new WebSocket(await wsUrl());
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
const errors = [];
ws.onmessage = (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    errors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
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
await send('Input.enable');
await send('Page.navigate', { url: `http://127.0.0.1:${VITE_PORT}/` });
await sleep(9000);

const evalJs = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true })).result.result?.value;

const cardResidue = () => evalJs(`(() => {
  const card = [...document.querySelectorAll('.card')].map(c => c.textContent).find(t => t.includes('Residue'));
  if (!card) return null;
  const m = card.match(/Residue(\\S+)\\s+(\\d+)/);
  return m ? m[1] + ' ' + m[2] : card.replace(/\\s+/g,' ').trim().slice(0, 60);
})()`);

const structText = () => evalJs(`(() => {
  const svg = document.querySelector('svg');
  if (!svg) return 'NO SVG';
  const labels = [...svg.querySelectorAll('text')].map(t => t.textContent).join(',').trim();
  const g = svg.querySelector('g');
  const rot = g && g.getAttribute('transform')?.includes('rotate') ? 'rot' : 'norot';
  const texts = g ? [...g.querySelectorAll('text')] : [];
  const upright = texts.length > 0 && texts.every((t) => t.getAttribute('transform')?.includes('rotate'));
  return rot + (upright ? ' labels-upright' : ' labels-not-upright') + ' texts=' + texts.length;
})()`);

const clickAt = async (x, y) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await sleep(250);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(400);
};

console.log('--- click a spread of points on the canvas (window 756x469) ---');
const pts = [[402, 235], [402, 150], [402, 320], [350, 235], [455, 235], [402, 180]];
for (const [x, y] of pts) {
  await clickAt(x, y);
  console.log(`click (${x},${y})  card: ${await cardResidue()}   structure: ${await structText()}`);
}
console.log('--- console errors (' + errors.length + ') ---');
for (const e of errors.slice(0, 10)) console.log('  ' + e);
ws.close();
chrome.kill();
process.exit(0);
