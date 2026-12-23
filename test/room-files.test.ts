// File tools for API agents, on real temp folders: containment, edits, bounded search, killable commands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, readFileSync, existsSync, chmodSync, statSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileTools } from '../src/room/files.ts';
import { MAX_FILE } from '../src/room/paths.ts';

const POSIX = process.platform !== 'win32';
const temp = () => mkdtempSync(join(tmpdir(), 'overprint-files-'));
function make(files: Record<string, string | Buffer> = {}, o: Parameters<typeof fileTools>[1] = {}) {
  const dir = temp();
  for (const [p, s] of Object.entries(files)) { mkdirSync(join(dir, p, '..'), { recursive: true }); writeFileSync(join(dir, p), s); }
  const t = fileTools(dir, o);
  const ok = async (name: string, args: unknown) => { const r = await t.call(name, args); assert.ok(r.ok, r.text); return r.text; };
  const no = async (name: string, args: unknown, re: RegExp) => { const r = await t.call(name, args); assert.equal(r.ok, false, r.text); assert.match(r.text, re); };
  return { dir, t, ok, no, read: (p: string) => readFileSync(join(dir, p), 'utf8') };
}

test('run_command is offered and runs only with full access', async () => {
  const off = make(), on = make({}, { fullAccess: true });
  const names = (t: typeof off) => t.t.defs.map(d => d.name);
  assert.deepEqual(names(off), ['list_files', 'read_file', 'search_files', 'write_file', 'edit_file']);
  assert.deepEqual(names(on), [...names(off), 'run_command']);
  await off.no('run_command', { command: 'echo hi' }, /No tool/);
  assert.match(await on.ok('run_command', { command: 'echo hi' }), /hi/);
  for (const d of on.t.defs) assert.equal(d.schema.type, 'object');
});

test('list and read: nested files, paging, absolute paths inside the folder', async () => {
  const x = make({ 'a.txt': 'one\ntwo\n', 'src/b.ts': 'b', 'node_modules/m/i.js': 'x', '.env': 'S=1', '.git/config': 'x', 'big.txt': Array.from({ length: 5000 }, (_, i) => `line ${i + 1}`).join('\n') });
  assert.deepEqual((await x.ok('list_files', {})).split('\n').sort(), ['a.txt', 'big.txt', 'src/b.ts']);
  assert.equal(await x.ok('list_files', { path: 'src' }), 'src/b.ts');
  assert.equal(await x.ok('read_file', { path: 'a.txt' }), 'one\ntwo\n');
  assert.equal(await x.ok('read_file', { path: join(x.dir, 'a.txt') }), 'one\ntwo\n');
  assert.equal(await x.ok('read_file', { path: join(realpathSync(x.dir), 'src/b.ts') }), 'b');
  const p1 = await x.ok('read_file', { path: 'big.txt' });
  assert.match(p1, /^line 1\n/); assert.match(p1, /start=(\d+)/);
  assert.match(await x.ok('read_file', { path: 'big.txt', start: 4999 }), /^line 4999\nline 5000$/);
  await x.no('read_file', { path: 'nope.txt' }, /No file/);
  await x.no('read_file', { path: 'src' }, /folder/);
  await x.no('list_files', { path: 'nope' }, /No folder/);
});

test('paths that are not shared, or not in the folder, are refused by every tool', async () => {
  const x = make({ '.env': 'SECRET=1', '.git/config': 'x', '.claude/settings.json': '{}' });
  for (const path of ['../x', '/etc/passwd', 'a/../../x', '.env', '.git/config', '.GIT/config', '.claude/settings.json', '.overprint/known.json', 'C:/x', 'k.pem', '', 5, undefined, 'a\0b']) {
    await x.no('read_file', { path }, /path|shared/i);
    await x.no('write_file', { path, content: 'x' }, /path|shared/i);
    await x.no('edit_file', { path, old_text: 'a', new_text: 'b' }, /path|shared/i);
  }
  for (const path of ['../x', '/etc', '.git']) { await x.no('list_files', { path }, /shared/); await x.no('search_files', { path, query: 'x' }, /shared/); }
  for (const bad of [null, 'str', [], 3]) await x.no('read_file', bad, /path/);
});

test('symlinks are never followed: files, parents, dangling, and links to secrets inside the folder', { skip: !POSIX }, async () => {
  const x = make({ '.git/config': 'token', 'ok.txt': 'fine' }), out = temp();
  writeFileSync(join(out, 'secret.txt'), 'outside');
  symlinkSync(join(out, 'secret.txt'), join(x.dir, 'file-link'));
  symlinkSync(out, join(x.dir, 'dir-link'));
  symlinkSync('.git', join(x.dir, 'git-link'));
  symlinkSync(join(out, 'new.txt'), join(x.dir, 'dangling'));
  symlinkSync(join(out, 'newdir'), join(x.dir, 'dangling-dir'));
  for (const path of ['file-link', 'dir-link/secret.txt', 'git-link/config']) { await x.no('read_file', { path }, /link/); await x.no('edit_file', { path, old_text: 'o', new_text: 'x' }, /link/); }
  for (const path of ['file-link', 'dir-link/a.txt', 'dir-link/sub/a.txt', 'dangling', 'dangling-dir/a.txt']) await x.no('write_file', { path, content: 'x' }, /link/);
  for (const path of ['dir-link', 'git-link']) { await x.no('list_files', { path }, /link/); await x.no('search_files', { path, query: 'o' }, /link/); }
  assert.equal(await x.ok('list_files', {}), 'ok.txt');
  assert.match(await x.ok('search_files', { query: 'outside' }), /No match/);
  assert.deepEqual(readdirSync(out), ['secret.txt']);
  assert.equal(readFileSync(join(out, 'secret.txt'), 'utf8'), 'outside');
});

test('a shared folder that is itself reached through a symlink works', { skip: !POSIX }, async () => {
  const real = temp(), link = join(temp(), 'proj');
  symlinkSync(real, link);
  const t = fileTools(link, {});
  assert.ok((await t.call('write_file', { path: 'a/b.txt', content: 'hi' })).ok);
  assert.equal(readFileSync(join(real, 'a/b.txt'), 'utf8'), 'hi');
});

test('size limit and binary files', async () => {
  const x = make({ 'big.txt': 'a'.repeat(MAX_FILE + 1), 'bin': Buffer.from([1, 0, 2]), 'latin.txt': Buffer.from([0x63, 0xe9]) });
  await x.no('read_file', { path: 'big.txt' }, /2 MB/);
  await x.no('write_file', { path: 'n.txt', content: 'é'.repeat(MAX_FILE / 2 + 1) }, /2 MB/);
  assert.ok(!existsSync(join(x.dir, 'n.txt')));
  await x.no('read_file', { path: 'bin' }, /text/);
  await x.no('edit_file', { path: 'latin.txt', old_text: 'c', new_text: 'd' }, /text/);
});

test('write keeps file mode and leaves no temp file', async () => {
  const x = make({ 'run.sh': 'old' });
  if (POSIX) chmodSync(join(x.dir, 'run.sh'), 0o755);
  await x.ok('write_file', { path: 'run.sh', content: 'new' });
  assert.equal(x.read('run.sh'), 'new');
  if (POSIX) assert.equal(statSync(join(x.dir, 'run.sh')).mode & 0o777, 0o755);
  await x.no('write_file', { path: 'run.sh/x', content: 'n' }, /not a folder/);
  await x.no('write_file', { path: 'a.txt' }, /content/);
  assert.deepEqual(readdirSync(x.dir), ['run.sh']);
});

test('edit_file needs exactly one match and inserts the text literally', async () => {
  const x = make({ 'a.txt': 'aXbXc', 'o.txt': 'aaa', 'w.txt': 'one\r\ntwo\r\nthree\r\n', 'bom.txt': '\ufeffhi' });
  await x.no('edit_file', { path: 'a.txt', old_text: 'X', new_text: 'Y' }, /more than once/);
  await x.no('edit_file', { path: 'o.txt', old_text: 'aa', new_text: 'Y' }, /more than once/);
  await x.no('edit_file', { path: 'a.txt', old_text: 'Z', new_text: 'Y' }, /not found/);
  await x.no('edit_file', { path: 'a.txt', old_text: '', new_text: 'Y' }, /old_text/);
  await x.ok('edit_file', { path: 'a.txt', old_text: 'Xb', new_text: "$&$'\\1" });
  assert.equal(x.read('a.txt'), "a$&$'\\1Xc");
  await x.ok('edit_file', { path: 'w.txt', old_text: 'one\ntwo', new_text: '1\n2' });
  assert.equal(x.read('w.txt'), '1\r\n2\r\nthree\r\n');
  await x.ok('edit_file', { path: 'bom.txt', old_text: 'hi', new_text: 'yo' });
  assert.equal(x.read('bom.txt'), '\ufeffyo');
});

test('search is literal, case-insensitive and bounded', async () => {
  const x = make({ 'a.ts': 'const Foo = 1;\nfoo();', 'b.txt': 'a'.repeat(50000) + '!', 'c/many.txt': 'hit\n'.repeat(5000), 'bin': Buffer.from('foo\0') });
  assert.equal(await x.ok('search_files', { query: 'foo' }), 'a.ts:1: const Foo = 1;\na.ts:2: foo();');
  const t0 = Date.now();
  assert.match(await x.ok('search_files', { query: '(a+)+$' }), /No match/); // would hang as a regular expression
  assert.ok(Date.now() - t0 < 2000);
  const many = await x.ok('search_files', { query: 'hit', path: 'c' });
  assert.ok(many.split('\n').length < 250); assert.match(many, /more/);
  assert.ok((await x.ok('search_files', { query: 'aaa' })).length < 1000);
  await x.no('search_files', { query: '' }, /query/);
  await x.no('search_files', { query: 'a\nb' }, /one line/);
});

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const gone = async (pid: number) => { for (let i = 0; i < 40 && alive(pid); i++) await sleep(50); return !alive(pid); };
const pidIn = async (f: string) => { for (let i = 0; i < 100; i++) { const s = existsSync(f) ? readFileSync(f, 'utf8').trim() : ''; if (s) return Number(s); await sleep(20); } throw new Error('no pid'); };

test('run_command: exit code, capped output, folder', { skip: !POSIX }, async () => {
  const x = make({ 'a.txt': '' }, { fullAccess: true });
  assert.match(await x.ok('run_command', { command: 'ls' }), /a\.txt/);
  await x.no('run_command', { command: 'echo out; echo err >&2; exit 3' }, /out[\s\S]*err[\s\S]*exit code 3|err[\s\S]*out[\s\S]*exit code 3/i);
  const big = await x.ok('run_command', { command: 'echo START; yes 0123456789 | head -c 3000000; echo END' });
  assert.ok(big.length < 40000); assert.match(big, /START/); assert.match(big, /END/); assert.match(big, /left out/);
});

test('run_command: timeout and stop kill the whole tree, even one that ignores SIGTERM', { skip: !POSIX }, async () => {
  const x = make({}, { fullAccess: true });
  await x.no('run_command', { command: "sh -c 'trap \"\" TERM; echo $$ > pid; while :; do sleep 1; done' & wait", timeout_seconds: 1 }, /1 second/);
  assert.ok(await gone(await pidIn(join(x.dir, 'pid'))));
  const ac = new AbortController(), y = make({}, { fullAccess: true, signal: ac.signal });
  const r = y.t.call('run_command', { command: 'sleep 300 & echo $! > pid; wait' });
  const pid = await pidIn(join(y.dir, 'pid'));
  ac.abort();
  assert.match((await r).text, /[Ss]topped/);
  assert.ok(await gone(pid));
  assert.equal((await y.t.call('run_command', { command: 'touch late' })).ok, false);
  assert.ok(!existsSync(join(y.dir, 'late')));
});

test('run_command: a background process does not hang the tool or outlive it', { skip: !POSIX }, async () => {
  const x = make({}, { fullAccess: true }), t0 = Date.now();
  assert.match(await x.ok('run_command', { command: 'sleep 300 & echo $! > pid; echo started' }), /started/);
  assert.ok(Date.now() - t0 < 5000);
  assert.ok(await gone(await pidIn(join(x.dir, 'pid'))));
});
