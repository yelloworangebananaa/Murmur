// The wizard's own installers: which model fits, what is run, and the model download against a fake Ollama.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isTailscale } from '../src/room/invite.ts';
import { modelFor, needs, ollamaSteps, pullModel, runNeed, tailscaleSteps } from '../src/room/needs.ts';

test('the model fits the memory of the computer', () => {
  assert.deepEqual([8, 16, 32, 48].map(g => modelFor(g).from), ['qwen3.5:4b', 'qwen3.5:9b', 'qwen3.5:9b', 'qwen3.6:27b']);
  assert.match(modelFor(16).name, /^[a-z0-9.-]+$/);
  assert.equal(modelFor(14.7).from, modelFor(15).from); // the wizard shows rounded memory; the download must pick the same one
});

test('only Tailscale addresses count as connected', () => {
  assert.deepEqual(['100.64.0.1', '100.127.9.9', '100.128.0.1', '192.168.1.4', '10.0.0.1'].map(isTailscale), [true, true, false, false, false]);
});

test('installers come from the official sites over https, and a strange user name cannot reach the shell', () => {
  for (const argv of [ollamaSteps(undefined), tailscaleSteps(undefined, 'x; touch /tmp/pwned')]) {
    const all = argv.join(' ');
    assert.doesNotMatch(all, /http:\/\/|pwned/);
    for (const [, host] of all.matchAll(/https:\/\/([^/\s]+)/g)) assert.match(host, /^((pkgs\.)?tailscale\.com|ollama\.com)$/);
  }
});

test('needs reports this computer without installing anything', async () => {
  const n = await needs();
  assert.equal(n.os, process.platform); assert.ok(n.ram > 0 && n.model.gb > 0);
  assert.deepEqual(await runNeed('rm', () => {}).done, { ok: false, error: 'unknown setup step' });
});

// A stand-in for Tailscale: the installer step, then a command that fails while the service starts, and after that logs in.
const fake = (dir: string, up: string) => {
  // In files: on Windows a command cannot hold more than one line.
  const node = (name: string, js: string) => { const f = join(dir, name); writeFileSync(f, `const fs = require('fs'), log = ${JSON.stringify(join(dir, 'log'))}; ${js}`); return [process.execPath, f]; };
  return { online: () => existsSync(join(dir, 'log.on')), app: () => 'Tailscale', steps: () => node('steps.cjs', `fs.appendFileSync(log, 'open ')`), up: () => node('up.cjs', up) };
};
test('the Tailscale step opens the app, then connects, and keeps trying while the service starts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'overprint-needs-')), lines: string[] = [];
  const up = `const first = !fs.readFileSync(log, 'utf8').includes('up'); fs.appendFileSync(log, 'up' + process.env.TAILSCALE_BE_CLI + ' ');
    if (first) { console.error('failed to connect to local Tailscale service'); process.exit(1); }
    console.log('To authenticate, visit:'); console.log('https://login.tailscale.com/a/123'); fs.writeFileSync(log + '.on', ''); setTimeout(() => {}, 60000);`;
  try {
    assert.deepEqual(await runNeed('tailscale', l => lines.push(l), fake(dir, up)).done, { ok: true });
    assert.equal(readFileSync(join(dir, 'log'), 'utf8'), 'open up1 up1 ');
    assert.deepEqual(lines, ['Connecting to Tailscale. If it asks you to log in, do that', 'https://login.tailscale.com/a/123']); // the wizard turns the link into a button
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('the Tailscale step can be skipped while it waits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'overprint-needs-'));
  try {
    const run = runNeed('tailscale', () => {}, fake(dir, 'setTimeout(() => {}, 60000)'));
    setTimeout(() => run.stop(), 1500);
    assert.deepEqual(await run.done, { ok: false, error: 'cancelled' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the model download shows progress, sets the context size, and passes errors on', async () => {
  const got: any[] = [], lines: string[] = [];
  let fail = false;
  const srv = createServer(async (q, r) => {
    let b = ''; for await (const c of q) b += c;
    got.push([q.url, JSON.parse(b)]);
    if (q.url === '/api/create') return r.end('{"status":"success"}\n');
    if (fail) return r.end('{"error":"no space left on device"}');
    r.write('{"status":"pulling manifest"}\n{"status":"pulling","total":2000000000,"comp'); // cut in the middle of a line
    setTimeout(() => r.end('leted":500000000}\n{"status":"pulling","total":2000000000,"completed":500000001}\n{"status":"success"}\n'), 20);
  });
  await new Promise<void>(ok => srv.listen(0, '127.0.0.1', () => ok()));
  const at = `http://127.0.0.1:${(srv.address() as any).port}`, m = modelFor(16);
  await pullModel(m, l => lines.push(l), new AbortController().signal, at);
  assert.deepEqual(lines, ['Downloading qwen3.5:9b: 25% of 2.0 GB', 'Getting it ready']);
  assert.deepEqual(got, [['/api/pull', { model: 'qwen3.5:9b' }], ['/api/create', { model: m.name, from: m.from, parameters: { num_ctx: 32768 } }]]);
  fail = true;
  await assert.rejects(pullModel(m, () => {}, new AbortController().signal, at), /no space left/);
  srv.close();
});
