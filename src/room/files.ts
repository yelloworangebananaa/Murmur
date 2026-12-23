// File and command tools for API agents (CLI agents bring their own). Same path rules as folder sync, and no symlink
// is ever followed: a link could lead out of the folder, or to a blocked file inside it.
import { spawn, execFile } from 'node:child_process';
import { lstatSync, readFileSync, writeFileSync, renameSync, rmSync, mkdirSync, realpathSync, type Stats } from 'node:fs';
import { readdir, readFile, lstat } from 'node:fs/promises';
import { join, dirname, resolve, isAbsolute, sep } from 'node:path';
import { newId } from '../shared.ts';
import { okPath } from './sync.ts';
import { MAX_FILE } from './room.ts';

export type ToolDef = { name: string; description: string; schema: Record<string, unknown> }; // JSON Schema
export type TeamCall = (name: string, args: unknown) => Promise<{ ok: boolean; text: string }>;

const WIN = process.platform === 'win32';
const READ_LINES = 2000, READ_CHARS = 40_000, LIST_MAX = 1000, WALK_MAX = 20_000, HITS_MAX = 200, SEARCH_MS = 3000;
const OUT_HEAD = 10_000, OUT_TAIL = 20_000, CMD_S = 120, CMD_MAX_S = 600, KILL_GRACE_MS = 1000;

const str = (description: string) => ({ type: 'string', description }), num = (description: string) => ({ type: 'integer', description });
const def = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolDef => ({ name, description, schema: { type: 'object', properties, required } });
const DEFS = [
  def('list_files', 'List the files in the project, or in one folder of it.', { path: str('Folder, relative to the project. Leave out for the whole project.') }),
  def('read_file', 'Read a text file. Long files come in parts; use start to continue.', { path: str('File, relative to the project'), start: num('First line to read, from 1') }, ['path']),
  def('search_files', 'Find lines that contain a text (not a pattern; upper and lower case are the same). Returns path:line: text.', { query: str('Text to find, on one line'), path: str('Only in this folder') }, ['query']),
  def('write_file', 'Create a file, or replace all of its content. For a change to an existing file, prefer edit_file.', { path: str('File, relative to the project'), content: str('The full new content') }, ['path', 'content']),
  def('edit_file', 'Replace one piece of text in a file. old_text must match the file exactly and occur only once; add lines around it if needed.', { path: str('File, relative to the project'), old_text: str('Exact text to replace'), new_text: str('Text to put there') }, ['path', 'old_text', 'new_text']),
];
const RUN = def('run_command', 'Run a shell command in the project folder and get its output. It cannot ask for input, and everything it started is stopped when it ends.', { command: str('The command'), timeout_seconds: num(`Default ${CMD_S}, at most ${CMD_MAX_S}`) }, ['command']);

export function fileTools(cwd: string, o: { fullAccess?: boolean; signal?: AbortSignal } = {}): { defs: ToolDef[]; call: TeamCall } {
  const top = resolve(cwd), real = realpathSync(top);

  // Every part of the path is checked, so a linked parent folder is refused like a linked file.
  function locate(v: unknown, folder = false): { rel: string; abs: string; st?: Stats } {
    if (typeof v !== 'string' && !(folder && v === undefined)) throw new Error('path must be a text');
    let p = (v ?? '') as string;
    if (isAbsolute(p)) for (const base of [top, real]) if (p === base || p.startsWith(base + sep)) { p = p.slice(base.length + 1); break; }
    if (folder && /^\.?[\\/]*$/.test(p)) return { rel: '', abs: real, st: lstatSync(real) };
    const rel = okPath(p);
    if (!rel) throw new Error(`"${p.slice(0, 200)}" is not a shared path. Use a path inside the project; settings folders, secrets and build output are not shared.`);
    const parts = rel.split('/');
    let abs = real, st: Stats | undefined;
    for (const [i, x] of parts.entries()) {
      abs = join(abs, x);
      st = lstatSync(abs, { throwIfNoEntry: false });
      if (!st) break;
      if (st.isSymbolicLink()) throw new Error(`${parts.slice(0, i + 1).join('/')} is a link, and links are not followed`);
      if (i < parts.length - 1 && !st.isDirectory()) throw new Error(`${parts.slice(0, i + 1).join('/')} is not a folder`);
    }
    return { rel, abs: join(real, ...parts), st };
  }
  function load(v: unknown) {
    const f = locate(v);
    if (!f.st) throw new Error(`No file at path ${f.rel}. Use list_files to see what is there.`);
    if (!f.st.isFile()) throw new Error(`${f.rel} is a folder, not a file`);
    if (f.st.size > MAX_FILE) throw new Error(`${f.rel} is larger than 2 MB`);
    const buf = readFileSync(f.abs);
    let text = '\0';
    try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf); } catch {}
    if (text.includes('\0')) throw new Error(`${f.rel} is not a text file`);
    return { ...f, text };
  }
  function save(f: { rel: string; abs: string; st?: Stats }, text: string) {
    if (f.st && !f.st.isFile()) throw new Error(`${f.rel} is a folder, not a file`);
    if (Buffer.byteLength(text) > MAX_FILE) throw new Error('A shared file can be at most 2 MB');
    mkdirSync(dirname(f.abs), { recursive: true });
    const tmp = join(dirname(f.abs), `.murmur-tmp-${newId()}`); // a name folder sync ignores
    try {
      writeFileSync(tmp, text, { mode: f.st ? f.st.mode & 0o777 : 0o666 });
      // Windows refuses to rename over a file an editor holds open; write in place instead.
      try { renameSync(tmp, f.abs); } catch { writeFileSync(f.abs, text); }
    } finally { rmSync(tmp, { force: true }); }
  }
  async function* walk(at: string): AsyncGenerator<string> {
    const dirs = [at];
    let seen = 0;
    for (let d = dirs.shift(); d !== undefined; d = dirs.shift()) {
      const entries = await readdir(join(real, d), { withFileTypes: true }).catch(() => []);
      for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const p = d ? `${d}/${e.name}` : e.name;
        if (++seen > WALK_MAX) return;
        if (!okPath(p)) continue;
        if (e.isDirectory()) dirs.push(p); else if (e.isFile()) yield p; // a link is neither
      }
    }
  }
  function folder(v: unknown) {
    const f = locate(v, true);
    if (!f.st?.isDirectory()) throw new Error(`No folder at path ${f.rel}`);
    return f.rel;
  }

  const tools: Record<string, (a: any) => string | Promise<string | { ok: boolean; text: string }>> = {
    async list_files(a) {
      const out: string[] = [];
      for await (const p of walk(folder(a.path))) { if (out.length === LIST_MAX) { out.push('[there are more files; list one folder]'); break; } out.push(p); }
      return out.join('\n') || 'No files yet.';
    },
    read_file(a) {
      const all = load(a.path).text.split('\n'), start = Math.max(1, Math.trunc(Number(a.start)) || 1), part = all.slice(start - 1, start - 1 + READ_LINES);
      if (!part.length) throw new Error(`The file has only ${all.length} lines`);
      let k = 0, size = 0;
      while (k < part.length && (size += part[k].length + 1) <= READ_CHARS) k++;
      const text = k ? part.slice(0, k).join('\n') : `${part[0].slice(0, READ_CHARS)}\n[line ${start} is longer than this]`, last = start - 1 + Math.max(k, 1);
      return last < all.length ? `${text}\n[lines ${start} to ${last} of ${all.length}; continue with start=${last + 1}]` : text;
    },
    async search_files(a) {
      if (typeof a.query !== 'string' || !a.query) throw new Error('query must be a text');
      if (/[\r\n]/.test(a.query)) throw new Error('query must be on one line');
      const q = a.query.toLowerCase(), end = Date.now() + SEARCH_MS, out: string[] = [];
      const more = () => { if (out.length >= HITS_MAX) return '[more matches left out; search for something more exact]'; if (Date.now() > end || o.signal?.aborted) return '[stopped early; there may be more, search in one folder]'; };
      for await (const p of walk(folder(a.path))) {
        const abs = join(real, p), st = await lstat(abs).catch(() => null);
        const text = st?.isFile() && st.size <= MAX_FILE ? await readFile(abs, 'utf8').catch(() => '') : '';
        if (!text.includes('\0') && text.toLowerCase().includes(q)) for (const [i, l] of text.split('\n').entries()) {
          const at = l.toLowerCase().indexOf(q);
          if (at >= 0 && out.push(`${p}:${i + 1}: ${l.slice(Math.max(0, at - 80), at + 160).trim()}`) >= HITS_MAX) break;
        }
        const why = more();
        if (why) return [...out, why].join('\n');
      }
      return out.join('\n') || `No match for "${a.query.slice(0, 200)}".`;
    },
    write_file(a) {
      const f = locate(a.path);
      if (typeof a.content !== 'string') throw new Error('content must be a text');
      save(f, a.content);
      return `${f.st ? 'Replaced' : 'Created'} ${f.rel}.`;
    },
    // Read, check and write happen without a pause, so a teammate's synced edit cannot land in between.
    edit_file(a) {
      const f = load(a.path);
      let { old_text: from, new_text: to } = a;
      if (typeof from !== 'string' || !from) throw new Error('old_text must be a text that is in the file');
      if (typeof to !== 'string') throw new Error('new_text must be a text');
      // Models write \n; match files saved with Windows line ends too.
      if (!f.text.includes(from) && f.text.includes('\r\n')) [from, to] = [from, to].map(s => s.replace(/\r?\n/g, '\r\n'));
      const at = f.text.indexOf(from);
      if (at < 0) throw new Error(`old_text was not found in ${f.rel}. Read the file again and copy the text exactly.`);
      if (f.text.indexOf(from, at + 1) >= 0) throw new Error(`old_text occurs more than once in ${f.rel}. Add lines around it so that it matches one place.`);
      save(f, f.text.slice(0, at) + to + f.text.slice(at + from.length));
      return `Edited ${f.rel}.`;
    },
  };
  if (o.fullAccess) tools.run_command = a => {
    if (typeof a.command !== 'string' || !a.command.trim()) throw new Error('command must be a text');
    return run(a.command, real, Math.min(CMD_MAX_S, Math.max(1, Number(a.timeout_seconds) || CMD_S)), o.signal);
  };

  return {
    defs: o.fullAccess ? [...DEFS, RUN] : DEFS,
    async call(name, args) {
      if (!Object.hasOwn(tools, name)) return { ok: false, text: `No tool named ${name}` };
      try {
        const r = await tools[name](args && typeof args === 'object' ? args : {});
        return typeof r === 'string' ? { ok: true, text: r } : r;
      } catch (e: any) { return { ok: false, text: e.syscall ? `The computer refused it (${e.code})` : e.message }; }
    },
  };
}

function run(command: string, cwd: string, seconds: number, signal?: AbortSignal) {
  return new Promise<{ ok: boolean; text: string }>(done => {
    if (signal?.aborted) return done({ ok: false, text: 'Stopped.' });
    const c = spawn(command, { cwd, shell: true, detached: !WIN, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0' } });
    let head = '', tail = '', lost = 0, why = '', killT: NodeJS.Timeout | undefined, drainT: NodeJS.Timeout | undefined;
    // The group id stays valid after the shell is gone, so this also reaches what it left in the background.
    // ponytail: a process that starts its own session escapes; use cgroups or job objects if that ever matters.
    const kill = (sig: NodeJS.Signals) => {
      if (c.pid === undefined) return;
      if (WIN) execFile('taskkill', ['/pid', String(c.pid), '/T', '/F'], () => {});
      else try { process.kill(-c.pid, sig); } catch {}
    };
    const end = (reason: string) => { if (why) return; why = reason; kill('SIGTERM'); killT = setTimeout(() => kill('SIGKILL'), KILL_GRACE_MS); };
    const onStop = () => end('Stopped.');
    const limit = setTimeout(() => end(`Stopped after ${seconds} second${seconds === 1 ? '' : 's'}.`), seconds * 1000);
    signal?.addEventListener('abort', onStop, { once: true });
    const add = (s: string) => {
      const room = OUT_HEAD - head.length;
      head += s.slice(0, room); tail += s.slice(room);
      if (tail.length > OUT_TAIL) { lost += tail.length - OUT_TAIL; tail = tail.slice(-OUT_TAIL); }
    };
    let over = false;
    const finish = (code: number | null, failed = '') => {
      if (over) return;
      over = true;
      clearTimeout(limit); clearTimeout(killT); clearTimeout(drainT);
      signal?.removeEventListener('abort', onStop);
      const out = head + (lost ? `\n[${lost} characters left out]\n` : '') + tail;
      done({ ok: code === 0 && !why && !failed, text: [out.trimEnd() || '(no output)', failed || why || (code ? `Exit code ${code}` : code === null ? 'Ended by a signal' : '')].filter(Boolean).join('\n') });
    };
    for (const s of [c.stdout, c.stderr]) s.setEncoding('utf8').on('data', add);
    c.on('error', e => finish(null, `Could not start: ${e.message}`));
    c.on('exit', code => { if (!WIN) kill('SIGKILL'); drainT = setTimeout(() => { c.stdout.destroy(); c.stderr.destroy(); finish(code); }, KILL_GRACE_MS); });
    c.on('close', code => finish(code));
  });
}
