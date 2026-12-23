// Desktop app without Electron: link checks, ports, window bounds, and the bundle's layout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { adopt, freePort, inviteFrom, inviteFromArgs, isWeb, mayFetch, sameOrigin, windowBox } from '../desktop/lib.ts';

const invite = 'http://100.64.1.2:7440/r/abc_DEF-1#key=k_-9', link = 'overprint://join#' + encodeURIComponent(invite);

test('overprint:// links: only an exact invite gets through', () => {
  assert.equal(inviteFrom(link), invite);
  assert.equal(inviteFrom(link.replace('join#', 'join/#')), invite);
  assert.equal(inviteFrom('overprint://join#' + invite), invite);
  assert.equal(inviteFrom('overprint://join#' + encodeURIComponent('https://host.ts.net/r/a#key=b')), 'https://host.ts.net/r/a#key=b');
  const bad = ['file:///r/abc#key=k', 'javascript:alert(1)//r/abc#key=k', 'http://h/r/abc', 'http://h/r/abc#key=', 'http://h/r/abc#key=k&x=1', 'http://h/r/abc?x=1#key=k',
    'http://u:p@h/r/abc#key=k', 'http://h/r/abc/d#key=k', 'http://h/x/abc#key=k', 'http://h/r/a%2e#key=k', 'http://h/r/abc#key=<script>', 'nonsense', '', 'http://h/r/abc#key=' + 'k'.repeat(201)];
  for (const b of bad) assert.equal(inviteFrom('overprint://join#' + encodeURIComponent(b)), null, b);
  for (const b of [invite, 'overprint://other#' + encodeURIComponent(invite), 'overprint://join#%', 'x' + link, undefined, 'overprint://join#' + 'a'.repeat(5000)]) assert.equal(inviteFrom(b), null);
  assert.equal(inviteFromArgs(['/opt/Overprint/overprint', '--flag', link]), invite);
  assert.equal(inviteFromArgs(['Overprint.exe']), null);
});

test('only the local page may load; web links are for the browser', () => {
  const base = 'http://127.0.0.1:7441';
  assert.ok(sameOrigin(base + '/#join=x', base) && mayFetch('ws://127.0.0.1:7441/ws', base) && mayFetch('data:image/png,', base));
  for (const u of ['http://127.0.0.1:7442/', 'http://127.0.0.1:7441.evil.test/', 'https://example.com/', 'file:///etc/passwd', 'x']) assert.ok(!sameOrigin(u, base) && !mayFetch(u, base), u);
  assert.ok(isWeb('https://example.com'));
  for (const u of ['file:///etc/passwd', 'overprint://join', 'javascript:1', 'smb://h', '']) assert.ok(!isWeb(u), u);
});

test('a busy port falls back to any free one', async () => {
  const s = createServer(); await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
  const { port } = s.address() as any;
  assert.equal(await freePort(port, '127.0.0.1'), 0);
  await new Promise(r => s.close(r));
  assert.equal(await freePort(port, '127.0.0.1'), port);
});

test('window bounds: kept on a connected screen, reset when damaged or off screen', () => {
  const screens = [{ x: 0, y: 25, width: 1440, height: 875 }], b = { x: 100, y: 100, width: 1000, height: 700 };
  assert.deepEqual(windowBox(b, screens), b);
  assert.deepEqual(windowBox({ ...b, x: 3000 }, screens), { width: 1000, height: 700 });
  assert.deepEqual(windowBox({ ...b, width: 10, height: 10 }, screens), { ...b, width: 900, height: 600 });
  for (const bad of [undefined, null, 'x', { ...b, x: null }]) assert.deepEqual(windowBox(bad, screens), { width: 1240, height: 820 });
});

test('the bundle has every web file and needs no node_modules', () => {
  const out = mkdtempSync(join(tmpdir(), 'overprint-app-')), web = 'src/room/web';
  execFileSync(process.execPath, ['desktop/build.mjs', out]);
  for (const f of readdirSync(web)) assert.ok(existsSync(join(out, 'room/web', f)), f);
  for (const f of ['room/hl.js', 'room/icon.png', 'THIRD-PARTY.txt']) assert.ok(existsSync(join(out, f)), f);
  const pkg = JSON.parse(readFileSync(join(out, 'package.json'), 'utf8'));
  assert.equal(pkg.version, JSON.parse(readFileSync('package.json', 'utf8')).version);
  const imports = [...readFileSync(join(out, pkg.main), 'utf8').matchAll(/^import .* from "([^"]+)";$/gm)].map(m => m[1]).filter(m => !m.startsWith('node:'));
  assert.ok(imports.includes('electron'));
  for (const m of imports) assert.ok(m === 'electron' || process.getBuiltinModule(m), `${m} is not in the bundle`);
});

test('desktop: settings of the earlier version are copied once and the old folder stays', () => {
  const dir = mkdtempSync(join(tmpdir(), 'overprint-adopt-')), old = join(dir, 'Murmur', 'room'), home = join(dir, 'Overprint', 'room');
  assert.equal(adopt(old, home), false); assert.equal(existsSync(home), false);
  mkdirSync(old, { recursive: true }); mkdirSync(join(dir, 'Overprint')); writeFileSync(join(old, 'config.json'), 'mine');
  assert.equal(adopt(old, home), true);
  writeFileSync(join(old, 'config.json'), 'changed later');
  assert.equal(adopt(old, home), false);
  assert.equal(readFileSync(join(home, 'config.json'), 'utf8'), 'mine');
  assert.deepEqual(readdirSync(join(dir, 'Overprint')), ['room']);
  // A failed copy must stop the start: once `home` exists, nobody would copy again.
  const other = join(dir, 'Other', 'room');
  writeFileSync(join(dir, 'Other'), 'in the way');
  assert.throws(() => adopt(old, other), /Murmur, the earlier version, could not be copied/);
  rmSync(join(dir, 'Other')); mkdirSync(join(dir, 'Other'));
  assert.equal(adopt(old, other), true);
});
