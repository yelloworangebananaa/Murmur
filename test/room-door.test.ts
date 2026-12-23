// The room's web address, with a stand-in for the program in door/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDoor } from '../src/room/door.ts';

const ADDRESS = 'https://room-ab12cd34ef.tail1.ts.net', LOGIN = 'https://login.tailscale.com/a/1', ALLOW = 'https://login.tailscale.com/f/funnel?node=n1';
const LIVE = `process.stdin.resume().on('end', () => process.exit(0));`; // like the real one, it ends when its input closes
// js is the program; answers says whether a friend gets through.
function door(js: string, answers = async (_url: string) => true, answerMs = 60_000) {
  const dir = mkdtempSync(join(tmpdir(), 'overprint-door-')), file = join(dir, 'door.cjs'), lines: string[] = [];
  writeFileSync(file, js);
  return { dir, lines, clean: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }), run: openDoor([process.execPath, file, 'state'], 7440, l => lines.push(l), { answers, tryMs: 5, answerMs }) };
}

test('the door shows the pages to log in and allow it, and is open only when a friend would get through', async () => {
  let asked = 0;
  const d = door(`${LIVE} if (process.argv.slice(2).join() !== 'state,7440') process.exit(9);
    console.log('page ${LOGIN}'); setTimeout(() => { console.log('page ${ALLOW}'); process.stdout.write('url ${ADDRESS.slice(0, 20)}'); setTimeout(() => console.log('${ADDRESS.slice(20)}'), 50); }, 50);`,
  async url => { assert.equal(url, ADDRESS); return ++asked === 3; });
  try {
    const r = await d.run.done;
    assert.deepEqual([r.ok, r.door!.url, asked], [true, ADDRESS, 3]);
    assert.deepEqual(d.lines.slice(0, 2), [LOGIN, ALLOW]); // the page turns each link into a button
    r.door!.close();
    await r.door!.closed; // the address stops with the room
  } finally { d.clean(); }
});

test('the door passes on what went wrong, and can be stopped while it waits', async () => {
  const no = door(`console.error('this Tailscale account may not open rooms to the internet'); process.exit(1);`), slow = door(`${LIVE} console.log('url ${ADDRESS}');`, async () => false);
  try {
    assert.deepEqual(await no.run.done, { ok: false, error: 'this Tailscale account may not open rooms to the internet' });
    setTimeout(() => slow.run.stop(), 300);
    assert.deepEqual(await slow.run.done, { ok: false, error: 'cancelled' });
    assert.match((await openDoor([join(slow.dir, 'missing')], 1, () => {}).done).error!, /Download the app/);
  } finally { no.clean(); slow.clean(); }
});

test('a slow login is waited for; only an address that never answers is given up', async () => {
  const d = door(`${LIVE} console.log('page ${LOGIN}'); setTimeout(() => console.log('url ${ADDRESS}'), 600);`, async () => false, 200); // the login takes longer than answerMs
  try {
    assert.match((await d.run.done).error!, /does not answer yet/);
    assert.match(d.lines.at(-1)!, /^Checking/); // it got as far as the address
  } finally { d.clean(); }
});

test('the web address is gone when Overprint is killed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'overprint-door-')), file = join(dir, 'door.cjs'), pidFile = join(dir, 'pid');
  writeFileSync(file, `${LIVE} require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`);
  const app = spawn(process.execPath, ['--input-type=module', '-e', `const { openDoor } = await import(${JSON.stringify(new URL('../src/room/door.ts', import.meta.url).href)}); openDoor([process.execPath, ${JSON.stringify(file)}], 1, () => {}); setTimeout(() => {}, 60000);`], { stdio: 'inherit' });
  const wait = async (f: () => boolean) => { for (const end = Date.now() + 15_000; Date.now() < end; await new Promise(r => setTimeout(r, 30))) if (f()) return true; return false; };
  const alive = () => { try { process.kill(Number(readFileSync(pidFile, 'utf8')), 0); return true; } catch { return false; } };
  try {
    assert.ok(await wait(() => existsSync(pidFile) && alive()), 'it runs');
    app.kill('SIGKILL');
    assert.ok(await wait(() => !alive()), 'it stopped');
  } finally { app.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
});
