// Folder sync decisions against an in-memory disk, plus the real-folder adapter's refusals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, readFileSync, existsSync, statSync, chmodSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { folderSync, memDisk, fsDisk } from '../src/room/sync.ts';
import { MAX_FILE } from '../src/room/paths.ts';
import { sha256 } from '../src/shared.ts';

const h = (s: string) => sha256(Buffer.from(s));
const b64 = (s: string) => Buffer.from(s).toString('base64');
function make(disk: Record<string, string>, known: Record<string, string>) {
  const d = memDisk(disk, known), sent: any[] = [], ui: any[] = [];
  const s = folderSync(d, { send: m => sent.push(m), emit: m => ui.push(m), who: () => ({ name: 'me', color: '#fff' }) });
  const text = (p: string) => d.read(p)?.toString() ?? null;
  const out = () => sent.map(m => m.deleted ? ['delete', m.path] : ['put', m.path, Buffer.from(m.b64, 'base64').toString(), m.base === undefined ? '-' : m.base === h('v1') ? 'v1' : '?']);
  return { d, s, sent, ui, text, out };
}
async function reconnect(x: ReturnType<typeof make>, room: Record<string, string>) {
  x.s.welcome();
  for (const [path, v] of Object.entries(room)) x.s.remote({ t: 'file', path, hash: h(v), b64: b64(v), snapshot: true });
  await x.s.synced();
}

// [case, room, disk, known] -> [disk after, messages sent, known after]
const TABLE: [string, string | null, string | null, string | null, string | null, any[], string | null][] = [
  ['same everywhere', 'v1', 'v1', null, 'v1', [], 'v1'],
  ['room changed, untouched here: take it', 'v2', 'v1', 'v1', 'v2', [], 'v2'],
  ['new to us: download', 'v1', null, null, 'v1', [], 'v1'],
  ['new on both sides: the room copy wins', 'v2', 'mine', null, 'v2', [], 'v2'],
  ['edited offline, room unchanged: send with base', 'v1', 'v2', 'v1', 'v2', [['put', 'f', 'v2', 'v1']], 'v2'],
  ['edited offline and in the room: send, hub merges', 'v3', 'v2', 'v1', 'v2', [['put', 'f', 'v2', 'v1']], 'v2'],
  ['deleted offline: send the delete', 'v1', null, 'v1', null, [['delete', 'f']], null],
  ['deleted offline while the room edited it: delete still wins', 'v2', null, 'v1', null, [['delete', 'f']], null],
  ['room deleted it, untouched here: delete', null, 'v1', 'v1', null, [], null],
  ['room deleted it, edited here: send as new', null, 'v2', 'v1', 'v2', [['put', 'f', 'v2', '-']], 'v2'],
  ['new here: send', null, 'v1', null, 'v1', [['put', 'f', 'v1', '-']], 'v1'],
  ['gone everywhere: forget', null, null, 'v1', null, [], null],
];
for (const [name, room, disk, known, diskAfter, sends, knownAfter] of TABLE) {
  test(`sync reconcile: ${name}`, async () => {
    const x = make(disk ? { f: disk } : {}, known ? { f: h(known) } : {});
    await reconnect(x, room ? { f: room } : {});
    assert.equal(x.text('f'), diskAfter);
    assert.deepEqual(x.out(), sends);
    assert.equal(x.d.known().get('f'), knownAfter === null ? undefined : h(knownAfter));
    assert.deepEqual(x.ui.at(-1), { t: 'files', paths: knownAfter ? ['f'] : [] });
  });
}

test('sync live: remote files apply unless an unsent local edit is on disk', async () => {
  const x = make({ a: 'v1', b: 'v1', c: 'v1' }, {});
  await reconnect(x, { a: 'v1', b: 'v1', c: 'v1' });
  x.s.remote({ t: 'file', path: 'a', hash: h('v2'), b64: b64('v2'), by: 'sam', color: '#0f0' });
  assert.equal(x.text('a'), 'v2');
  assert.deepEqual(x.ui.at(-1), { t: 'file', path: 'a', by: 'sam', color: '#0f0', deleted: false });
  x.d.write('b', Buffer.from('mine')); // edited, watcher not yet flushed
  await x.s.remote({ t: 'file', path: 'b', hash: h('v3'), b64: b64('v3') });
  assert.equal(x.text('b'), 'mine');
  assert.deepEqual(x.out(), [['put', 'b', 'mine', 'v1']]);
  x.s.remote({ t: 'file', path: 'c', deleted: true });
  assert.equal(x.text('c'), null);
  x.s.remote({ t: 'file', path: '.git/config', hash: h('x'), b64: b64('x') });
  assert.equal(x.text('.git/config'), null);
  assert.deepEqual(x.s.paths().sort(), ['a', 'b']);
});

test('sync live: local edits and deletes are sent once, only while online', async () => {
  const x = make({ a: 'v1' }, {});
  await x.s.local(['a']);
  assert.deepEqual(x.out(), []); // offline: left for reconcile
  await reconnect(x, { a: 'v1' });
  x.d.write('a', Buffer.from('v2'));
  await x.s.local(['a']); await x.s.local(['a']);
  x.d.write('a', null);
  await x.s.local(['a']);
  x.d.write('dir/n', Buffer.from('n'));
  await x.s.local(['dir']);
  assert.deepEqual(x.out(), [['put', 'a', 'v2', 'v1'], ['delete', 'a'], ['put', 'dir/n', 'n', '-']]);
  assert.deepEqual(x.ui.find(m => m.t === 'file'), { t: 'file', path: 'a', by: 'me', color: '#fff' });
  x.s.offline();
  await x.s.synced(); // no snapshot in progress: ignored, nothing deleted
  assert.equal(x.text('dir/n'), 'n');
});

test('sync fs adapter: no symlinks out, no huge files, .gitignore respected', async () => {
  const root = mkdtempSync(join(tmpdir(), 'overprint-sync-')), outside = mkdtempSync(join(tmpdir(), 'overprint-out-'));
  writeFileSync(join(outside, 'secret'), 'S');
  symlinkSync(join(outside, 'secret'), join(root, 'link'));
  symlinkSync(outside, join(root, 'linkdir'));
  writeFileSync(join(root, 'big'), Buffer.alloc(MAX_FILE + 1));
  writeFileSync(join(root, 'ok.txt'), 'ok');
  writeFileSync(join(root, 'ignored.txt'), 'i');
  writeFileSync(join(root, '.gitignore'), 'ignored.txt\n');
  mkdirSync(join(root, 'node_modules')); writeFileSync(join(root, 'node_modules', 'x'), 'x');
  execFileSync('git', ['init', '-q'], { cwd: root });
  const d = fsDisk(root, 'r1');
  try {
    assert.equal(d.read('link'), null);
    assert.equal(d.read('linkdir/secret'), null);
    assert.equal(d.read('big'), null);
    assert.equal(String(d.read('ok.txt')), 'ok');
    assert.equal(d.write('link', Buffer.from('x')), false);
    assert.equal(d.write('linkdir/new', Buffer.from('x')), false);
    assert.equal(readFileSync(join(outside, 'secret'), 'utf8'), 'S');
    assert.equal(existsSync(join(outside, 'new')), false);
    assert.ok(d.write('sub/new.txt', Buffer.from('n')));
    assert.deepEqual((await d.files()).sort(), ['.gitignore', 'big', 'ok.txt', 'sub/new.txt']);
    assert.match(readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8'), /\.overprint\//);
    d.saveKnown(new Map([['ok.txt', 'h']]));
  } finally { d.close(); }
  assert.deepEqual(fsDisk(root, 'r1').known(), new Map([['ok.txt', 'h']]));
  assert.deepEqual(fsDisk(root, 'r2').known(), new Map()); // another room agreed on nothing yet
});

test('sync: a shared file that is now ignored or too large stays with everyone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'overprint-sync-')); execFileSync('git', ['init', '-q'], { cwd: dir });
  for (const f of ['notes.txt', 'big.txt', 'gone.txt']) writeFileSync(join(dir, f), 'v1');
  const disk = fsDisk(dir, 'r'), sent: any[] = [], s = folderSync(disk, { send: m => sent.push(m), emit() {}, who: () => ({ color: '#fff' }) });
  const room = async () => { s.welcome(); for (const path of ['notes.txt', 'big.txt', 'gone.txt']) s.remote({ t: 'file', path, hash: h('v1'), b64: b64('v1'), snapshot: true }); await s.synced(); };
  await room(); assert.deepEqual(sent, []);
  s.offline(); writeFileSync(join(dir, '.gitignore'), 'notes.txt\n'); writeFileSync(join(dir, 'big.txt'), Buffer.alloc(MAX_FILE + 1)); execFileSync('rm', [join(dir, 'gone.txt')]);
  await room(); await s.local(['big.txt', 'notes.txt']);
  assert.deepEqual(sent.map(m => [m.path, !!m.deleted]).sort(), [['.gitignore', false], ['gone.txt', true]]);
  assert.equal(readFileSync(join(dir, 'notes.txt'), 'utf8'), 'v1');
  disk.close();
});

test('sync reconnect: a save, a new file and a friend\'s edit made while the files are being listed all survive', async () => {
  const x = make({ a: 'v1', b: 'v1', c: 'v1' }, {});
  await reconnect(x, { a: 'v1', b: 'v1', c: 'v1' });
  x.s.offline();
  let go = () => {};
  const list = x.d.files, gate = new Promise<void>(r => { go = r; });
  x.d.files = async under => { const r = await list(under); if (!under) await gate; return r; };
  const done = reconnect(x, { a: 'v1', b: 'v1', c: 'v1' });
  x.d.write('a', Buffer.from('my save')); await x.s.local(['a']);
  x.d.write('n', Buffer.from('new')); await x.s.local(['n']);
  x.s.remote({ t: 'file', path: 'b', hash: h('v2'), b64: b64('v2') });
  x.s.remote({ t: 'file', path: 'c', deleted: true });
  go(); await done;
  assert.deepEqual(['a', 'b', 'c', 'n'].map(x.text), ['my save', 'v2', null, 'new']);
  assert.deepEqual(x.out(), [['put', 'a', 'my save', 'v1'], ['put', 'n', 'new', '-']]);
});

// A real folder in a room. `sent` holds what left this computer.
async function real(files: Record<string, string>, room: Record<string, string> = {}, git = true) {
  const dir = mkdtempSync(join(tmpdir(), 'overprint-sync-')), sent: any[] = [], told: string[] = [];
  if (git) execFileSync('git', ['init', '-q'], { cwd: dir });
  for (const [p, s] of Object.entries(files)) writeFileSync(join(dir, p), s);
  const disk = fsDisk(dir, 'r', t => told.push(t)), s = folderSync(disk, { send: m => sent.push(m), emit() {}, who: () => ({ color: '#fff' }) });
  const join_ = async (r: Record<string, string>) => { s.welcome(); for (const [path, v] of Object.entries(r)) s.remote({ t: 'file', path, hash: h(v), b64: b64(v), snapshot: true }); await s.synced(); };
  await join_(room);
  return { dir, disk, s, sent, told, join: join_, at: (p: string) => join(dir, p), paths: () => sent.splice(0).map(m => (m.deleted ? '-' : '+') + m.path).sort(), edit: (path: string, v: string) => s.remote({ t: 'file', path, hash: h(v), b64: b64(v) }) };
}
// Runs `fn` with another PATH, e.g. one without git.
async function withPath(path: string, fn: () => Promise<unknown>) { const was = process.env.PATH; process.env.PATH = path; try { await fn(); } finally { process.env.PATH = was; } }
const nowhere = mkdtempSync(join(tmpdir(), 'overprint-nogit-'));

test('sync: a friend\'s edit never replaces a file that is too large to share', async () => {
  const x = await real({ 'data.csv': 'v1' }, { 'data.csv': 'v1' });
  writeFileSync(x.at('data.csv'), Buffer.alloc(MAX_FILE + 1)); await x.s.local(['data.csv']);
  await x.edit('data.csv', 'v2');
  assert.equal(statSync(x.at('data.csv')).size, MAX_FILE + 1);
  assert.deepEqual(x.paths(), []);
  x.disk.close();
});

test('sync: a file .gitignore hides stays here, also when a friend sends the same path', async () => {
  const x = await real({ '.gitignore': 'secrets.json\n', 'secrets.json': 'mine', 'later.json': 'v1' }, { 'later.json': 'v1' });
  assert.deepEqual(x.paths(), ['+.gitignore']);
  await x.edit('secrets.json', 'theirs');
  writeFileSync(x.at('.gitignore'), 'secrets.json\nlater.json\n'); x.s.offline(); await x.join({ 'later.json': 'v1', '.gitignore': 'secrets.json\n' });
  writeFileSync(x.at('later.json'), 'v1 and a password'); await x.s.local(['later.json']); await x.edit('later.json', 'v2');
  assert.deepEqual(x.paths(), ['+.gitignore']);
  assert.deepEqual(['secrets.json', 'later.json'].map(p => readFileSync(x.at(p), 'utf8')), ['mine', 'v1 and a password']);
  x.disk.close();
});

test('sync: when git gives no answer, nothing new is shared, nothing is deleted, and the person is told once', async () => {
  const x = await real({ 'a.txt': 'v1' }, { 'a.txt': 'v1' });
  await withPath(nowhere, async () => {
    writeFileSync(x.at('secrets.json'), 'mine'); writeFileSync(x.at('.gitignore'), 'secrets.json\n'); writeFileSync(x.at('a.txt'), 'v2');
    x.s.offline(); await x.join({ 'a.txt': 'v1' });
    await x.s.local(['secrets.json']); await x.edit('secrets.json', 'theirs');
    assert.equal(await x.disk.shares('secrets.json'), false);
  });
  assert.deepEqual(x.paths(), ['+a.txt']);
  assert.equal(x.told.length, 1); assert.match(x.told[0], /Install Git/);
  x.disk.close();
  writeFileSync(x.at('.git/config'), 'broken ['); // git is there, but cannot work with this folder
  const y = fsDisk(x.dir, 'other', t => x.told.push(t));
  assert.deepEqual(await y.files(), []); assert.match(x.told[1], /Git said: .*config/);
  y.close();
  await withPath(nowhere, async () => { const z = await real({ 'a.txt': 'v1' }, {}, false); assert.deepEqual([z.paths(), z.told], [['+a.txt'], []]); z.disk.close(); }); // no repository: git is not needed
});

test('sync: files in a submodule follow its own .gitignore, and the rest of the project keeps its own', async () => {
  const x = await real({ '.gitignore': 'z-secret\nhidden/\n', 'z-secret': 'mine', 'z.txt': 'z' }), git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: x.dir, stdio: 'pipe' });
  for (const [d, files] of [['lib', ['a.c', 'b.log', '.gitignore']], ['hidden', ['c']], ['empty', ['d.c']]] as const) {
    mkdirSync(x.at(d)); execFileSync('git', ['init', '-q'], { cwd: x.at(d) });
    for (const f of files) writeFileSync(x.at(`${d}/${f}`), f === '.gitignore' ? '*.log\n' : 'x');
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd: x.at(d) });
  }
  git('add', 'lib', 'empty'); // recorded as submodules
  rmSync(x.at('empty/.git'), { recursive: true }); // one that was never set up on this computer
  assert.deepEqual((await x.disk.files()).sort(), ['.gitignore', 'empty/d.c', 'lib/.gitignore', 'lib/a.c', 'z.txt']);
  assert.deepEqual(x.told, []);
  x.disk.close();
});

test('sync: a folder inside a repository follows that repository\'s .gitignore, unless it ignores the folder itself', async () => {
  for (const [ignore, shared] of [['z-secret\n', ['z.txt']], ['*\n', ['z-secret', 'z.txt']]] as const) {
    const top = mkdtempSync(join(tmpdir(), 'overprint-outer-')), dir = join(top, 'app');
    execFileSync('git', ['init', '-q'], { cwd: top }); mkdirSync(dir);
    writeFileSync(join(top, '.gitignore'), ignore); for (const f of ['z-secret', 'z.txt']) writeFileSync(join(dir, f), 'x');
    const disk = fsDisk(dir, 'r');
    assert.deepEqual((await disk.files()).sort(), shared);
    assert.equal(await disk.shares('z-secret'), ignore.startsWith('*'));
    disk.close();
  }
});

test('sync: a folder this person may not open is skipped, and what the room has of it is not deleted', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  const x = await real({}, { 'data/a': 'v1', b: 'v1' });
  chmodSync(x.at('data'), 0);
  try {
    x.s.offline(); writeFileSync(x.at('b'), 'v2'); await x.join({ 'data/a': 'v1', b: 'v1' }); await x.s.local(['data']);
    assert.deepEqual(x.paths(), ['+b']);
  } finally { chmodSync(x.at('data'), 0o700); }
  x.s.offline(); renameSync(x.dir, `${x.dir}-moved`); // the whole project is gone, e.g. a disk that was taken out
  await assert.rejects(x.join({ 'data/a': 'v1', b: 'v2' }), /ENOENT/); await x.s.local(['data', 'b']);
  assert.deepEqual(x.paths(), []);
});

test('sync: a renamed folder is deleted under its old name, and only the files that are really gone', async () => {
  const room = { 'old/a': 'v1', 'old/sub/b': 'v1', 'older/c': 'v1' }, x = await real({}, room);
  renameSync(x.at('old'), x.at('new')); mkdirSync(x.at('gone'));
  await x.s.local(['old', 'new']);
  assert.deepEqual(x.paths(), ['+new/a', '+new/sub/b', '-old/a', '-old/sub/b']);
  x.disk.close();
});

test('sync: a room file that cannot be written here is not deleted for the others at the next connection', async () => {
  const x = await real({ target: 't' }, {}); x.paths();
  symlinkSync(x.at('target'), x.at('link'));
  for (let i = 0; i < 2; i++) { x.s.offline(); await x.join({ target: 't', link: 'v1' }); }
  assert.deepEqual(x.paths(), []);
  x.disk.close();
});

test('an edit from a friend keeps the file executable', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'overprint-mode-')), disk = fsDisk(dir, 'r', () => {});
  writeFileSync(join(dir, 'run.sh'), 'v1'); chmodSync(join(dir, 'run.sh'), 0o755);
  disk.write('run.sh', Buffer.from('v2'));
  assert.deepEqual([readFileSync(join(dir, 'run.sh'), 'utf8'), statSync(join(dir, 'run.sh')).mode & 0o777], ['v2', 0o755]);
  disk.close();
});

test('a project folder reached through a link is known by its real path, which is how agents name its files', { skip: process.platform === 'win32' }, () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'overprint-link-'))); mkdirSync(join(dir, 'real')); symlinkSync(join(dir, 'real'), join(dir, 'link'));
  const disk = fsDisk(join(dir, 'link'), 'r', () => {});
  assert.equal(disk.root, join(dir, 'real'));
  disk.close();
});
