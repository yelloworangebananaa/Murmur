// The room's web address, with a stand-in for the Tailscale command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDoor } from '../src/room/door.ts';

const URL_ = 'https://mac.tail1.ts.net', ASK = 'https://login.tailscale.com/f/funnel?node=n1';
// js runs as `tailscale funnel`; answers says whether a friend gets through.
function door(js: string, answers = async (_url: string) => true) {
  const dir = mkdtempSync(join(tmpdir(), 'overprint-door-')), file = join(dir, 'funnel.cjs'), lines: string[] = [];
  writeFileSync(file, js);
  return { dir, lines, run: openDoor('x', 7440, l => lines.push(l), { command: (_c, port) => [process.execPath, file, String(port)], answers, tryMs: 5 }) };
}
const OPEN = `console.log('Available on the internet:\\n\\n${URL_}/\\n|-- proxy http://127.0.0.1:' + process.argv[2] + '\\n'); setTimeout(() => {}, 60000);`;

test('the door shows the page that allows it once, and is open only when a friend would get through', async () => {
  let asked = 0;
  const d = door(`console.log('Funnel is not enabled on your tailnet.\\nTo enable, visit:\\n\\n  ${ASK}\\n'); setTimeout(() => { ${OPEN} }, 100);`, async url => { assert.equal(url, URL_); return ++asked === 3; });
  try {
    const r = await d.run.done;
    assert.deepEqual([r.ok, r.door!.url, asked], [true, URL_, 3]);
    assert.equal(d.lines[0], ASK); // the page turns the link into a button
    r.door!.close();
    await r.door!.closed; // the address stops with the room
  } finally { rmSync(d.dir, { recursive: true, force: true, maxRetries: 5 }); }
});

test('the door passes on why Tailscale refused, and can be stopped while it waits', async () => {
  const no = door(`console.error('error: foreground listener already exists for port 443'); process.exit(1);`), slow = door(OPEN, async () => false);
  try {
    assert.deepEqual(await no.run.done, { ok: false, error: 'error: foreground listener already exists for port 443' });
    setTimeout(() => slow.run.stop(), 300);
    assert.deepEqual(await slow.run.done, { ok: false, error: 'cancelled' });
  } finally { for (const d of [no, slow]) rmSync(d.dir, { recursive: true, force: true, maxRetries: 5 }); }
});

test('Funnel is stopped when Overprint is killed', { skip: process.platform === 'win32' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'overprint-door-')), cli = join(dir, 'tailscale'), pidFile = join(dir, 'pid');
  writeFileSync(cli, `#!/bin/sh\necho $$ > '${pidFile}'\necho '${URL_}/'\nexec sleep 60\n`, { mode: 0o755 });
  const { spawn } = await import('node:child_process'), { readFileSync } = await import('node:fs');
  const app = spawn(process.execPath, ['--input-type=module', '-e', `const { openDoor } = await import(${JSON.stringify(new URL('../src/room/door.ts', import.meta.url).href)}); openDoor(${JSON.stringify(cli)}, 1, () => {}); setTimeout(() => {}, 60000);`], { stdio: 'inherit' });
  const wait = async (f: () => boolean) => { for (const end = Date.now() + 10_000; Date.now() < end; await new Promise(r => setTimeout(r, 30))) if (f()) return true; return false; };
  const alive = () => { try { process.kill(Number(readFileSync(pidFile, 'utf8')), 0); return true; } catch { return false; } };
  try {
    assert.ok(await wait(() => existsSync(pidFile) && alive()), 'Funnel runs');
    app.kill('SIGKILL');
    assert.ok(await wait(() => !alive()), 'Funnel stopped');
  } finally { app.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true }); }
});
