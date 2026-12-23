// The wizard's own installers: which model fits, what is run, and the model download against a fake Ollama.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { isTailscale, modelFor, needs, ollamaSteps, pullModel, runNeed, tailscaleSteps } from '../src/room/needs.ts';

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
