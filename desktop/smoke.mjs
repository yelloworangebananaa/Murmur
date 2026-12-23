// Starts a packaged Overprint with an empty home, checks its page through Chromium's own debugging port, takes a
// screenshot and quits it. Nothing in the app exists for this. Usage: node desktop/smoke.mjs <program> [screenshot.png]
import { spawn, execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [program, shot] = process.argv.slice(2), WIN = process.platform === 'win32';
const home = mkdtempSync(join(tmpdir(), 'overprint-smoke-')), portFile = join(home, 'electron', 'DevToolsActivePort');
const until = async (what, fn, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 100))) { const v = await fn(); if (v) return v; }
  throw new Error(`timed out waiting for ${what}`);
};
// On macOS and Linux: the bare environment an app gets from Finder or a desktop menu.
const env = WIN ? { ...process.env, OVERPRINT_HOME: home } : { HOME: homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: tmpdir(), OVERPRINT_HOME: home,
  ...Object.fromEntries(['USER', 'LOGNAME', 'SHELL', 'DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'].filter(k => process.env[k]).map(k => [k, process.env[k]])) };
const app = spawn(resolve(program), ['--remote-debugging-port=0', '--use-mock-keychain'], { env, stdio: 'inherit' });
let code; app.on('exit', (c, sig) => { code = sig ?? c; }); app.on('error', e => { code = e.message; });
try {
  const port = await until('the app to start', () => { if (code !== undefined) throw new Error(`the app stopped: ${code}`); return existsSync(portFile) && readFileSync(portFile, 'utf8').split('\n')[0]; });
  const page = await until('the page', async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page' && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(t.url)));
  const ws = new WebSocket(page.webSocketDebuggerUrl), waiting = new Map();
  await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad; });
  ws.onmessage = m => { const r = JSON.parse(m.data); waiting.get(r.id)?.(r); };
  const send = (method, params = {}) => new Promise(ok => { const id = waiting.size + 1; waiting.set(id, r => ok(r.result ?? r)); ws.send(JSON.stringify({ id, method, params })); });
  const js = async expression => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;

  await until('the page to load', () => js(`document.readyState === 'complete' && document.body.innerText.trim().length > 20`));
  const seen = await js(`(async () => {
    const files = [...document.querySelectorAll('link[rel=stylesheet],script[src]')].map(x => x.href || x.src);
    const bad = []; for (const f of files) if (!(await fetch(f)).ok) bad.push(f);
    const live = await new Promise(ok => { const w = new WebSocket(location.origin.replace('http', 'ws') + '/ws'); w.onmessage = m => ok(JSON.parse(m.data).t); w.onerror = () => ok('error'); });
    const outside = await fetch('https://example.com/', { mode: 'no-cors' }).then(() => 'reached', () => 'blocked');
    return { title: document.title, files: files.length, bad, live, outside, node: typeof require + typeof process };
  })()`);
  console.log(seen);
  assert.match(seen.title, /Overprint/);
  assert.ok(seen.files > 0);
  assert.deepEqual([seen.bad, seen.live, seen.outside, seen.node], [[], 'state', 'blocked', 'undefinedundefined']);
  if (shot) writeFileSync(shot, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const browser = new WebSocket(webSocketDebuggerUrl);
  browser.onopen = () => browser.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  await until('the app to quit', () => code !== undefined, 20_000);
  assert.equal(code, 0);
  if (!WIN) await until('its helpers to quit', () => !execFileSync('ps', ['-Ao', 'args'], { encoding: 'utf8' }).split('\n').some(l => l.includes(home)), 5000);
  console.log('smoke test passed');
} finally {
  if (code === undefined) app.kill('SIGKILL');
  await new Promise(r => setTimeout(r, 300));
  try { rmSync(home, { recursive: true, force: true, maxRetries: 5 }); } catch {}
}
process.exit(0);
